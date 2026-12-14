import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import EventEmitter from "../../Utils/EventEmitter";
import type Time from "../../Utils/Time";
import type House from "../World/House";
import type Collisions from "../World/Collisions";
import type Doors from "../Interactables/Doors";
import type Door from "../Interactables/Door";
import type Player from "../Player/Player";
import type Senses from "../Senses/Senses";
import SoundEmitter from "../../Audio/SoundEmitter";
import NavGraph from "./NavGraph";
import NannyBody, { type NannyClip } from "./NannyBody";
import NannyDebugView from "./NannyDebugView";
import NannyDebugHud from "./NannyDebugHud";

export type NannyState = "patrol" | "investigate" | "listen" | "search";

const FEET_CLEARANCE = 0.05;
const SOUND_RAY_HEIGHT = 1.5;
const MAX_STEP = 1.5;
const REPATH_DISTANCE = 1;
const STUCK_RATIO = 0.25;
const WALKING_SPEED = 0.05;
const DOOR_LANE_ARRIVAL = 0.08;
const DEBUG_COLORS: Record<NannyState, string> = {
  patrol: "#2a8a3a",
  investigate: "#c07010",
  listen: "#c01010",
  search: "#9970cf",
};

export default class Nanny extends EventEmitter<{
  state: { from: NannyState; to: NannyState };
  footstep: THREE.Vector3;
}> {
  public readonly settings = {
    height: 1.9,
    radius: 0.2,
    patrolSpeed: 0.7,
    investigateSpeed: 0.9,
    turnSpeed: 160,
    // How fast her turning speed builds up and dies down, instead of snapping
    turnAcceleration: 5,
    // Above 0 she keeps walking through a turn, on an arc, instead of pivoting
    // on the spot: the higher, the wider the turn she still walks through
    arcTurn: 0.35,
    // Metres of walk cycle per radian, so her feet step while she pivots
    pivotStride: 0.25,
    // Her chest and head turn towards where she's going before her feet
    twistAmount: 0.6,
    twistMax: 50,
    twistSpeed: 5,
    hearingRadius: 3.5,
    killRadius: 1.4,
    contactRadius: 0.5,
    stepLoudness: 0.8,
    listenDuration: 3,
    listenDistance: 1.2,
    searchRadius: 6,
    searchRooms: 2,
    searchDuration: 15,
    maxPause: 1.5,
    // 0: any other room at random; higher: mostly the rooms she hasn't been to for longest
    roomMemory: 2,
    // Within this distance of a waypoint she starts bending towards the next one
    cornerRadius: 1,
    waypointJitter: 0.25,
    arriveDistance: 0.3,
    doorReach: 1,
    stuckDuration: 1.5,
    stepLength: 0.8,
    leanAngle: 25,
    leanSpeed: 3,
    screamMinInterval: 20,
    screamMaxInterval: 45,
  };

  // Debug switches to make solo playtests easier
  public readonly abilities = {
    hearsSteps: true,
    hearsBreathing: true,
    listenKills: true,
    contactKills: true,
    screams: true,
  };

  public readonly position = new THREE.Vector3();
  public yaw = 0;
  public state: NannyState = "patrol";
  public nextScreamIn = 0;
  public readonly voice: SoundEmitter;
  public readonly object: THREE.Object3D;
  // Debug: she stands still, deaf and harmless, to look at the clips
  public frozen = false;

  private experience: Experience;
  private time: Time;
  private collisions: Collisions;
  private doors: Doors;
  private player: Player;
  private senses: Senses;
  private graph: NavGraph;
  private body: NannyBody;
  private debugView: NannyDebugView | null = null;
  private debugHud: NannyDebugHud | null = null;
  private debugFolder: FolderApi | null = null;
  private unsubscribeFootstep: () => void;

  private spawnPosition = new THREE.Vector3();
  private spawnYaw = 0;

  private path: number[] = [];
  private pathIndex = 0;
  private hasDestination = false;
  private destination = new THREE.Vector3();
  private target = new THREE.Vector3();
  private lastWaypoint = -1;
  private previousWaypoint = -1;
  private steer = new THREE.Vector3();
  private patrolClock = 0;
  private roomVisitedAt: Float64Array;
  private roomWeights: Float64Array;
  private searchedRooms: Uint8Array;
  private searchRemaining = 0;
  private searchRoomsRemaining = 0;

  private pauseTime = 0;
  private listenTime = 0;
  private stuckTime = 0;
  private stepDistance = 0;
  private lean = 0;
  private speed = 0;
  private turn = 0;
  private yawVelocity = 0;
  private twist = 0;
  private playerDistance = 0;
  private previousPosition = new THREE.Vector3();
  private footstepPosition = new THREE.Vector3();

  constructor(
    house: House,
    collisions: Collisions,
    doors: Doors,
    player: Player,
    senses: Senses
  ) {
    super();
    this.experience = new Experience();
    this.time = this.experience.time;
    this.collisions = collisions;
    this.doors = doors;
    this.player = player;
    this.senses = senses;

    this.graph = new NavGraph(house, collisions, doors.doors, {
      radius: this.settings.radius,
      height: this.settings.height,
      maxStep: MAX_STEP,
    });
    this.roomVisitedAt = new Float64Array(this.graph.rooms.length);
    this.roomWeights = new Float64Array(this.graph.rooms.length);
    this.searchedRooms = new Uint8Array(this.graph.rooms.length);
    this.body = new NannyBody();
    this.object = this.body.instance;
    this.voice = new SoundEmitter(this.object);
    this.setSpawn(house);

    this.unsubscribeFootstep = player.on("footstep", (position) => {
      if (!this.abilities.hearsSteps) return;
      this.hear(position, this.settings.stepLoudness * player.stepLoudness);
    });

    this.setDebug();
    this.reset();
  }

  private setSpawn(house: House): void {
    const spawn = house.getMarker("SPAWN_nanny");
    const forward = new THREE.Vector3();
    spawn.getWorldPosition(this.spawnPosition);
    spawn.getWorldDirection(forward);
    // Object3D.getWorldDirection returns local +Z, markers face local -Z
    this.spawnYaw = Math.atan2(forward.x, forward.z);
  }

  private setDebug(): void {
    const debug = this.experience.debug;
    if (debug.ui) this.debugView = new NannyDebugView(this.graph);

    const ui = debug.ui;
    if (!ui) return;

    this.debugHud = new NannyDebugHud(debug);
    this.debugFolder = ui.addFolder({ title: "Nanny", expanded: false });
    const s = this.settings;
    this.debugFolder.addBinding(this, "state", { readonly: true });
    this.debugFolder.addBinding(this, "nextScreamIn", {
      label: "scream in",
      readonly: true,
    });

    const hearing = this.debugFolder.addFolder({ title: "Hearing" });
    hearing.addBinding(s, "hearingRadius", { min: 0, max: 20 });
    hearing.addBinding(s, "killRadius", { min: 0, max: 10 });
    hearing.addBinding(s, "contactRadius", { min: 0.1, max: 2 });
    hearing.addBinding(s, "stepLoudness", { min: 0, max: 2 });
    hearing.addBinding(s, "listenDuration", { min: 0, max: 10 });
    hearing.addBinding(s, "listenDistance", { min: 0.3, max: 3 });
    hearing.addBinding(s, "searchRadius", { min: 0, max: 15 });
    hearing.addBinding(s, "searchRooms", { min: 0, max: 5, step: 1 });
    hearing.addBinding(s, "searchDuration", { min: 0, max: 30 });

    const movement = this.debugFolder.addFolder({ title: "Movement" });
    movement.addBinding(s, "patrolSpeed", { min: 0, max: 4 });
    movement.addBinding(s, "investigateSpeed", { min: 0, max: 4 });
    movement.addBinding(s, "turnSpeed", { min: 10, max: 720, step: 1 });
    movement.addBinding(s, "turnAcceleration", { min: 0.5, max: 30 });
    movement.addBinding(s, "arcTurn", { min: 0, max: 1 });
    movement.addBinding(s, "pivotStride", { min: 0, max: 1 });
    movement.addBinding(s, "twistAmount", { min: 0, max: 1 });
    movement.addBinding(s, "twistMax", { min: 0, max: 90 });
    movement.addBinding(s, "twistSpeed", { min: 0.5, max: 20 });
    movement.addBinding(s, "maxPause", { min: 0, max: 5 });
    movement.addBinding(s, "roomMemory", { min: 0, max: 5 });
    movement.addBinding(s, "cornerRadius", { min: 0, max: 3 });
    movement.addBinding(s, "waypointJitter", { min: 0, max: 1 });
    movement.addBinding(s, "doorReach", { min: 0, max: 3 });
    movement.addBinding(s, "stuckDuration", { min: 0.2, max: 5 });
    movement.addBinding(s, "stepLength", { min: 0.2, max: 2 });
    movement.addBinding(s, "leanAngle", { min: 0, max: 60 });

    const scream = this.debugFolder.addFolder({ title: "Scream" });
    scream.addBinding(s, "screamMinInterval", { min: 1, max: 120 });
    scream.addBinding(s, "screamMaxInterval", { min: 1, max: 120 });
    scream
      .addButton({ title: "Scream now" })
      .on("click", () => (this.nextScreamIn = 0));

    const animation = this.debugFolder.addFolder({ title: "Animation" });
    animation.addBinding(this, "frozen", { label: "freeze AI" });
    this.body.setDebug(animation);

    this.debugFolder
      .addButton({ title: "Reset nanny" })
      .on("click", () => this.reset());
  }

  public reset(): void {
    this.voice.stop();
    this.position.copy(this.spawnPosition);
    this.previousPosition.copy(this.spawnPosition);
    this.yaw = this.spawnYaw;
    this.lean = 0;
    this.speed = 0;
    this.turn = 0;
    this.yawVelocity = 0;
    this.twist = 0;
    this.body.reset();
    this.stepDistance = 0;
    this.stuckTime = 0;
    this.listenTime = 0;
    this.pauseTime = 0;
    this.lastWaypoint = -1;
    this.previousWaypoint = -1;
    this.patrolClock = 0;
    this.roomVisitedAt.fill(0);
    this.state = "patrol";
    this.highlightState();
    this.scheduleScream();
    this.walkToNearestWaypoint();
    this.body.setPose(this.position, this.yaw, 0);
  }

  private setState(to: NannyState): void {
    if (to === this.state) return;
    const from = this.state;
    this.state = to;
    this.highlightState();
    this.trigger("state", { from, to });
  }

  private highlightState(): void {
    if (this.experience.debug.active)
      this.body.setHighlight(DEBUG_COLORS[this.state]);
  }

  private scheduleScream(): void {
    const { screamMinInterval, screamMaxInterval } = this.settings;
    this.nextScreamIn = THREE.MathUtils.randFloat(
      screamMinInterval,
      Math.max(screamMinInterval, screamMaxInterval)
    );
  }

  public hear(position: THREE.Vector3, loudness: number): void {
    if (loudness <= 0) return;

    const distance = position.distanceTo(this.position);
    if (
      this.state === "listen" &&
      this.abilities.listenKills &&
      distance <= this.settings.killRadius &&
      this.isInSameSpace(position)
    ) {
      this.experience.game.kill("caught");
      return;
    }

    if (distance <= this.settings.hearingRadius * loudness) {
      this.investigate(position);
    }
  }

  // Tested at head height so furniture doesn't count, only walls and closed doors
  private isInSameSpace(noise: THREE.Vector3): boolean {
    const y = Math.max(noise.y, this.position.y) + SOUND_RAY_HEIGHT;
    return this.collisions.isSegmentClear(this.position, noise, 0, y, y + 0.1);
  }

  private investigate(noise: THREE.Vector3): void {
    if (
      this.state === "investigate" &&
      this.destination.distanceTo(noise) < REPATH_DISTANCE
    ) {
      this.destination.copy(noise);
      if (this.pathIndex >= this.path.length) this.target.copy(noise);
      return;
    }

    this.setState("investigate");
    this.pauseTime = 0;
    this.destination.copy(noise);
    this.hasDestination = true;
    this.path.length = 0;

    if (!this.graph.isWalkable(this.position, noise)) {
      const from = this.graph.nearest(this.position);
      const to = this.graph.nearest(noise);
      if (from !== -1 && to !== -1) this.graph.findPath(from, to, this.path);
    }
    this.startPath();
  }

  private walkToNearestWaypoint(): void {
    const nearest = this.graph.nearest(this.position);
    this.hasDestination = false;
    this.path.length = 0;
    if (nearest !== -1) this.path.push(nearest);
    this.startPath();
  }

  private startSearch(): void {
    this.searchedRooms.fill(0);
    const nearNoise = this.graph.nearest(this.destination);
    const noiseRoom = this.graph.waypoints[nearNoise]?.room ?? -1;
    if (noiseRoom !== -1) this.searchedRooms[noiseRoom] = 1;
    this.searchRemaining = this.settings.searchDuration;
    this.searchRoomsRemaining = this.settings.searchRooms;
    this.hasDestination = false;
    this.lastWaypoint = -1;
    this.previousWaypoint = -1;
    this.searchNextRoom();
  }

  private searchNextRoom(): void {
    this.pauseTime = 0;
    const radius = this.settings.searchRadius;
    if (
      this.searchRoomsRemaining <= 0 ||
      this.searchRemaining <= 0 ||
      radius <= 0 ||
      !this.graph.findNearbyRoomPath(
        this.position,
        this.destination,
        radius,
        this.searchedRooms,
        this.path
      )
    ) {
      this.resumePatrol();
      return;
    }

    const room = this.graph.waypoints[this.path[this.path.length - 1]].room;
    this.searchedRooms[room] = 1;
    this.searchRoomsRemaining--;
    this.setState("search");
    this.startPath();
  }

  private resumePatrol(): void {
    this.setState("patrol");
    this.pauseTime = 0;
    this.lastWaypoint = -1;
    this.previousWaypoint = -1;
    this.startPatrolLeg();
  }

  private startPatrolLeg(): void {
    const from =
      this.lastWaypoint === -1
        ? this.graph.nearest(this.position)
        : this.lastWaypoint;
    if (from === -1) return;

    this.hasDestination = false;
    if (!this.findRoomPath(from)) {
      this.path.length = 0;
      this.path.push(this.graph.randomNeighbour(from, this.previousWaypoint));
    }
    if (this.path[0] === this.lastWaypoint) this.path.shift();
    this.startPath();
  }

  // Another room, picked at random but weighted towards the ones she hasn't visited for a while
  private findRoomPath(from: number): boolean {
    const rooms = this.graph.rooms;
    const weights = this.roomWeights;
    const current = this.graph.waypoints[from].room;
    let total = 0;
    for (let i = 0; i < rooms.length; i++) {
      const age = this.patrolClock - this.roomVisitedAt[i];
      weights[i] =
        i === current ? 0 : Math.pow(age + 1, this.settings.roomMemory);
      total += weights[i];
    }

    while (total > 0) {
      let pick = Math.random() * total;
      let room = -1;
      for (let i = 0; i < rooms.length; i++) {
        if (weights[i] <= 0) continue;
        room = i;
        pick -= weights[i];
        if (pick < 0) break;
      }

      const waypoints = rooms[room].waypoints;
      const to = waypoints[Math.floor(Math.random() * waypoints.length)];
      if (this.graph.findPath(from, to, this.path)) return true;

      // Behind a locked door for now
      total -= weights[room];
      weights[room] = 0;
    }

    return false;
  }

  private startPath(): void {
    this.pathIndex = 0;
    this.stuckTime = 0;
    this.aimAtCurrentPoint();
  }

  private aimAtCurrentPoint(): boolean {
    if (this.pathIndex < this.path.length) {
      const waypoint = this.graph.waypoints[this.path[this.pathIndex]];
      this.target.copy(waypoint.position);
      if (this.state !== "search" && !waypoint.doorLane) {
        const angle = Math.random() * Math.PI * 2;
        const offset = this.settings.waypointJitter * Math.sqrt(Math.random());
        this.target.x += Math.cos(angle) * offset;
        this.target.z += Math.sin(angle) * offset;
      }
      return true;
    }

    if (this.hasDestination && this.pathIndex === this.path.length) {
      this.target.copy(this.destination);
      return true;
    }

    return false;
  }

  private advance(): void {
    if (this.pathIndex < this.path.length) {
      this.previousWaypoint = this.lastWaypoint;
      this.lastWaypoint = this.path[this.pathIndex];
      const room = this.graph.waypoints[this.lastWaypoint].room;
      if (room !== -1) this.roomVisitedAt[room] = this.patrolClock;
    }
    this.pathIndex++;
    this.stuckTime = 0;

    if (!this.aimAtCurrentPoint()) this.arrive();
  }

  private arrive(): void {
    if (this.state === "investigate") {
      this.listenTime = 0;
      this.setState("listen");
      return;
    }

    if (this.state === "search") {
      this.pauseTime = this.settings.listenDuration;
      if (this.pauseTime === 0) this.searchNextRoom();
      return;
    }

    const inRoom =
      this.lastWaypoint !== -1 &&
      this.graph.waypoints[this.lastWaypoint].room !== -1;
    this.pauseTime = inRoom ? Math.random() * this.settings.maxPause : 0;
    if (this.pauseTime === 0) this.startPatrolLeg();
  }

  private nextPoint(): THREE.Vector3 | null {
    const next = this.pathIndex + 1;
    if (next < this.path.length) {
      return this.graph.waypoints[this.path[next]].position;
    }
    if (this.hasDestination && next === this.path.length) {
      return this.destination;
    }
    return null;
  }

  private skipAhead(): void {
    const point = this.nextPoint();
    if (point && this.graph.isWalkable(this.position, point)) this.advance();
  }

  // Near a waypoint she already heads partly towards the next one, rounding the corner, as long as nothing is in the way
  private steerPoint(): THREE.Vector3 {
    const radius = this.settings.cornerRadius;
    const distance = Math.hypot(
      this.target.x - this.position.x,
      this.target.z - this.position.z
    );
    if (distance >= radius) return this.target;

    const next = this.nextPoint();
    if (!next) return this.target;

    this.steer.lerpVectors(this.target, next, 0.5 * (1 - distance / radius));
    return this.graph.isWalkable(this.position, this.steer)
      ? this.steer
      : this.target;
  }

  public update(): void {
    const delta = this.time.delta;
    const s = this.settings;

    if (this.frozen) {
      this.stand();
      this.updateBody(delta);
      return;
    }

    if (this.state === "search") {
      this.searchRemaining -= delta;
      if (this.searchRemaining <= 0) this.resumePatrol();
    }

    this.openDoorsAhead();

    if (this.state === "listen") {
      this.stand();
      this.listenTime += delta;
      if (this.listenTime >= s.listenDuration) {
        this.startSearch();
      }
    } else if (this.pauseTime > 0) {
      this.stand();
      this.pauseTime -= delta;
      if (this.pauseTime <= 0) {
        if (this.state === "search") this.searchNextRoom();
        else this.startPatrolLeg();
      }
    } else {
      this.move(delta);
    }
    this.patrolClock += delta;

    this.updateBody(delta);

    if (this.abilities.hearsBreathing) {
      this.hear(this.player.position, this.senses.mouth.breathing);
    }
    this.checkPlayer();
    this.updateScream(delta);

    this.debugView?.update(this.position, s.hearingRadius, s.killRadius);
    this.debugHud?.update(
      this.state,
      this.playerDistance,
      s.hearingRadius,
      s.killRadius,
      this.nextScreamIn
    );
  }

  private stand(): void {
    this.speed = 0;
    this.turn = 0;
    this.yawVelocity = 0;
  }

  private updateBody(delta: number): void {
    const s = this.settings;
    const leanTarget = this.state === "listen" ? 1 : 0;
    this.lean = THREE.MathUtils.damp(this.lean, leanTarget, s.leanSpeed, delta);
    const twistLimit = s.twistMax * THREE.MathUtils.DEG2RAD;
    const twistTarget =
      THREE.MathUtils.clamp(this.turn, -twistLimit, twistLimit) * s.twistAmount;
    this.twist = THREE.MathUtils.damp(
      this.twist,
      twistTarget,
      s.twistSpeed,
      delta
    );
    const stepping = this.speed + Math.abs(this.yawVelocity) * s.pivotStride;

    let clip: NannyClip = "idle";
    if (
      this.state === "listen" ||
      (this.state === "search" && this.pauseTime > 0)
    ) {
      clip = "listen";
    } else if (stepping > WALKING_SPEED) clip = "walk";
    this.body.animate(clip, stepping, delta);
    this.body.setPose(
      this.position,
      this.yaw,
      this.lean * s.leanAngle * THREE.MathUtils.DEG2RAD,
      this.twist
    );
  }

  private move(delta: number): void {
    const s = this.settings;
    const finalLeg = this.hasDestination && this.pathIndex === this.path.length;
    const waypoint = this.graph.waypoints[this.path[this.pathIndex]];
    const arriveDistance = finalLeg
      ? s.listenDistance
      : waypoint?.doorLane
        ? Math.min(s.arriveDistance, DOOR_LANE_ARRIVAL)
        : s.arriveDistance;
    if (
      Math.hypot(
        this.target.x - this.position.x,
        this.target.z - this.position.z
      ) <= arriveDistance
    ) {
      this.advance();
      return;
    }

    this.skipAhead();
    const steer = this.steerPoint();
    const dx = steer.x - this.position.x;
    const dz = steer.z - this.position.z;

    const desiredYaw = Math.atan2(-dx, -dz);
    const turn =
      THREE.MathUtils.euclideanModulo(
        desiredYaw - this.yaw + Math.PI,
        Math.PI * 2
      ) - Math.PI;
    this.turn = turn;
    const maxTurnSpeed = s.turnSpeed * THREE.MathUtils.DEG2RAD;
    // Aims to close the angle in about a third of a second, eased in and out
    const wantedTurnSpeed = THREE.MathUtils.clamp(
      turn * 3,
      -maxTurnSpeed,
      maxTurnSpeed
    );
    this.yawVelocity = THREE.MathUtils.damp(
      this.yawVelocity,
      wantedTurnSpeed,
      s.turnAcceleration,
      delta
    );
    this.yaw += THREE.MathUtils.clamp(
      this.yawVelocity * delta,
      -Math.abs(turn),
      Math.abs(turn)
    );

    const alignment = THREE.MathUtils.clamp(
      (Math.cos(turn) + s.arcTurn) / (1 + s.arcTurn),
      0,
      1
    );
    const speed =
      this.state === "investigate" ? s.investigateSpeed : s.patrolSpeed;
    const step = speed * alignment * delta;
    this.position.x -= Math.sin(this.yaw) * step;
    this.position.z -= Math.cos(this.yaw) * step;

    this.collisions.resolve(
      this.position,
      s.radius,
      this.position.y + FEET_CLEARANCE,
      this.position.y + s.height
    );
    const floor = this.collisions.getFloorHeight(
      this.position.x,
      this.position.z,
      this.position.y
    );
    if (floor !== null) this.position.y = floor;

    const moved = Math.hypot(
      this.position.x - this.previousPosition.x,
      this.position.z - this.previousPosition.z
    );
    this.previousPosition.copy(this.position);
    this.speed = delta > 0 ? moved / delta : 0;
    this.updateStuck(moved, step, delta);
    this.updateFootsteps(moved);
  }

  // Blocked by a wall or a door she can't open: give up on the current point instead of pushing forever
  private updateStuck(moved: number, expected: number, delta: number): void {
    if (expected > 0 && moved < expected * STUCK_RATIO) {
      this.stuckTime += delta;
      if (this.stuckTime >= this.settings.stuckDuration) this.unstick();
    } else {
      this.stuckTime = 0;
    }
  }

  private unstick(): void {
    this.stuckTime = 0;
    if (this.closeBlockingDoor()) return;

    if (this.state === "investigate") {
      // Cut off from the noise itself (e.g. furniture): listen from here rather than repath forever
      if (this.pathIndex >= this.path.length) this.arrive();
      else this.repathTo(this.destination);
      return;
    }

    if (this.state === "search") {
      this.searchNextRoom();
      return;
    }

    // advance() would count the unreached waypoint as visited and send her straight at its neighbours, through walls
    this.lastWaypoint = -1;
    this.previousWaypoint = -1;
    this.walkToNearestWaypoint();
  }

  // An open leaf lying across her way: she pushes it shut, as she isn't walking through that doorway
  private closeBlockingDoor(): boolean {
    for (const door of this.doors.doors) {
      if (!door.isOpen || door.holdOpen) continue;
      if (door.isCrossedBy(this.position, this.target)) continue;
      if (this.crossesLeaf(door)) {
        door.close();
        return true;
      }
    }
    return false;
  }

  private crossesLeaf(door: Door): boolean {
    return (
      door.collider !== null &&
      Math.abs(door.aimPoint.y - this.position.y) <= this.settings.height &&
      this.collisions.segmentCrosses(
        door.collider,
        this.position,
        this.target,
        this.settings.radius
      )
    );
  }

  private repathTo(destination: THREE.Vector3): void {
    this.path.length = 0;
    const from = this.graph.nearest(this.position);
    const to = this.graph.nearest(destination);
    if (from !== -1 && to !== -1) this.graph.findPath(from, to, this.path);
    this.startPath();
  }

  private updateFootsteps(moved: number): void {
    this.stepDistance += moved;
    if (this.stepDistance < this.settings.stepLength) return;

    this.stepDistance = 0;
    this.footstepPosition.copy(this.position);
    this.voice.play("nannyStep");
    this.trigger("footstep", this.footstepPosition);
    this.debugHud?.step();
  }

  // Only the doorways her way goes through: a door she pushed shut beside her stays shut
  private openDoorsAhead(): void {
    const reach = this.settings.doorReach;
    for (const door of this.doors.doors) {
      if (door.isLocked || door.isOpen) continue;
      const dx = door.aimPoint.x - this.position.x;
      const dz = door.aimPoint.z - this.position.z;
      if (dx * dx + dz * dz > reach * reach) continue;
      if (Math.abs(door.aimPoint.y - this.position.y) > this.settings.height) {
        continue;
      }
      if (door.isCrossedBy(this.position, this.target))
        door.open(this.position);
    }
  }

  private checkPlayer(): void {
    const s = this.settings;
    const player = this.player.position;
    this.playerDistance = player.distanceTo(this.position);
    this.senses.nannyNear = this.playerDistance <= s.killRadius;

    const horizontal = Math.hypot(
      player.x - this.position.x,
      player.z - this.position.z
    );
    if (
      this.abilities.contactKills &&
      horizontal <= s.contactRadius &&
      Math.abs(player.y - this.position.y) < s.height
    ) {
      this.experience.game.kill("caught");
    }
  }

  private updateScream(delta: number): void {
    if (this.state !== "patrol" || !this.abilities.screams) return;

    this.nextScreamIn -= delta;
    if (this.nextScreamIn > 0) return;

    this.senses.ears.triggerScream();
    this.scheduleScream();
  }

  public destroy(): void {
    this.unsubscribeFootstep();
    this.debugFolder?.dispose();
    this.debugView?.destroy();
    this.debugHud?.destroy();
    this.voice.destroy();
    this.body.destroy();
  }
}
