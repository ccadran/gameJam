import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type DollVision from "../../Experience/DollVision";
import type Screens from "../../UI/Screens";
import type Nanny from "../Nanny/Nanny";
import type { AttackBody } from "../Nanny/NannyBody";
import type Player from "../Player/Player";
import DeathCamera from "./DeathCamera";

const Y_AXIS = new THREE.Vector3(0, 1, 0);

// The death when the nanny catches the doll: she plays her attack clip, takes the doll (the
// camera) by the neck and shakes it, then the screen distorts to black (the game over look of
// DollVision), where `onComplete` is called to restart the run. Her clip and the camera are pure
// functions of the sequence's clock.
export default class CaptureSequence {
  public readonly settings = {
    // From her catching the doll, how long the camera takes to join the pose the attack gives it
    approach: 0.3,
    // When the game over look starts, and how long it takes to reach black
    overStart: 0.63,
    overDuration: 2.5,
  };

  public readonly camera = new DeathCamera();

  private threeCamera: THREE.PerspectiveCamera;
  private dollVision: DollVision;
  private screens: Screens;
  private nanny: Nanny;
  private player: Player;
  private active = false;
  private clock = 0;
  private hold = 0;
  private blackShown = false;
  private onComplete: (() => void) | null = null;

  private readonly body: AttackBody = {
    hands: new THREE.Vector3(),
    head: new THREE.Vector3(),
    chest: new THREE.Vector3(),
    hips: new THREE.Vector3(),
  };
  private readonly fromPosition = new THREE.Vector3();
  private readonly fromQuaternion = new THREE.Quaternion();
  private readonly position = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly yawQuaternion = new THREE.Quaternion();

  constructor(nanny: Nanny, player: Player, screens: Screens) {
    const experience = new Experience();
    this.threeCamera = experience.camera.instance;
    this.dollVision = experience.renderer.dollVision;
    this.nanny = nanny;
    this.player = player;
    this.screens = screens;
  }

  public get isActive(): boolean {
    return this.active;
  }

  // hold: minimum time before onComplete, spent on the black screen once the look is done
  public play(onComplete: () => void, hold = 0): void {
    this.onComplete = onComplete;
    this.hold = hold;
    this.clock = 0;
    this.blackShown = false;
    this.active = true;
    this.fromPosition.copy(this.threeCamera.position);
    this.fromQuaternion.copy(this.threeCamera.quaternion);
    this.nanny.beginAttack();
    this.update(0);
  }

  public update(delta: number): void {
    if (!this.active) return;
    const s = this.settings;
    this.clock += delta;

    this.nanny.updateAttack(this.clock);
    this.nanny.getAttackBody(this.body);
    this.camera.pose(
      this.clock,
      this.body,
      this.player.settings.eyeHeight,
      this.nanny.settings.captureDistance,
      this.nanny.attackFreeze,
      this.position,
      this.quaternion
    );
    this.position
      .applyAxisAngle(Y_AXIS, this.nanny.yaw)
      .add(this.nanny.position);
    this.yawQuaternion.setFromAxisAngle(Y_AXIS, this.nanny.yaw);
    this.quaternion.premultiply(this.yawQuaternion);

    const weight = THREE.MathUtils.smootherstep(
      this.clock / Math.max(s.approach, 1e-3),
      0,
      1
    );
    this.threeCamera.position.lerpVectors(
      this.fromPosition,
      this.position,
      weight
    );
    this.threeCamera.quaternion.slerpQuaternions(
      this.fromQuaternion,
      this.quaternion,
      weight
    );

    const progress = THREE.MathUtils.clamp(
      (this.clock - s.overStart) / Math.max(s.overDuration, 1e-3),
      0,
      1
    );
    this.dollVision.gameOver.progress = progress;
    if (progress < 1) return;

    // Black: the veil takes over, so the look can be switched off under it
    if (!this.blackShown) {
      this.blackShown = true;
      this.screens.setVeil(1);
    }
    if (this.clock >= this.hold) {
      this.active = false;
      this.onComplete?.();
    }
  }

  public stop(): void {
    this.active = false;
    this.dollVision.gameOver.progress = 0;
  }

  public setDebug(folder: FolderApi): void {
    const s = this.settings;
    const c = this.camera.settings;
    folder.addBinding(s, "approach", { min: 0.05, max: 1, step: 0.01 });
    folder.addBinding(s, "overStart", {
      min: 0,
      max: 5,
      step: 0.01,
      label: "game over starts (s)",
    });
    folder.addBinding(s, "overDuration", {
      min: 0.5,
      max: 15,
      step: 0.1,
      label: "game over duration (s)",
    });
    this.nanny.setAttackDebug(folder);
    folder.addBinding(c, "grabTime", { min: 0, max: 2, step: 0.01 });
    folder.addBinding(c, "pullDuration", { min: 0.05, max: 2, step: 0.01 });
    folder.addBinding(c, "dressRadius", { min: 0, max: 1, step: 0.01 });
    folder.addBinding(c, "chestRadius", { min: 0, max: 1, step: 0.01 });
    folder.addBinding(c, "headRadius", { min: 0, max: 1, step: 0.01 });
  }
}
