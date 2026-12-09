import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type { InputState } from "../../Input/InputState";
import type Time from "../../Utils/Time";
import EventEmitter from "../../Utils/EventEmitter";
import type Collisions from "../World/Collisions";
import type House from "../World/House";
import type Usable from "./Usable";

const KEY_PREFIX = "KEY_";
const FEET_CLEARANCE = 0.05;

interface Grabbable {
  id: string;
  object: THREE.Object3D;
  aimPoint: THREE.Vector3;
  taken: boolean;
}

export default class Player extends EventEmitter<{
  footstep: THREE.Vector3;
  grabbed: { id: string };
  used: { targetId: string; itemId: string | null };
}> {
  public readonly settings = {
    speed: 1.2,
    backwardSpeed: 0.6,
    turnSpeed: 120,
    radius: 0.25,
    height: 1.2,
    eyeHeight: 1.1,
    reach: 1.2,
    aimAngle: 40,
    stepLength: 0.55,
    lookYawLimit: 70,
    lookPitchLimit: 45,
    lookDamping: 8,
  };

  public readonly position = new THREE.Vector3();
  public yaw = 0;
  public heldItem: string | null = null;
  public enabled = true;

  private input: InputState;
  private time: Time;
  private camera: THREE.PerspectiveCamera;
  private collisions: Collisions;
  private spawn: THREE.Object3D;
  private grabbables: Grabbable[];
  private usables: Usable[] = [];

  private lookYaw = 0;
  private lookPitch = 0;
  private stepDistance = 0;
  private previousPosition = new THREE.Vector3();
  private eye = new THREE.Vector3();
  private gaze = new THREE.Vector3();
  private toTarget = new THREE.Vector3();
  private footstepPosition = new THREE.Vector3();
  private spawnForward = new THREE.Vector3();
  private debugFolder: FolderApi | null = null;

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

    this.debugFolder = ui.addFolder({ title: "Player", expanded: false });
    const s = this.settings;
    this.debugFolder.addBinding(s, "speed", { min: 0, max: 5, step: 0.05 });
    this.debugFolder.addBinding(s, "backwardSpeed", {
      min: 0,
      max: 5,
      step: 0.05,
    });
    this.debugFolder.addBinding(s, "turnSpeed", { min: 0, max: 360, step: 1 });
    this.debugFolder.addBinding(s, "radius", { min: 0.1, max: 0.6 });
    this.debugFolder.addBinding(s, "eyeHeight", { min: 0.3, max: 2 });
    this.debugFolder.addBinding(s, "reach", { min: 0.3, max: 3 });
    this.debugFolder.addBinding(s, "aimAngle", { min: 5, max: 90, step: 1 });
    this.debugFolder.addBinding(s, "stepLength", { min: 0.1, max: 2 });
    this.debugFolder.addBinding(s, "lookYawLimit", { min: 0, max: 120 });
    this.debugFolder.addBinding(s, "lookPitchLimit", { min: 0, max: 89 });
    this.debugFolder.addBinding(s, "lookDamping", { min: 1, max: 30 });
  }

  public registerUsable(usable: Usable): void {
    this.usables.push(usable);
  }

  public consumeHeldItem(): void {
    this.heldItem = null;
  }

  public setPose(position: THREE.Vector3, yaw: number): void {
    this.position.copy(position);
    this.previousPosition.copy(position);
    this.yaw = yaw;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.syncCamera();
  }

  public reset(): void {
    this.heldItem = null;
    this.stepDistance = 0;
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

  public update(): void {
    if (!this.enabled) return;

    const delta = this.time.delta;
    this.updateBody(delta);
    this.updateLook(delta);
    this.syncCamera();
    this.updateInteractions();
  }

  private updateBody(delta: number): void {
    const { move } = this.input;
    const s = this.settings;

    this.yaw -=
      Math.sign(move.x) * s.turnSpeed * THREE.MathUtils.DEG2RAD * delta;

    this.previousPosition.copy(this.position);
    const speed = move.y > 0 ? s.speed : move.y < 0 ? -s.backwardSpeed : 0;
    this.position.x -= Math.sin(this.yaw) * speed * delta;
    this.position.z -= Math.cos(this.yaw) * speed * delta;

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

    this.stepDistance += Math.hypot(
      this.position.x - this.previousPosition.x,
      this.position.z - this.previousPosition.z
    );
    if (this.stepDistance >= s.stepLength) {
      this.stepDistance -= s.stepLength;
      this.footstepPosition.copy(this.position);
      this.trigger("footstep", this.footstepPosition);
    }
  }

  // The look offset follows the stick position and springs back to the body's facing on release
  private updateLook(delta: number): void {
    const { look } = this.input;
    const s = this.settings;
    const targetYaw = -look.x * s.lookYawLimit * THREE.MathUtils.DEG2RAD;
    const targetPitch = look.y * s.lookPitchLimit * THREE.MathUtils.DEG2RAD;

    this.lookYaw = THREE.MathUtils.damp(
      this.lookYaw,
      targetYaw,
      s.lookDamping,
      delta
    );
    this.lookPitch = THREE.MathUtils.damp(
      this.lookPitch,
      targetPitch,
      s.lookDamping,
      delta
    );
  }

  private syncCamera(): void {
    this.eye.copy(this.position);
    this.eye.y += this.settings.eyeHeight;
    this.camera.position.copy(this.eye);
    this.camera.rotation.set(this.lookPitch, this.yaw + this.lookYaw, 0);

    const gazeYaw = this.yaw + this.lookYaw;
    const cosPitch = Math.cos(this.lookPitch);
    this.gaze.set(
      -Math.sin(gazeYaw) * cosPitch,
      Math.sin(this.lookPitch),
      -Math.cos(gazeYaw) * cosPitch
    );
  }

  private updateInteractions(): void {
    if (this.input.grab.justPressed && this.heldItem === null) {
      const target = this.findAimed(this.grabbables);
      if (target) {
        target.taken = true;
        target.object.visible = false;
        this.heldItem = target.id;
        this.trigger("grabbed", { id: target.id });
      }
    }

    if (this.input.use.justPressed) {
      const target = this.findAimed(this.usables);
      if (target) {
        this.trigger("used", { targetId: target.id, itemId: this.heldItem });
      }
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
  }
}
