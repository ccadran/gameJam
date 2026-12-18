import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type { InputState } from "../../Input/InputState";
import type Time from "../../Utils/Time";
import EventEmitter from "../../Utils/EventEmitter";
import type Collisions from "../World/Collisions";
import type { FloorInfo } from "../World/Collisions";
import type House from "../World/House";
import type Usable from "./Usable";
import CellarLadder from "./CellarLadder";

const KEY_PREFIX = "KEY_";
const FEET_CLEARANCE = 0.05;

interface Grabbable {
  id: string;
  object: THREE.Object3D;
  aimPoint: THREE.Vector3;
  taken: boolean;
}

// Height climbed between two rungs of the cellar ladder: one rung step each
const RUNG_SPACING = 0.35;

export type StepSurface = "floor" | "stairs";

export default class Player extends EventEmitter<{
  footstep: THREE.Vector3;
  // a rung of the cellar ladder climbed (audio only: the nanny doesn't hear it)
  rungStep: void;
  grabbed: { id: string };
  used: { targetId: string; itemId: string | null };
  // grab or use pressed with nothing to act on
  missed: void;
}> {
  public readonly settings = {
    speed: 1.2,
    backwardSpeed: 0.6,
    sneakSpeed: 0.5,
    sneakThreshold: 0.7,
    sneakLoudness: 0.278,
    turnSpeed: 120,
    pitchSpeed: 90,
    pitchLimit: 45,
    radius: 0.25,
    height: 1.2,
    eyeHeight: 1.1,
    reach: 1.2,
    aimAngle: 40,
    stepLength: 0.55,
    bobHeight: 0.018,
    bobSway: 0.01,
    bobRoll: 0.35,
    bobSmoothing: 8,
    // Madness head sway: a slow, uneven wobble of the view (degrees at full madness), so the ghost
    // trails show even while standing still. Camera only: aiming keeps the steady gaze
    hauntSwayYaw: 3,
    hauntSwayPitch: 1.8,
    hauntSwayRoll: 3.2,
    hauntSwaySpeed: 0.7,
  };

  public readonly position = new THREE.Vector3();
  public yaw = 0;
  public pitch = 0;
  public heldItem: string | null = null;
  public enabled = true;
  public sneaking = false;
  public stepLoudness = 1;
  // What the last footstep landed on: the stairs are the only sloped floor
  public stepSurface: StepSurface = "floor";
  // 0–1, set by World from eyes.madness
  public madnessLevel = 0;

  private input: InputState;
  private time: Time;
  private camera: THREE.PerspectiveCamera;
  private collisions: Collisions;
  private spawn: THREE.Object3D;
  private grabbables: Grabbable[];
  private usables: Usable[] = [];
  private cellarLadder: CellarLadder | null;

  private stepDistance = 0;
  private rungDistance = 0;
  private floorInfo: FloorInfo = { sloped: false };
  private bobPhase = 0;
  private bobWeight = 0;
  private previousPosition = new THREE.Vector3();
  private eye = new THREE.Vector3();
  private gaze = new THREE.Vector3();
  private toTarget = new THREE.Vector3();
  private footstepPosition = new THREE.Vector3();
  private spawnForward = new THREE.Vector3();
  private debugFolder: FolderApi | null = null;
  private debugMarker: THREE.Group | null = null;
  private unsubscribeDebugCamera: (() => void) | null = null;

  constructor(collisions: Collisions, house: House) {
    super();
    const experience = new Experience();
    this.input = experience.input.state;
    this.time = experience.time;
    this.camera = experience.camera.instance;
    this.camera.rotation.order = "YXZ";
    this.collisions = collisions;
    this.spawn = house.getMarker("SPAWN_player");
    this.grabbables = this.findGrabbables(house);
    this.cellarLadder = CellarLadder.fromHouse(house);

    this.setDebug();
    this.reset();
  }

  private findGrabbables(house: House): Grabbable[] {
    return house.findByPrefix(KEY_PREFIX).map((object) => ({
      id: object.name.slice(KEY_PREFIX.length),
      object,
      aimPoint: object.getWorldPosition(new THREE.Vector3()),
      taken: false,
    }));
  }

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui) return;

    this.setDebugMarker();
    this.debugFolder = ui.addFolder({ title: "Player", expanded: false });
    const s = this.settings;
    this.debugFolder.addBinding(s, "speed", { min: 0, max: 5, step: 0.05 });
    this.debugFolder.addBinding(s, "backwardSpeed", {
      min: 0,
      max: 5,
      step: 0.05,
    });
    this.debugFolder.addBinding(s, "sneakSpeed", {
      min: 0,
      max: 5,
      step: 0.05,
    });
    this.debugFolder.addBinding(s, "sneakThreshold", { min: 0.2, max: 1 });
    this.debugFolder.addBinding(s, "sneakLoudness", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "turnSpeed", { min: 0, max: 360, step: 1 });
    this.debugFolder.addBinding(s, "radius", { min: 0.1, max: 0.6 });
    this.debugFolder.addBinding(s, "eyeHeight", { min: 0.3, max: 2 });
    this.debugFolder.addBinding(s, "reach", { min: 0.3, max: 3 });
    this.debugFolder.addBinding(s, "aimAngle", { min: 5, max: 90, step: 1 });
    this.debugFolder.addBinding(s, "stepLength", { min: 0.1, max: 2 });
    this.debugFolder.addBinding(s, "pitchSpeed", { min: 0, max: 360, step: 1 });
    this.debugFolder.addBinding(s, "pitchLimit", { min: 0, max: 89 });

    const bob = this.debugFolder.addFolder({ title: "Head bob" });
    bob.addBinding(s, "bobHeight", { min: 0, max: 0.1, step: 0.001 });
    bob.addBinding(s, "bobSway", { min: 0, max: 0.1, step: 0.001 });
    bob.addBinding(s, "bobRoll", { min: 0, max: 5, step: 0.1 });
    bob.addBinding(s, "bobSmoothing", { min: 1, max: 30, step: 0.5 });
  }

  // Shown in "Senses → Eyes" next to the madness, not in the "Player" folder
  public addSwayDebug(parent: FolderApi): void {
    const s = this.settings;
    const sway = parent.addFolder({ title: "Madness sway" });
    sway.addBinding(this, "madnessLevel", {
      label: "level",
      readonly: true,
      view: "graph",
      min: 0,
      max: 1,
    });
    sway.addBinding(s, "hauntSwayYaw", { label: "yaw", min: 0, max: 20 });
    sway.addBinding(s, "hauntSwayPitch", { label: "pitch", min: 0, max: 20 });
    sway.addBinding(s, "hauntSwayRoll", { label: "roll", min: 0, max: 20 });
    sway.addBinding(s, "hauntSwaySpeed", { label: "speed", min: 0, max: 2 });
  }

  public registerUsable(usable: Usable): void {
    this.usables.push(usable);
  }

  public consumeHeldItem(): void {
    this.heldItem = null;
  }

  public setPose(position: THREE.Vector3, yaw: number): void {
    this.cellarLadder?.reset();
    this.position.copy(position);
    this.previousPosition.copy(position);
    this.yaw = yaw;
    this.pitch = 0;
    this.syncCamera();
  }

  public isBelowCellarHatch(y: number): boolean {
    return this.cellarLadder?.containsHeight(y) ?? false;
  }

  public reset(): void {
    this.heldItem = null;
    this.sneaking = false;
    this.stepLoudness = 1;
    this.stepSurface = "floor";
    this.madnessLevel = 0;
    this.stepDistance = 0;
    this.rungDistance = 0;
    this.bobPhase = 0;
    this.bobWeight = 0;
    for (const grabbable of this.grabbables) {
      grabbable.taken = false;
      grabbable.object.visible = true;
    }

    this.spawn.getWorldPosition(this.toTarget);
    this.spawn.getWorldDirection(this.spawnForward);
    // Object3D.getWorldDirection returns local +Z, markers face local -Z
    this.setPose(
      this.toTarget,
      Math.atan2(this.spawnForward.x, this.spawnForward.z)
    );
  }

  // Only built in #debug: shows the body from the debug camera
  private setDebugMarker(): void {
    const experience = new Experience();
    const material = new THREE.MeshBasicMaterial({ color: "#00e5ff" });
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 1, 16).translate(0, 0.5, 0),
      material
    );
    const nose = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.08, 0.3).translate(0, 0, -0.15),
      material
    );

    this.debugMarker = new THREE.Group();
    this.debugMarker.add(body, nose);
    experience.scene.add(this.debugMarker);

    const camera = experience.camera;
    this.debugMarker.visible = camera.useDebugCamera;
    this.unsubscribeDebugCamera = camera.on("debugCameraChange", (active) => {
      if (this.debugMarker) this.debugMarker.visible = active;
    });
  }

  private updateDebugMarker(): void {
    if (!this.debugMarker) return;

    const s = this.settings;
    const [body, nose] = this.debugMarker.children;
    this.debugMarker.position.copy(this.position);
    this.debugMarker.rotation.y = this.yaw;
    body.scale.set(s.radius, s.height, s.radius);
    nose.position.set(0, s.eyeHeight, -s.radius);
  }

  public update(interact = true): void {
    if (this.enabled) {
      const delta = this.time.delta;
      this.updateLook(delta);
      const yBefore = this.position.y;
      const climbing = this.cellarLadder?.update(
        this.position,
        this.input.move,
        this.yaw,
        delta
      );
      if (climbing) {
        this.bobWeight = 0;
        this.stepDistance = 0;
        this.updateRungSteps(Math.abs(this.position.y - yBefore));
      } else {
        this.rungDistance = 0;
        this.updateBody(delta);
      }
      this.syncCamera();
      if (!climbing && interact) this.updateInteractions();
    }
    this.updateDebugMarker();
  }

  private updateBody(delta: number): void {
    const { move } = this.input;
    const s = this.settings;

    this.previousPosition.copy(this.position);
    const length = Math.hypot(move.x, move.y);
    if (length > 0) {
      this.sneaking = length < s.sneakThreshold;
      const walkSpeed = move.y < 0 ? s.backwardSpeed : s.speed;
      const speed = this.sneaking
        ? Math.min(s.sneakSpeed, walkSpeed)
        : walkSpeed;
      const forward = (move.y / length) * speed * delta;
      const strafe = (move.x / length) * speed * delta;
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      this.position.x += -sin * forward + cos * strafe;
      this.position.z += -cos * forward - sin * strafe;
    }

    this.collisions.resolve(
      this.position,
      s.radius,
      this.position.y + FEET_CLEARANCE,
      this.position.y + s.height
    );
    const floor = this.collisions.getFloorHeight(
      this.position.x,
      this.position.z,
      this.position.y,
      this.floorInfo
    );
    if (floor !== null) this.position.y = floor;

    const walked = Math.hypot(
      this.position.x - this.previousPosition.x,
      this.position.z - this.previousPosition.z
    );
    this.stepDistance += walked;
    this.updateBob(walked, delta);
    if (this.stepDistance >= s.stepLength) {
      this.stepDistance -= s.stepLength;
      this.footstepPosition.copy(this.position);
      this.stepLoudness = this.sneaking ? s.sneakLoudness : 1;
      this.stepSurface = this.floorInfo.sloped ? "stairs" : "floor";
      this.trigger("footstep", this.footstepPosition);
    }
  }

  private updateRungSteps(climbed: number): void {
    this.rungDistance += climbed;
    if (this.rungDistance < RUNG_SPACING) return;

    this.rungDistance -= RUNG_SPACING;
    this.trigger("rungStep");
  }

  // The phase advances with the distance actually walked, so the lowest point
  // of the bob lands on each footstep and the bob stops against walls.
  private updateBob(walked: number, delta: number): void {
    const s = this.settings;
    this.bobPhase =
      (this.bobPhase + (walked / s.stepLength) * Math.PI) % (Math.PI * 2);

    const speedRatio = delta > 0 ? walked / delta / s.speed : 0;
    const target = Math.min(speedRatio, 1);
    this.bobWeight +=
      (target - this.bobWeight) * (1 - Math.exp(-s.bobSmoothing * delta));
  }

  private updateLook(delta: number): void {
    const { look } = this.input;
    const s = this.settings;
    const pitchLimit = s.pitchLimit * THREE.MathUtils.DEG2RAD;

    this.yaw -= look.x * s.turnSpeed * THREE.MathUtils.DEG2RAD * delta;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch + look.y * s.pitchSpeed * THREE.MathUtils.DEG2RAD * delta,
      -pitchLimit,
      pitchLimit
    );
  }

  private syncCamera(): void {
    this.eye.copy(this.position);
    this.eye.y += this.settings.eyeHeight;
    const s = this.settings;
    const sway = Math.cos(this.bobPhase) * this.bobWeight;
    const lift = -Math.cos(this.bobPhase * 2) * s.bobHeight * this.bobWeight;
    this.camera.position.set(
      this.eye.x + Math.cos(this.yaw) * sway * s.bobSway,
      this.eye.y + lift,
      this.eye.z - Math.sin(this.yaw) * sway * s.bobSway
    );
    let swayYaw = 0;
    let swayPitch = 0;
    let swayRoll = 0;
    if (this.madnessLevel > 0) {
      // Two sines per axis at unrelated frequencies: a drift that never visibly repeats
      const t = this.time.elapsed * s.hauntSwaySpeed * Math.PI * 2;
      const k = (this.madnessLevel * THREE.MathUtils.DEG2RAD) / 1.5;
      swayYaw =
        (Math.sin(t) + 0.5 * Math.sin(t * 2.3 + 1.7)) * s.hauntSwayYaw * k;
      swayPitch =
        (Math.sin(t * 0.8 + 0.6) + 0.5 * Math.sin(t * 1.9 + 2.9)) *
        s.hauntSwayPitch *
        k;
      swayRoll =
        (Math.sin(t * 0.6 + 2.1) + 0.5 * Math.sin(t * 1.4 + 0.3)) *
        s.hauntSwayRoll *
        k;
    }
    this.camera.rotation.set(
      this.pitch + swayPitch,
      this.yaw + swayYaw,
      -sway * s.bobRoll * THREE.MathUtils.DEG2RAD + swayRoll
    );

    const cosPitch = Math.cos(this.pitch);
    this.gaze.set(
      -Math.sin(this.yaw) * cosPitch,
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * cosPitch
    );
  }

  private updateInteractions(): void {
    if (this.input.grab.justPressed) {
      const target =
        this.heldItem === null ? this.findAimed(this.grabbables) : null;
      if (target) {
        target.taken = true;
        target.object.visible = false;
        this.heldItem = target.id;
        this.trigger("grabbed", { id: target.id });
      } else this.trigger("missed");
    }

    if (this.input.use.justPressed) {
      const target = this.findAimed(this.usables);
      if (target) {
        this.trigger("used", { targetId: target.id, itemId: this.heldItem });
      } else this.trigger("missed");
    }
  }

  private findAimed<T extends { aimPoint: THREE.Vector3; taken?: boolean }>(
    candidates: readonly T[]
  ): T | null {
    const minDot = Math.cos(this.settings.aimAngle * THREE.MathUtils.DEG2RAD);
    const reachSq = this.settings.reach * this.settings.reach;
    let best: T | null = null;
    let bestDot = minDot;

    for (const candidate of candidates) {
      if (candidate.taken) continue;

      this.toTarget.subVectors(candidate.aimPoint, this.eye);
      const distanceSq = this.toTarget.lengthSq();
      if (distanceSq > reachSq || distanceSq === 0) continue;

      const dot = this.toTarget.dot(this.gaze) / Math.sqrt(distanceSq);
      if (dot >= bestDot) {
        bestDot = dot;
        best = candidate;
      }
    }

    return best;
  }

  public destroy(): void {
    this.debugFolder?.dispose();
    this.unsubscribeDebugCamera?.();
    if (this.debugMarker) {
      this.debugMarker.removeFromParent();
      for (const child of this.debugMarker.children) {
        const mesh = child as THREE.Mesh;
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    }
  }
}
