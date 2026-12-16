import * as THREE from "three";
import type House from "../World/House";
import type Collisions from "../World/Collisions";
import type Door from "../Interactables/Door";

const PREFIX = "WP_";
const DOOR_COLLIDER_PREFIX = "COL_door_";
const DOOR_LANE_OFFSET = 0.14;
const FEET_CLEARANCE = 0.05;
const OPEN = 1;
const CLOSED = 2;
// Areas she only walks through: never a patrol destination, no pause there
const PASSAGE_AREAS = ["door", "corridor", "hall", "stairs", "arch", "passage"];

export interface NavLink {
  to: number;
  cost: number;
  gate: Door | null;
}

export interface Waypoint {
  id: string;
  position: THREE.Vector3;
  links: NavLink[];
  room: number;
  doorLane?: true;
}

export interface Room {
  name: string;
  waypoints: number[];
}

export interface NavAgent {
  radius: number;
  height: number;
  maxStep: number;
}

export default class NavGraph {
  public readonly waypoints: Waypoint[];
  public readonly rooms: Room[] = [];

  private collisions: Collisions;
  private doors: Door[];
  private agent: NavAgent;
  private cost: Float64Array;
  private estimate: Float64Array;
  private cameFrom: Int32Array;
  private state: Uint8Array;

  constructor(
    house: House,
    collisions: Collisions,
    doors: Door[],
    agent: NavAgent
  ) {
    this.collisions = collisions;
    this.doors = doors;
    this.agent = agent;
    this.waypoints = house.findByPrefix(PREFIX).map((marker) => ({
      id: marker.name.slice(PREFIX.length),
      position: marker.getWorldPosition(new THREE.Vector3()),
      links: [],
      room: -1,
    }));
    this.setRooms();

    const lockedDoors = this.findLockedDoorColliders(doors);
    this.setLinks(lockedDoors);
    this.addDoorLanes(lockedDoors);

    const count = this.waypoints.length;
    this.cost = new Float64Array(count);
    this.estimate = new Float64Array(count);
    this.cameFrom = new Int32Array(count);
    this.state = new Uint8Array(count);
  }

  // WP_kitchen_02 belongs to the room "kitchen"
  private setRooms(): void {
    this.waypoints.forEach((waypoint, index) => {
      const area = waypoint.id.split("_")[0];
      if (PASSAGE_AREAS.includes(area)) return;

      let room = this.rooms.findIndex(({ name }) => name === area);
      if (room === -1) {
        room = this.rooms.length;
        this.rooms.push({ name: area, waypoints: [] });
      }
      this.rooms[room].waypoints.push(index);
      waypoint.room = room;
    });
  }

  private findLockedDoorColliders(
    doors: Door[]
  ): { door: Door; collider: THREE.Object3D }[] {
    const colliders: { door: Door; collider: THREE.Object3D }[] = [];
    for (const door of doors) {
      if (!door.lockedBy) continue;
      door.instance.traverse((child) => {
        if (child.name.startsWith(DOOR_COLLIDER_PREFIX)) {
          colliders.push({ door, collider: child });
        }
      });
    }

    return colliders;
  }

  private setLinks(
    lockedDoors: { door: Door; collider: THREE.Object3D }[]
  ): void {
    for (let i = 0; i < this.waypoints.length; i++) {
      for (let j = i + 1; j < this.waypoints.length; j++) {
        this.connect(i, j, lockedDoors);
      }
    }
  }

  private addDoorLanes(
    lockedDoors: { door: Door; collider: THREE.Object3D }[]
  ): void {
    const indices = new Map(this.waypoints.map(({ id }, index) => [id, index]));
    for (const door of this.doors) {
      const first = indices.get(`door_${door.id}_a`);
      const second = indices.get(`door_${door.id}_b`);
      if (first === undefined || second === undefined) continue;

      const a = this.waypoints[first].position;
      const b = this.waypoints[second].position;
      const lateral = new THREE.Vector3(b.z - a.z, 0, a.x - b.x).normalize();

      // An open leaf can cover the centre line from either side. Each offset
      // lane only connects to the original approaches and their neighbours.
      for (const side of [-1, 1]) {
        const entry = this.addDoorLane(first, lateral, side, lockedDoors);
        const exit = this.addDoorLane(second, lateral, side, lockedDoors);
        this.connect(entry, exit, lockedDoors);
      }
    }
  }

  private addDoorLane(
    approach: number,
    lateral: THREE.Vector3,
    side: number,
    lockedDoors: { door: Door; collider: THREE.Object3D }[]
  ): number {
    const { id, position, links } = this.waypoints[approach];
    const neighbours = links.map(({ to }) => to);
    const index = this.waypoints.length;
    this.waypoints.push({
      id: `${id}_lane_${side}`,
      position: position
        .clone()
        .addScaledVector(lateral, side * DOOR_LANE_OFFSET),
      links: [],
      room: -1,
      doorLane: true,
    });
    this.connect(index, approach, lockedDoors);
    for (const neighbour of neighbours) {
      if (!this.waypoints[neighbour].doorLane) {
        this.connect(index, neighbour, lockedDoors);
      }
    }
    return index;
  }

  // Closed unlocked doors are opened by the nanny. A locked door gates its links.
  private connect(
    first: number,
    second: number,
    lockedDoors: { door: Door; collider: THREE.Object3D }[]
  ): void {
    const a = this.waypoints[first];
    const b = this.waypoints[second];
    if (!this.isWalkable(a.position, b.position, false)) return;

    const gate =
      lockedDoors.find(({ collider }) =>
        this.collisions.segmentCrosses(
          collider,
          a.position,
          b.position,
          this.agent.radius
        )
      )?.door ?? null;
    const cost = a.position.distanceTo(b.position);
    a.links.push({ to: second, cost, gate });
    b.links.push({ to: first, cost, gate });
  }

  public isWalkable(
    from: THREE.Vector3,
    to: THREE.Vector3,
    includeDoors = true,
    roundCorners = false
  ): boolean {
    const { radius, height, maxStep } = this.agent;
    if (Math.abs(from.y - to.y) > maxStep) return false;

    return this.collisions.isSegmentClear(
      from,
      to,
      radius,
      Math.min(from.y, to.y) + FEET_CLEARANCE,
      Math.max(from.y, to.y) + height,
      includeDoors,
      roundCorners,
      true
    );
  }

  public isOpen(link: NavLink): boolean {
    return !link.gate?.isLocked;
  }

  public nearest(position: THREE.Vector3): number {
    let best = -1;
    let bestDistance = Infinity;
    let fallback = -1;
    let fallbackDistance = Infinity;
    for (let i = 0; i < this.waypoints.length; i++) {
      const distance = position.distanceToSquared(this.waypoints[i].position);
      if (distance < fallbackDistance) {
        fallbackDistance = distance;
        fallback = i;
      }
      if (distance >= bestDistance) continue;
      if (!this.isWalkable(position, this.waypoints[i].position)) continue;
      bestDistance = distance;
      best = i;
    }

    return best === -1 ? fallback : best;
  }

  public findNearbyRoomPath(
    position: THREE.Vector3,
    noise: THREE.Vector3,
    radius: number,
    visited: Uint8Array,
    out: number[]
  ): boolean {
    out.length = 0;
    this.cost.fill(Infinity);
    this.cameFrom.fill(-1);
    this.state.fill(0);
    const radiusSq = radius * radius;

    // Treat the current position as a node connected to every visible entry point.
    // Taking only the closest waypoint can send her back through the doorway she just used.
    for (let i = 0; i < this.waypoints.length; i++) {
      const point = this.waypoints[i].position;
      const distance = position.distanceToSquared(point);
      if (distance > radiusSq || !this.isWalkable(position, point, true, true))
        continue;
      this.cost[i] = Math.sqrt(distance);
      this.state[i] = OPEN;
    }

    for (;;) {
      let current = -1;
      let bestCost = Infinity;
      for (let i = 0; i < this.waypoints.length; i++) {
        if (this.state[i] !== OPEN || this.cost[i] >= bestCost) continue;
        current = i;
        bestCost = this.cost[i];
      }
      if (current === -1) return false;

      const waypoint = this.waypoints[current];
      if (
        waypoint.room !== -1 &&
        !visited[waypoint.room] &&
        waypoint.position.distanceToSquared(noise) <= radiusSq
      ) {
        for (let node = current; node !== -1; node = this.cameFrom[node]) {
          out.push(node);
        }
        out.reverse();
        return true;
      }

      this.state[current] = CLOSED;
      for (const link of waypoint.links) {
        if (this.state[link.to] === CLOSED || !this.isOpen(link)) continue;
        const cost = bestCost + link.cost;
        if (cost > radius || cost >= this.cost[link.to]) continue;
        if (
          this.hasBlockedDoorway(
            waypoint.position,
            this.waypoints[link.to].position
          )
        )
          continue;
        this.cost[link.to] = cost;
        this.cameFrom[link.to] = current;
        this.state[link.to] = OPEN;
      }
    }
  }

  // The door controller can move a leaf beside the route, but won't close one
  // while going through that doorway. Avoid such links during a local search.
  private hasBlockedDoorway(from: THREE.Vector3, to: THREE.Vector3): boolean {
    for (const door of this.doors) {
      if (
        door.isOpen &&
        door.collider &&
        Math.abs(door.aimPoint.y - from.y) <= this.agent.height &&
        door.isCrossedBy(from, to) &&
        this.collisions.segmentCrosses(
          door.collider,
          from,
          to,
          this.agent.radius
        )
      )
        return true;
    }
    return false;
  }

  public findPath(
    from: number | THREE.Vector3,
    to: number,
    out: number[],
    blockedFrom = -1,
    blockedTo = -1
  ): boolean {
    out.length = 0;
    const count = this.waypoints.length;
    this.state.fill(0);
    this.cost.fill(Infinity);
    this.cameFrom.fill(-1);

    const goal = this.waypoints[to].position;
    if (typeof from === "number") {
      this.cost[from] = 0;
      this.estimate[from] = this.waypoints[from].position.distanceTo(goal);
      this.state[from] = OPEN;
    } else {
      for (let i = 0; i < count; i++) {
        if (blockedFrom === -1 && i === blockedTo) continue;
        const point = this.waypoints[i].position;
        if (!this.isWalkable(from, point, true, true)) continue;
        const cost = from.distanceTo(point);
        this.cost[i] = cost;
        this.estimate[i] = cost + point.distanceTo(goal);
        this.state[i] = OPEN;
      }
    }

    for (;;) {
      let current = -1;
      for (let i = 0; i < count; i++) {
        if (this.state[i] !== OPEN) continue;
        if (current === -1 || this.estimate[i] < this.estimate[current]) {
          current = i;
        }
      }
      if (current === -1) return false;
      if (current === to) break;

      this.state[current] = CLOSED;
      for (const link of this.waypoints[current].links) {
        if (
          this.state[link.to] === CLOSED ||
          !this.isOpen(link) ||
          (current === blockedFrom && link.to === blockedTo)
        )
          continue;
        const cost = this.cost[current] + link.cost;
        if (cost >= this.cost[link.to]) continue;
        if (
          this.hasBlockedDoorway(
            this.waypoints[current].position,
            this.waypoints[link.to].position
          )
        )
          continue;

        this.cost[link.to] = cost;
        this.estimate[link.to] =
          cost + this.waypoints[link.to].position.distanceTo(goal);
        this.cameFrom[link.to] = current;
        this.state[link.to] = OPEN;
      }
    }

    for (let node = to; node !== -1; node = this.cameFrom[node]) out.push(node);
    out.reverse();
    return true;
  }
}
