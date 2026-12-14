import * as THREE from "three";
import type House from "../World/House";
import type Collisions from "../World/Collisions";
import type Door from "../Interactables/Door";

const PREFIX = "WP_";
const DOOR_COLLIDER_PREFIX = "COL_door_";
const FEET_CLEARANCE = 0.05;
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
  private agent: NavAgent;
  private cost: Float64Array;
  private estimate: Float64Array;
  private cameFrom: Int32Array;
  private state: Uint8Array;
  private candidates: number[] = [];

  constructor(
    house: House,
    collisions: Collisions,
    doors: Door[],
    agent: NavAgent
  ) {
    this.collisions = collisions;
    this.agent = agent;
    this.waypoints = house.findByPrefix(PREFIX).map((marker) => ({
      id: marker.name.slice(PREFIX.length),
      position: marker.getWorldPosition(new THREE.Vector3()),
      links: [],
      room: -1,
    }));
    this.setRooms();

    const count = this.waypoints.length;
    this.cost = new Float64Array(count);
    this.estimate = new Float64Array(count);
    this.cameFrom = new Int32Array(count);
    this.state = new Uint8Array(count);

    this.setLinks(this.findLockedDoorColliders(doors));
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

  // Door colliders are left out of the clearance test: unlocked doors may be closed later
  // and the nanny opens them, locked ones gate the link instead of removing it.
  private setLinks(
    lockedDoors: { door: Door; collider: THREE.Object3D }[]
  ): void {
    const { radius } = this.agent;
    for (let i = 0; i < this.waypoints.length; i++) {
      for (let j = i + 1; j < this.waypoints.length; j++) {
        const a = this.waypoints[i].position;
        const b = this.waypoints[j].position;
        if (!this.isWalkable(a, b, false)) continue;

        const gate =
          lockedDoors.find(({ collider }) =>
            this.collisions.segmentCrosses(collider, a, b, radius)
          )?.door ?? null;
        const cost = a.distanceTo(b);
        this.waypoints[i].links.push({ to: j, cost, gate });
        this.waypoints[j].links.push({ to: i, cost, gate });
      }
    }
  }

  public isWalkable(
    from: THREE.Vector3,
    to: THREE.Vector3,
    includeDoors = true
  ): boolean {
    const { radius, height, maxStep } = this.agent;
    if (Math.abs(from.y - to.y) > maxStep) return false;

    return this.collisions.isSegmentClear(
      from,
      to,
      radius,
      Math.min(from.y, to.y) + FEET_CLEARANCE,
      Math.max(from.y, to.y) + height,
      includeDoors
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

  public farthestReachable(
    position: THREE.Vector3,
    from: THREE.Vector3,
    maxDistance: number
  ): number {
    let best = -1;
    let bestDistance = -1;
    const maxDistanceSq = maxDistance * maxDistance;
    for (let i = 0; i < this.waypoints.length; i++) {
      const waypoint = this.waypoints[i].position;
      if (position.distanceToSquared(waypoint) > maxDistanceSq) continue;
      const distance = from.distanceToSquared(waypoint);
      if (distance <= bestDistance) continue;
      if (!this.isWalkable(position, waypoint)) continue;
      bestDistance = distance;
      best = i;
    }

    return best;
  }

  public randomNeighbour(index: number, avoid: number): number {
    this.candidates.length = 0;
    for (const link of this.waypoints[index].links) {
      if (this.isOpen(link) && link.to !== avoid) this.candidates.push(link.to);
    }
    if (this.candidates.length === 0) {
      return this.waypoints[index].links.some(
        (link) => link.to === avoid && this.isOpen(link)
      )
        ? avoid
        : index;
    }

    return this.candidates[Math.floor(Math.random() * this.candidates.length)];
  }

  public findPath(from: number, to: number, out: number[]): boolean {
    out.length = 0;
    const count = this.waypoints.length;
    const OPEN = 1;
    const CLOSED = 2;
    this.state.fill(0);
    this.cost.fill(Infinity);
    this.cameFrom.fill(-1);

    const goal = this.waypoints[to].position;
    this.cost[from] = 0;
    this.estimate[from] = this.waypoints[from].position.distanceTo(goal);
    this.state[from] = OPEN;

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
        if (this.state[link.to] === CLOSED || !this.isOpen(link)) continue;
        const cost = this.cost[current] + link.cost;
        if (cost >= this.cost[link.to]) continue;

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
