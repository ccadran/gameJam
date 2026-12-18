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
import type AcousticOcclusion from "../Audio/AcousticOcclusion";
import SoundEmitter from "../../Audio/SoundEmitter";
import NavGraph from "./NavGraph";
import NannyBody, { type AttackBody, type NannyClip } from "./NannyBody";
import NannyDebugView from "./NannyDebugView";
import NannyDebugHud from "./NannyDebugHud";

export type NannyState = "patrol" | "investigate" | "listen" | "search";

const FEET_CLEARANCE = 0.05;
const SOUND_RAY_HEIGHT = 1.5;
const MAX_STEP = 1.5;
const REPATH_DISTANCE = 1;
const STUCK_RATIO = 0.25;
const INVESTIGATE_PROGRESS_DISTANCE = 0.02;
const WALKING_SPEED = 0.05;
const INVESTIGATE_APPROACH_RATE = 1.25;
const CAPTURE_TURN_RATE = 14;
const CAPTURE_MAX_RUN_TIME = 0.8;
const DOOR_LANE_ARRIVAL = 0.08;
// A door her way goes through within this many waypoints ahead is never pushed shut: she would
// only open it again
const DOOR_PATH_LOOKAHEAD = 3;
// How close to a doorway's middle (m) her way must cross it to count as going through it
const DOORWAY_RADIUS = 0.9;
const PATROL_ORDER = [
  "entrance",
  "living",
  "bedroom",
  "dining",
  "bathroom",
  "kitchen",
  "pantry",
];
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
    investigateSpeed: 3,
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
    hearingRadius: 4.5,
    killRadius: 1.4,
    contactRadius: 0.3,
    // Where the doll stands in front of her when the attack starts: she runs at it up to here
    captureDistance: 0.6,
    stepLoudness: 0.8,
    listenDuration: 2.1,
    listenCaptureGrace: 0.8,
    listenDistance: 1.2,
    searchRadius: 6,
    searchRooms: 0,
    searchDuration: 15,
    maxPause: 1.5,
    // Within this distance of a waypoint she starts bending towards the next one
    cornerRadius: 1,
    waypointJitter: 0.25,
    arriveDistance: 0.3,
    doorReach: 1,
    // After she opens (closes) a door she won't close (open) it again before this long (s):
    // whatever her rules say, a door can never flap. Doing the same again is fine (the players
    // shut a door she had just opened: she opens it at once)
    doorCooldown: 1.5,
    stuckDuration: 1.5,
    stepLength: 0.8,
    leanAngle: 25,
    leanSpeed: 3,
    screamMinInterval: 20,
    screamMaxInterval: 45,
    scareGrace: 5,
  };

  // Debug switches to make solo playtests easier
  public readonly abilities = {
    hearsSteps: true,
    hearsBreathing: true,
    listenKills: true,
    contactKills: true,
    screams: true,
  };

  // Once the players open the exit door she is never heard again this run, nor screams
  public silenced = false;
  public readonly position = new THREE.Vector3();
  public yaw = 0;
  public state: NannyState = "patrol";
  public nextScreamIn = 0;
  public scareGraceRemaining = 0;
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
  private freezeBinding: ReturnType<FolderApi["addBinding"]> | null = null;
  private unsubscribeFootstep: () => void;

  private spawnPosition = new THREE.Vector3();
  private spawnYaw = 0;

  private path: number[] = [];
  private pathIndex = 0;
  private hasDestination = false;
  private destination = new THREE.Vector3();
  private target = new THREE.Vector3();
  private steer = new THREE.Vector3();
  private patrolRooms: number[];
  private patrolIndex = 0;
  private patrolTarget = -1;
  private retriedPatrolLeg = false;
  private searchedRooms: Uint8Array;
  private searchRemaining = 0;
  private searchRoomsRemaining = 0;

  private pauseTime = 0;
  private listenTime = 0;
  private captureTime = -1;
  private stuckTime = 0;
  private bestInvestigateDistance = Infinity;
  private retriedInvestigation = false;
  private listeningAfterBlockedInvestigation = false;
  private lockedInvestigationDoor: Door | null = null;
  private clock = 0;
  // When she last opened or closed each door (clock time) and which of the two, by index in
  // doors.doors
  private doorTouchedAt: Float64Array;
  private doorOpenedLast: Uint8Array;
  private stepDistance = 0;
  private lean = 0;
  private speed = 0;
  private turn = 0;
  private yawVelocity = 0;
  private twist = 0;
  private playerDistance = 0;
  private previousPosition = new THREE.Vector3();
  private footstepPosition = new THREE.Vector3();
  private readonly acoustics: AcousticOcclusion;
  private stepSoundOffset = new THREE.Vector3();

  constructor(
    house: House,
    collisions: Collisions,
    doors: Doors,
    player: Player,
    senses: Senses,
    acoustics: AcousticOcclusion
  ) {
    super();
    this.experience = new Experience();
    this.time = this.experience.time;
    this.collisions = collisions;
    this.doors = doors;
    this.player = player;
    this.senses = senses;
    this.acoustics = acoustics;

    this.doorTouchedAt = new Float64Array(doors.doors.length).fill(-Infinity);
    this.doorOpenedLast = new Uint8Array(doors.doors.length);
    this.graph = new NavGraph(house, collisions, doors.doors, {
      radius: this.settings.radius,
      height: this.settings.height,
      maxStep: MAX_STEP,
    });
    this.patrolRooms = this.graph.rooms
      .map((_, index) => index)
      .sort((a, b) => {
        const first = PATROL_ORDER.indexOf(this.graph.rooms[a].name);
        const second = PATROL_ORDER.indexOf(this.graph.rooms[b].name);
        return (
          (first < 0 ? Infinity : first) - (second < 0 ? Infinity : second)
        );
      });
    this.searchedRooms = new Uint8Array(this.graph.rooms.length);
    this.body = new NannyBody(
      this.experience.scene,
      this.experience.resources.getGLTF("nanny")
    );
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

    this.freezeBinding = ui
      .addBinding(this, "frozen", { label: "Freeze nanny", index: 0 })
      .on("change", ({ value }) => {
        if (!value) return;
        this.captureTime = -1;
        this.senses.nannyNear = false;
        this.stand();
      });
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
    hearing.addBinding(s, "captureDistance", { min: 0.3, max: 1.5 });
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
    movement.addBinding(s, "cornerRadius", { min: 0, max: 3 });
    movement.addBinding(s, "waypointJitter", { min: 0, max: 1 });
    movement.addBinding(s, "doorReach", { min: 0, max: 3 });
    movement.addBinding(s, "doorCooldown", { min: 0, max: 5 });
    movement.addBinding(s, "stuckDuration", { min: 0.2, max: 5 });
    movement.addBinding(s, "stepLength", { min: 0.2, max: 2 });
    movement.addBinding(s, "leanAngle", { min: 0, max: 60 });

    const scream = this.debugFolder.addFolder({ title: "Scream" });
    scream.addBinding(s, "screamMinInterval", { min: 1, max: 120 });
    scream.addBinding(s, "screamMaxInterval", { min: 1, max: 120 });
    scream.addBinding(s, "scareGrace", {
      label: "scare grace (s)",
      min: 0,
      max: 30,
    });
    scream.addBinding(this, "scareGraceRemaining", {
      label: "grace left",
      readonly: true,
    });
    scream.addButton({ title: "Scream now" }).on("click", () => {
      if (
        this.experience.game.phase !== "playing" ||
        this.senses.ears.phase !== "idle"
      )
        return;
      this.senses.ears.triggerScream();
      this.scheduleScream();
    });

    const animation = this.debugFolder.addFolder({ title: "Animation" });
    this.body.setDebug(animation);

    this.debugFolder
      .addButton({ title: "Reset nanny" })
      .on("click", () => this.reset());
  }

  public setPlacementDebug(folder: FolderApi): void {
    const controls = folder.addFolder({
      title: "Nanny position",
      expanded: true,
    });
    const pause = controls.addBinding(this, "frozen", {
      label: "Pause movement",
    });
    const waypoints = this.graph.waypoints.filter(
      (waypoint) => !waypoint.doorLane
    );
    if (waypoints.length === 0) return;

    const selection = { waypoint: 0 };
    controls.addBinding(selection, "waypoint", {
      label: "Waypoint",
      options: waypoints.map(({ id }, index) => ({ text: id, value: index })),
    });
    controls.addButton({ title: "Place nanny" }).on("click", () => {
      this.frozen = true;
      this.reset(waypoints[selection.waypoint].position);
      this.acoustics.reset();
      pause.refresh();
    });
  }

  public reset(position = this.spawnPosition): void {
    this.voice.stop();
    this.silenced = false;
    this.scareGraceRemaining = 0;
    this.senses.eyes.scareHold = false;
    this.position.copy(position);
    this.previousPosition.copy(position);
    this.yaw = this.spawnYaw;
    this.lean = 0;
    this.speed = 0;
    this.turn = 0;
    this.yawVelocity = 0;
    this.twist = 0;
    this.body.reset();
    this.stepDistance = 0;
    this.stuckTime = 0;
    this.listeningAfterBlockedInvestigation = false;
    this.lockedInvestigationDoor = null;
    this.doorTouchedAt.fill(-Infinity);
    this.listenTime = 0;
    this.captureTime = -1;
    this.pauseTime = 0;
    const spawn = this.graph.nearest(this.position);
    const spawnRoom = this.graph.waypoints[spawn]?.room ?? -1;
    this.patrolIndex = this.patrolRooms.indexOf(spawnRoom) + 1;
    this.state = "patrol";
    this.highlightState();
    this.scheduleScream();
    this.startPatrolLeg();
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

  public get playerOnDifferentFloor(): boolean {
    return (
      this.player.isBelowCellarHatch(this.player.position.y) ||
      this.acoustics.getStairSeparation(
        this.player.position.y,
        this.position.y
      ) === 1
    );
  }

  public hear(position: THREE.Vector3, loudness: number): void {
    if (
      loudness <= 0 ||
      this.frozen ||
      this.captureTime >= 0 ||
      this.player.isBelowCellarHatch(position.y)
    )
      return;

    const stairHearing =
      1 - this.acoustics.getStairSeparation(position.y, this.position.y);
    if (stairHearing === 0) return;

    const distance = position.distanceTo(this.position);
    if (
      this.state === "listen" &&
      this.abilities.listenKills &&
      distance <= this.settings.killRadius &&
      this.isInSameSpace(position)
    ) {
      if (this.listenTime >= this.settings.listenCaptureGrace)
        this.startListenCapture();
      return;
    }

    if (
      ((this.state === "listen" && this.listeningAfterBlockedInvestigation) ||
        this.lockedInvestigationDoor?.isLocked) &&
      this.destination.distanceTo(position) < REPATH_DISTANCE
    )
      return;

    const transmission = this.acoustics.settings.hearing
      ? this.acoustics.result.hearing
      : 1;
    if (
      distance <=
      this.settings.hearingRadius * loudness * transmission * stairHearing
    ) {
      this.investigate(position);
    }
  }

  // She runs at the doll, turning to face it, until she is at `captureDistance`; then the attack
  private startListenCapture(): void {
    this.captureTime = 0;
  }

  private updateListenCapture(delta: number): void {
    this.captureTime += delta;
    const s = this.settings;
    const dx = this.player.position.x - this.position.x;
    const dz = this.player.position.z - this.position.z;
    const distance = Math.hypot(dx, dz);
    this.yaw +=
      this.getTurnTo(dx, dz) * (1 - Math.exp(-CAPTURE_TURN_RATE * delta));
    const step = Math.min(
      s.investigateSpeed * delta,
      Math.max(distance - s.captureDistance, 0)
    );
    if (distance > 0) {
      this.position.x += (dx / distance) * step;
      this.position.z += (dz / distance) * step;
    }
    this.speed = delta > 0 ? step / delta : 0;
    this.turn = 0;
    this.yawVelocity = 0;
    this.updateBody(delta);
    if (
      distance - step <= s.captureDistance + 1e-3 ||
      this.captureTime >= CAPTURE_MAX_RUN_TIME
    ) {
      this.captureTime = -1;
      this.experience.game.kill("caught");
    }
  }

  // Called by the death sequence once she has caught the doll: she is put in front of it, facing
  // it, where the attack clip and the death camera expect it, and the clip is played from there
  public beginAttack(): void {
    const player = this.player.position;
    const dx = player.x - this.position.x;
    const dz = player.z - this.position.z;
    if (dx !== 0 || dz !== 0) this.yaw = Math.atan2(-dx, -dz);
    const distance = this.settings.captureDistance;
    this.position.set(
      player.x + Math.sin(this.yaw) * distance,
      player.y,
      player.z + Math.cos(this.yaw) * distance
    );
    this.captureTime = -1;
    this.stand();
    this.body.setPose(this.position, this.yaw, 0);
  }

  public updateAttack(time: number): void {
    this.body.setPose(this.position, this.yaw, 0);
    this.body.playAttack(time, this.yaw);
  }

  // Attack time at which her clip is held and she shakes the doll in place
  public setAttackDebug(folder: FolderApi): void {
    this.body.setAttackDebug(folder);
  }

  public get attackFreeze(): number {
    return this.body.settings.attackFreeze;
  }

  public getAttackBody(out: AttackBody): void {
    this.body.getAttackBody(out);
  }

  // Tested at head height so furniture doesn't count, only walls and closed doors
  private isInSameSpace(noise: THREE.Vector3): boolean {
    const y = Math.max(noise.y, this.position.y) + SOUND_RAY_HEIGHT;
    return this.collisions.isSegmentClear(this.position, noise, 0, y, y + 0.1);
  }

  private investigate(noise: THREE.Vector3, replan = false): void {
    if (
      !replan &&
      this.state === "investigate" &&
      this.destination.distanceTo(noise) < REPATH_DISTANCE
    ) {
      this.destination.copy(noise);
      if (this.pathIndex >= this.path.length) this.target.copy(noise);
      return;
    }

    this.setState("investigate");
    this.retriedInvestigation = false;
    this.listeningAfterBlockedInvestigation = false;
    this.lockedInvestigationDoor = null;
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

  private startSearch(): void {
    this.searchedRooms.fill(0);
    const nearNoise = this.graph.nearest(this.destination);
    const noiseRoom = this.graph.waypoints[nearNoise]?.room ?? -1;
    if (noiseRoom !== -1) this.searchedRooms[noiseRoom] = 1;
    this.searchRemaining = this.settings.searchDuration;
    this.searchRoomsRemaining = this.settings.searchRooms;
    this.hasDestination = false;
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
    this.startPatrolLeg();
  }

  private startPatrolLeg(): void {
    this.hasDestination = false;
    this.patrolTarget = -1;
    this.retriedPatrolLeg = false;

    const count = this.patrolRooms.length;
    const nearest = this.graph.nearest(this.position);
    const currentRoom = this.graph.waypoints[nearest]?.room ?? -1;
    for (let i = 0; i < count; i++) {
      const room = this.patrolRooms[this.patrolIndex % count];
      this.patrolIndex = (this.patrolIndex + 1) % count;
      if (room === currentRoom) continue;

      const points = this.graph.rooms[room].waypoints;
      const first = Math.floor(Math.random() * points.length);
      for (let offset = 0; offset < points.length; offset++) {
        const target = points[(first + offset) % points.length];
        if (!this.graph.findPath(this.position, target, this.path)) continue;
        this.patrolTarget = target;
        this.startPath();
        return;
      }
    }

    this.path.length = 0;
    this.target.copy(this.position);
    this.pauseTime = Math.max(0.25, this.settings.stuckDuration);
    this.stand();
  }

  private startPath(): void {
    this.pathIndex = 0;
    this.stuckTime = 0;
    this.aimAtCurrentPoint();
  }

  private aimAtCurrentPoint(): boolean {
    this.bestInvestigateDistance = Infinity;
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
    this.pathIndex++;
    this.stuckTime = 0;

    if (!this.aimAtCurrentPoint()) this.arrive();
  }

  private arrive(): void {
    if (this.state === "investigate") {
      for (const door of this.doors.doors) {
        if (
          door.isLocked &&
          this.isDoorWithinReach(door) &&
          this.crossesLeaf(door, this.destination)
        ) {
          this.lockedInvestigationDoor = door;
          break;
        }
      }
      this.listenTime = 0;
      this.setState("listen");
      return;
    }

    if (this.state === "search") {
      this.pauseTime = this.settings.listenDuration;
      if (this.pauseTime === 0) this.searchNextRoom();
      return;
    }

    this.pauseTime = Math.random() * this.settings.maxPause;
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
    const towardX = this.target.x - this.position.x;
    const towardZ = this.target.z - this.position.z;
    const steerProgress =
      (this.steer.x - this.position.x) * towardX +
      (this.steer.z - this.position.z) * towardZ;
    // A sharp return can bring the steering point back under her feet.
    if (steerProgress < 0.5 * distance * distance) return this.target;

    return this.graph.isWalkable(this.position, this.steer)
      ? this.steer
      : this.target;
  }

  public update(): void {
    const delta = this.time.delta;
    const s = this.settings;
    this.clock += delta;

    if (this.frozen) {
      this.stand();
      this.updateBody(delta);
      return;
    }

    const playerOnDifferentFloor = this.playerOnDifferentFloor;
    if (playerOnDifferentFloor) {
      this.captureTime = -1;
      if (this.state !== "patrol") {
        this.lockedInvestigationDoor = null;
        this.resumePatrol();
      }
    }

    if (this.captureTime >= 0) {
      this.updateListenCapture(delta);
      return;
    }

    if (this.state === "search") {
      this.searchRemaining -= delta;
      if (this.searchRemaining <= 0) this.resumePatrol();
    }

    const screaming = this.senses.ears.phase === "scream";
    if (!screaming) this.openDoorsAhead();

    if (screaming) {
      this.stand();
    } else if (
      (this.state === "investigate" || this.state === "listen") &&
      this.closeBlockingDoor(this.destination, true)
    ) {
      this.investigate(this.destination, true);
      this.stand();
    } else if (this.state === "listen") {
      this.stand();
      this.listenTime += delta;
      if (this.listenTime >= s.listenDuration) {
        if (s.searchRooms > 0 && !this.lockedInvestigationDoor?.isLocked)
          this.startSearch();
        else this.resumePatrol();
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

    this.updateBody(delta);

    if (this.abilities.hearsBreathing) {
      this.hear(this.player.position, this.senses.mouth.breathing);
    }
    if (this.captureTime < 0 && !this.experience.debug.acousticsUi)
      this.checkPlayer(playerOnDifferentFloor);
    this.updateScareGrace(delta);
    this.updateScream(delta, playerOnDifferentFloor);

    this.debugView?.update(this.position, s.hearingRadius, s.killRadius);
    this.debugHud?.update(
      this.state,
      this.playerDistance,
      s.hearingRadius,
      s.killRadius,
      this.nextScreamIn,
      playerOnDifferentFloor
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
    } else if (stepping > WALKING_SPEED)
      clip = this.body.getLocomotionClip(stepping);
    this.body.animate(clip, stepping, delta);
    const ears = this.senses.ears;
    if (ears.phase === "scream") {
      this.body.applyScream(ears.screamElapsed, ears.screamDuration);
    }
    this.body.setPose(
      this.position,
      this.yaw,
      this.lean * s.leanAngle * THREE.MathUtils.DEG2RAD,
      this.twist
    );
  }

  private getTurnTo(dx: number, dz: number): number {
    if (dx === 0 && dz === 0) return 0;

    const desiredYaw = Math.atan2(-dx, -dz);
    return (
      THREE.MathUtils.euclideanModulo(
        desiredYaw - this.yaw + Math.PI,
        Math.PI * 2
      ) - Math.PI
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
    const turn = this.getTurnTo(dx, dz);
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

    // Tight doorway waypoints can be orbited indefinitely if she keeps moving through wide turns.
    const arcTurn = this.graph.waypoints[this.path[this.pathIndex]]?.doorLane
      ? 0
      : s.arcTurn;
    const alignment = THREE.MathUtils.clamp(
      (Math.cos(turn) + arcTurn) / (1 + arcTurn),
      0,
      1
    );
    const speed =
      this.state === "investigate" ? s.investigateSpeed : s.patrolSpeed;
    const distance = Math.hypot(dx, dz);
    // Slow down near the steering point so she can turn tightly enough to reach it.
    const approachSpeed =
      this.state === "investigate"
        ? Math.min(speed, distance * INVESTIGATE_APPROACH_RATE)
        : speed;
    const step = approachSpeed * alignment * delta;
    this.position.x -= Math.sin(this.yaw) * step;
    this.position.z -= Math.cos(this.yaw) * step;

    this.collisions.resolve(
      this.position,
      s.radius,
      this.position.y + FEET_CLEARANCE,
      this.position.y + s.height,
      true
    );
    const floor = this.collisions.getFloorHeight(
      this.position.x,
      this.position.z,
      this.position.y
    );
    if (floor !== null) this.position.y = floor;

    const moveX = this.position.x - this.previousPosition.x;
    const moveZ = this.position.z - this.previousPosition.z;
    const moved = Math.hypot(moveX, moveZ);
    const progress = distance > 0 ? (moveX * dx + moveZ * dz) / distance : 0;
    this.previousPosition.copy(this.position);
    this.speed = delta > 0 ? moved / delta : 0;
    if (this.state === "investigate") this.trackInvestigationProgress(delta);
    else
      this.updateStuck(this.state === "patrol" ? progress : moved, step, delta);
    this.updateFootsteps(moved);
  }

  private trackInvestigationProgress(delta: number): void {
    const distance = Math.hypot(
      this.target.x - this.position.x,
      this.target.z - this.position.z
    );
    if (
      distance <=
      this.bestInvestigateDistance - INVESTIGATE_PROGRESS_DISTANCE
    ) {
      this.bestInvestigateDistance = distance;
      this.stuckTime = 0;
      return;
    }
    this.stuckTime += delta;
    if (this.stuckTime >= this.settings.stuckDuration) this.unstick();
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
      const blockedTo = this.path[this.pathIndex];
      if (!this.retriedInvestigation && blockedTo !== undefined) {
        this.retriedInvestigation = true;
        const blockedFrom = this.path[this.pathIndex - 1] ?? -1;
        const goal = this.graph.nearest(this.destination);
        if (
          goal !== -1 &&
          this.graph.findPath(
            this.position,
            goal,
            this.path,
            blockedFrom,
            blockedTo
          )
        ) {
          this.startPath();
          return;
        }
      }
      this.listeningAfterBlockedInvestigation = true;
      this.arrive();
      return;
    }

    if (this.state === "search") {
      this.searchNextRoom();
      return;
    }

    if (!this.retriedPatrolLeg && this.patrolTarget !== -1) {
      this.retriedPatrolLeg = true;
      const blockedFrom = this.path[this.pathIndex - 1] ?? -1;
      const blockedTo = this.path[this.pathIndex];
      if (
        this.graph.findPath(
          this.position,
          this.patrolTarget,
          this.path,
          blockedFrom,
          blockedTo
        )
      ) {
        this.startPath();
        return;
      }
    }

    this.startPatrolLeg();
  }

  // An open leaf lying across her way: she pushes it shut, as she isn't walking through that doorway
  private closeBlockingDoor(
    toward = this.target,
    requireDirectRoute = false
  ): boolean {
    const doors = this.doors.doors;
    for (let i = 0; i < doors.length; i++) {
      const door = doors[i];
      if (!door.isOpen || door.holdOpen || !this.canTouchDoor(i, false))
        continue;
      if (!this.isDoorWithinReach(door)) continue;
      if (door.isCrossedBy(this.position, toward)) continue;
      if (!this.crossesLeaf(door, toward)) continue;
      if (this.isDoorOnPathAhead(door)) continue;
      // Ignore moving leaves while ruling out walls or stairs between her and the noise.
      if (
        requireDirectRoute &&
        !this.graph.isWalkable(this.position, toward, false, true)
      )
        continue;
      door.close();
      this.touchDoor(i, false);
      return true;
    }
    return false;
  }

  private canTouchDoor(index: number, opening: boolean): boolean {
    if (this.doorOpenedLast[index] === (opening ? 1 : 0)) return true;
    return this.clock - this.doorTouchedAt[index] >= this.settings.doorCooldown;
  }

  private touchDoor(index: number, opened: boolean): void {
    this.doorTouchedAt[index] = this.clock;
    this.doorOpenedLast[index] = opened ? 1 : 0;
  }

  // Her next few waypoints, not only the straight line to where she is heading (the noise she
  // investigates may lie past the leaf while her way goes through the doorway)
  private isDoorOnPathAhead(door: Door): boolean {
    const waypoints = this.graph.waypoints;
    let from = this.position;
    let to = this.target;
    const last = Math.min(
      this.path.length - 1,
      this.pathIndex + DOOR_PATH_LOOKAHEAD
    );
    for (let i = this.pathIndex; ; i++) {
      if (door.isCrossedNear(from, to, DOORWAY_RADIUS)) return true;
      if (i + 1 > last) return false;
      from = to;
      to = waypoints[this.path[i + 1]].position;
    }
  }

  private crossesLeaf(door: Door, toward: THREE.Vector3): boolean {
    return (
      door.collider !== null &&
      this.collisions.segmentCrosses(
        door.collider,
        this.position,
        toward,
        this.settings.radius
      )
    );
  }

  private isDoorWithinReach(door: Door): boolean {
    const dx = door.aimPoint.x - this.position.x;
    const dz = door.aimPoint.z - this.position.z;
    const reach = this.settings.doorReach;
    return (
      dx * dx + dz * dz <= reach * reach &&
      Math.abs(door.aimPoint.y - this.position.y) <= this.settings.height
    );
  }

  private updateFootsteps(moved: number): void {
    this.stepDistance += moved;
    if (this.stepDistance < this.settings.stepLength) return;

    this.stepDistance = 0;
    this.footstepPosition.copy(this.position);
    this.playFootstepSound();
    this.trigger("footstep", this.footstepPosition);
    this.debugHud?.step();
  }

  public getVoicePose(position: THREE.Vector3, forward: THREE.Vector3): void {
    this.body.getVoicePose(position, forward);
  }

  public playFootstepSound(): void {
    const { audible } = this.acoustics;
    this.acoustics.getLocalPanningOffset(this.object, this.stepSoundOffset);
    this.voice.play(
      "nannyStep",
      audible.stepGain,
      audible.cutoff,
      this.stepSoundOffset
    );
  }

  // Only the doorways her way goes through: a door she pushed shut beside her stays shut
  private openDoorsAhead(): void {
    const doors = this.doors.doors;
    for (let i = 0; i < doors.length; i++) {
      const door = doors[i];
      if (door.isLocked || door.isOpen || !this.canTouchDoor(i, true)) continue;
      if (!this.isDoorWithinReach(door)) continue;
      if (door.isCrossedBy(this.position, this.target)) {
        door.open(this.position);
        this.touchDoor(i, true);
      }
    }
  }

  private checkPlayer(playerOnDifferentFloor: boolean): void {
    const s = this.settings;
    const player = this.player.position;
    this.playerDistance = player.distanceTo(this.position);
    this.senses.nannyNear =
      !playerOnDifferentFloor && this.playerDistance <= s.killRadius;
    if (playerOnDifferentFloor) return;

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

  private updateScareGrace(delta: number): void {
    this.scareGraceRemaining =
      this.state === "investigate"
        ? this.settings.scareGrace
        : Math.max(0, this.scareGraceRemaining - delta);
    this.senses.eyes.scareHold = this.scareGraceRemaining > 0;
  }

  private updateScream(delta: number, playerOnDifferentFloor: boolean): void {
    if (
      this.state !== "patrol" ||
      !this.abilities.screams ||
      this.silenced ||
      this.scareGraceRemaining > 0
    )
      return;

    this.nextScreamIn = Math.max(0, this.nextScreamIn - delta);
    if (
      this.nextScreamIn > 0 ||
      (!playerOnDifferentFloor && !this.isPlayerOutsideHearingRadius())
    )
      return;

    this.senses.ears.triggerScream();
    this.scheduleScream();
  }

  private isPlayerOutsideHearingRadius(): boolean {
    return (
      this.position.distanceToSquared(this.player.position) >
      this.settings.hearingRadius ** 2
    );
  }

  public destroy(): void {
    this.unsubscribeFootstep();
    this.freezeBinding?.dispose();
    this.debugFolder?.dispose();
    this.debugView?.destroy();
    this.debugHud?.destroy();
    this.voice.destroy();
    this.body.destroy();
  }
}
