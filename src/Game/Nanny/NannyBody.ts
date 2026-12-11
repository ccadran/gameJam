import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";

export const NANNY_CLIPS = ["idle", "walk", "listen", "scream"] as const;
export type NannyClip = (typeof NANNY_CLIPS)[number];

const LEAN_BONE = "mixamorigSpine";
const LEAN_AXIS = new THREE.Vector3(1, 0, 0);

export default class NannyBody {
  public instance: THREE.Object3D;

  public readonly settings = {
    fade: 0.35,
    // Speed at which the walk clip's feet don't slide (Injured Walk, stride 0.75)
    walkSpeed: 0.65,
    timeScale: 1,
  };

  public override: NannyClip | "auto" = "auto";

  private scene: THREE.Scene;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<NannyClip, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private material: THREE.MeshStandardMaterial | null = null;
  private leanBone: THREE.Object3D;

  private leanQuaternion = new THREE.Quaternion();
  private parentQuaternion = new THREE.Quaternion();
  private parentInverse = new THREE.Quaternion();
  private instanceQuaternion = new THREE.Quaternion();

  constructor() {
    const experience = new Experience();
    this.scene = experience.scene;

    const gltf = experience.resources.getGLTF("nanny");
    this.instance = gltf.scene;
    this.instance.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.castShadow = true;
      if (child.material instanceof THREE.MeshStandardMaterial) {
        this.material = child.material;
      }
    });

    const leanBone = this.instance.getObjectByName(LEAN_BONE);
    if (!leanBone) throw new Error(`Nanny model has no ${LEAN_BONE} bone`);
    this.leanBone = leanBone;

    this.mixer = new THREE.AnimationMixer(this.instance);
    for (const name of NANNY_CLIPS) {
      const clip = THREE.AnimationClip.findByName(gltf.animations, name);
      if (!clip) throw new Error(`Nanny model has no "${name}" animation`);
      this.actions.set(name, this.mixer.clipAction(clip));
    }

    this.scene.add(this.instance);
  }

  public setDebug(folder: FolderApi): void {
    const s = this.settings;
    folder.addBinding(this, "override", {
      label: "clip",
      options: Object.fromEntries(
        ["auto", ...NANNY_CLIPS].map((name) => [name, name])
      ),
    });
    folder.addBinding(s, "timeScale", { min: 0, max: 3 });
    folder.addBinding(s, "walkSpeed", { min: 0.1, max: 3 });
    folder.addBinding(s, "fade", { min: 0, max: 2 });
    folder
      .addButton({ title: "Replay clip" })
      .on("click", () => this.current?.reset());
  }

  // speed: metres per second actually walked, drives the walk cycle rate
  public animate(clip: NannyClip, speed: number, delta: number): void {
    const name = this.override === "auto" ? clip : this.override;
    const action = this.actions.get(name)!;
    if (action !== this.current) this.play(action);

    const rate =
      name === "walk" && this.override === "auto"
        ? speed / this.settings.walkSpeed
        : 1;
    action.timeScale = rate * this.settings.timeScale;
    this.mixer.update(delta);
  }

  private play(action: THREE.AnimationAction): void {
    action.reset().play();
    if (this.current)
      action.crossFadeFrom(this.current, this.settings.fade, false);
    this.current = action;
  }

  public setPose(position: THREE.Vector3, yaw: number, lean: number): void {
    this.instance.position.copy(position);
    this.instance.rotation.y = yaw;
    if (lean !== 0) this.applyLean(lean);
  }

  // Bends the back forward on top of the clip, around the body's own X axis
  private applyLean(lean: number): void {
    const parent = this.leanBone.parent!;
    parent.updateWorldMatrix(true, false);
    parent.getWorldQuaternion(this.parentQuaternion);
    this.instance.getWorldQuaternion(this.instanceQuaternion);
    this.parentQuaternion.premultiply(this.instanceQuaternion.invert());
    this.parentInverse.copy(this.parentQuaternion).invert();

    this.leanQuaternion
      .setFromAxisAngle(LEAN_AXIS, -lean)
      .premultiply(this.parentInverse)
      .multiply(this.parentQuaternion);
    this.leanBone.quaternion.premultiply(this.leanQuaternion);
  }

  public reset(): void {
    this.mixer.stopAllAction();
    this.current = null;
  }

  public setHighlight(color: THREE.ColorRepresentation | null): void {
    if (!this.material) return;
    this.material.emissive.set(color ?? 0x000000);
    this.material.emissiveIntensity = color === null ? 0 : 0.8;
  }

  public destroy(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.instance);
    this.scene.remove(this.instance);
  }
}
