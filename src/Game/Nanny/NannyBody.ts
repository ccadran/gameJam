import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import DeathShake from "../Sequences/DeathShake";

export const NANNY_CLIPS = [
  "idle",
  "walk",
  "run",
  "listen",
  "scream",
  "attack",
] as const;
export type NannyClip = (typeof NANNY_CLIPS)[number];

const HAND_BONES = ["hand_R", "hand_L"] as const;
const HEAD_BONE = "mixamorigHead";
const HIPS_BONE = "mixamorigHips";
const CHEST_BONE = "mixamorigSpine2";
const LEAN_BONE = "mixamorigSpine";
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const LEAN_AXIS = new THREE.Vector3(1, 0, 0);
const TWIST_AXIS = new THREE.Vector3(0, 1, 0);
// Share of the twist each bone takes, from the waist up to the head
const TWIST_BONES = [
  ["mixamorigSpine1", 0.25],
  ["mixamorigSpine2", 0.25],
  ["mixamorigNeck", 0.2],
  ["mixamorigHead", 0.3],
] as const;

// Key points of her body in her own frame (x right, y up, z forward is -Z), for the death camera
export interface AttackBody {
  hands: THREE.Vector3;
  head: THREE.Vector3;
  chest: THREE.Vector3;
  hips: THREE.Vector3;
}

export default class NannyBody {
  public instance: THREE.Object3D;

  public readonly settings = {
    fade: 0.35,
    // Speed at which the walk clip's feet don't slide (Injured Walk, stride 0.75)
    walkSpeed: 0.65,
    // Estimated from the jog's foot travel (Jog Forward), to check on the viewer's moving floor
    runSpeed: 2.3,
    // Above this speed she runs instead of walking
    runFrom: 1.5,
    timeScale: 1,
    // The attack clip is played up to here (seconds), then she shakes the doll in place
    attackFreeze: 0.63,
  };

  public readonly shake: DeathShake;

  public override: NannyClip | "auto" = "auto";

  private scene: THREE.Scene;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<NannyClip, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private material: THREE.MeshStandardMaterial | null = null;
  private leanBone: THREE.Object3D;
  private headBone: THREE.Object3D;
  private voiceForward = new THREE.Vector3(0, 0, -1);
  private twistBones: { bone: THREE.Object3D; share: number }[];

  private screamTracks: {
    bone: THREE.Object3D;
    sample: THREE.QuaternionLinearInterpolant;
    base: THREE.Quaternion;
  }[] = [];
  private handBones: THREE.Object3D[];
  private bodyBones: {
    head: THREE.Object3D;
    chest: THREE.Object3D;
    hips: THREE.Object3D;
  };
  private restPose: {
    bone: THREE.Object3D;
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
  }[] = [];
  private rightAxis = new THREE.Vector3();
  private bonePoint = new THREE.Vector3();
  private screamRotation = new THREE.Quaternion();
  private screamApplied = false;

  private leanQuaternion = new THREE.Quaternion();
  private parentQuaternion = new THREE.Quaternion();
  private parentInverse = new THREE.Quaternion();
  private instanceQuaternion = new THREE.Quaternion();

  // Takes its scene and model from the caller so the clip viewer can run it outside the game
  constructor(scene: THREE.Scene, gltf: GLTF) {
    this.scene = scene;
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
    this.twistBones = TWIST_BONES.map(([name, share]) => {
      const bone = this.instance.getObjectByName(name);
      if (!bone) throw new Error(`Nanny model has no ${name} bone`);
      return { bone, share };
    });

    this.headBone = this.twistBones[this.twistBones.length - 1].bone;
    // The rig's local head axes are not aligned with the model's forward axis.
    this.instance.getWorldQuaternion(this.instanceQuaternion);
    this.headBone.getWorldQuaternion(this.parentInverse).invert();
    this.voiceForward
      .applyQuaternion(this.instanceQuaternion)
      .applyQuaternion(this.parentInverse);

    this.mixer = new THREE.AnimationMixer(this.instance);
    for (const name of NANNY_CLIPS) {
      const clip = THREE.AnimationClip.findByName(gltf.animations, name);
      if (!clip) throw new Error(`Nanny model has no "${name}" animation`);
      this.actions.set(name, this.mixer.clipAction(clip));
    }

    // Keep the hips and legs on the locomotion clip while she screams.
    const scream = this.actions.get("scream")!.getClip();
    this.leanBone.traverse((bone) => {
      const track = scream.tracks.find(
        (t) => t.name === bone.name + ".quaternion"
      );
      if (!track) return;
      this.screamTracks.push({
        bone,
        sample: new THREE.QuaternionLinearInterpolant(
          track.times,
          track.values,
          4
        ),
        base: new THREE.Quaternion(),
      });
    });

    const bone = (name: string): THREE.Object3D => {
      const found = this.instance.getObjectByName(name);
      if (!found) throw new Error(`Nanny model has no ${name} bone`);
      return found;
    };
    this.handBones = HAND_BONES.map(bone);
    this.bodyBones = {
      head: bone(HEAD_BONE),
      chest: bone(CHEST_BONE),
      hips: bone(HIPS_BONE),
    };
    // The upper arms are the hands' grandparents
    this.shake = new DeathShake(
      this.handBones.map((hand) => hand.parent?.parent ?? hand),
      this.bodyBones.chest
    );
    this.instance.traverse((child) => {
      if (child instanceof THREE.Bone)
        this.restPose.push({
          bone: child,
          position: child.position.clone(),
          quaternion: child.quaternion.clone(),
        });
    });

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
    folder.addBinding(s, "runSpeed", { min: 0.5, max: 5 });
    folder.addBinding(s, "runFrom", { min: 0.5, max: 4 });
    folder.addBinding(s, "fade", { min: 0, max: 2 });
    folder
      .addButton({ title: "Replay clip" })
      .on("click", () => this.current?.reset());
  }

  public setAttackDebug(folder: FolderApi): void {
    const a = this.shake.settings;
    folder.addBinding(this.settings, "attackFreeze", {
      min: 0.1,
      max: 2,
      step: 0.01,
      label: "attack stops at (s)",
    });
    folder.addBinding(a, "frequency", { min: 0, max: 8, step: 0.05 });
    folder.addBinding(a, "armPitch", { min: 0, max: 60, step: 0.5 });
    folder.addBinding(a, "armSide", { min: 0, max: 60, step: 0.5 });
    folder.addBinding(a, "armRoll", { min: 0, max: 40, step: 0.5 });
    folder.addBinding(a, "spinePitch", { min: 0, max: 30, step: 0.5 });
    folder.addBinding(a, "spineTwist", { min: 0, max: 30, step: 0.5 });
    folder.addBinding(a, "rampIn", { min: 0, max: 2, step: 0.01 });
  }

  public getLocomotionClip(speed: number): NannyClip {
    return speed > this.settings.runFrom ? "run" : "walk";
  }

  // speed: metres per second actually walked, drives the walk cycle rate
  public animate(clip: NannyClip, speed: number, delta: number): void {
    const name = this.override === "auto" ? clip : this.override;
    const action = this.actions.get(name)!;
    if (action !== this.current) this.play(action);

    const stride =
      name === "walk"
        ? this.settings.walkSpeed
        : name === "run"
          ? this.settings.runSpeed
          : 0;
    const rate = stride > 0 && this.override === "auto" ? speed / stride : 1;
    action.timeScale = rate * this.settings.timeScale;
    // The mixer skips writes for unchanged tracks, including stationary bones.
    if (this.screamApplied) {
      for (const { bone, base } of this.screamTracks)
        bone.quaternion.copy(base);
      this.screamApplied = false;
    }
    this.mixer.update(delta);
  }

  public applyScream(elapsed: number, duration: number): void {
    if (this.override !== "auto" || duration <= 0) return;
    const time =
      (this.actions.get("scream")!.getClip().duration * elapsed) / duration;
    const fade = Math.min(this.settings.fade, duration / 2);
    const weight =
      fade > 0
        ? THREE.MathUtils.smoothstep(
            Math.min(elapsed, duration - elapsed),
            0,
            fade
          )
        : 1;
    for (const { bone, sample, base } of this.screamTracks) {
      base.copy(bone.quaternion);
      this.screamRotation.fromArray(sample.evaluate(time));
      bone.quaternion.slerp(this.screamRotation, weight);
    }
    this.screamApplied = true;
  }

  private play(action: THREE.AnimationAction): void {
    action.reset().play();
    if (this.current)
      action.crossFadeFrom(this.current, this.settings.fade, false);
    this.current = action;
  }

  public getVoicePose(position: THREE.Vector3, forward: THREE.Vector3): void {
    this.headBone.updateWorldMatrix(true, false);
    const matrix = this.headBone.matrixWorld;
    forward.copy(this.voiceForward).transformDirection(matrix);
    position.setFromMatrixPosition(matrix).addScaledVector(forward, 0.12);
  }

  // lean bends the back forward, twist turns the chest and head (radians)
  public setPose(
    position: THREE.Vector3,
    yaw: number,
    lean: number,
    twist = 0
  ): void {
    this.instance.position.copy(position);
    this.instance.rotation.y = yaw;
    if (lean !== 0) this.rotateInBody(this.leanBone, LEAN_AXIS, -lean);
    if (twist !== 0) {
      for (const { bone, share } of this.twistBones) {
        this.rotateInBody(bone, TWIST_AXIS, twist * share);
      }
    }
  }

  // On top of the clip, around an axis of the body's own frame
  private rotateInBody(
    bone: THREE.Object3D,
    axis: THREE.Vector3,
    angle: number
  ): void {
    const parent = bone.parent!;
    parent.updateWorldMatrix(true, false);
    parent.getWorldQuaternion(this.parentQuaternion);
    this.instance.getWorldQuaternion(this.instanceQuaternion);
    this.parentQuaternion.premultiply(this.instanceQuaternion.invert());
    this.parentInverse.copy(this.parentQuaternion).invert();

    this.leanQuaternion
      .setFromAxisAngle(axis, angle)
      .premultiply(this.parentInverse)
      .multiply(this.parentQuaternion);
    bone.quaternion.premultiply(this.leanQuaternion);
  }

  public get attackDuration(): number {
    return this.actions.get("attack")!.getClip().duration;
  }

  // Her pose at a time of the attack clip, as a pure function of that time: the clip plays up to
  // `attackFreeze`, then its last frame is held and the shake sways her on top of it. Call
  // `setPose` first so her yaw and position are in place for the shake's axes.
  public playAttack(time: number, yaw: number): void {
    const action = this.actions.get("attack")!;
    if (action !== this.current) {
      this.mixer.stopAllAction();
      action.reset().play();
      this.current = action;
      this.screamApplied = false;
    }
    const freeze = Math.min(this.settings.attackFreeze, this.attackDuration);
    action.time = Math.min(time, freeze);
    this.mixer.update(0);
    if (time > freeze) {
      this.rightAxis.set(1, 0, 0).applyAxisAngle(Y_AXIS, yaw);
      this.shake.apply(time - freeze, this.rightAxis);
    }
    this.instance.updateMatrixWorld(true);
  }

  // Her key points in her own frame (from the pose last set), whatever her place in the world
  public getAttackBody(out: AttackBody): void {
    const yaw = this.instance.rotation.y;
    const local = (bone: THREE.Object3D, target: THREE.Vector3) =>
      target
        .setFromMatrixPosition(bone.matrixWorld)
        .sub(this.instance.position)
        .applyAxisAngle(Y_AXIS, -yaw);
    local(this.handBones[0], out.hands);
    out.hands.add(local(this.handBones[1], this.bonePoint)).multiplyScalar(0.5);
    local(this.bodyBones.head, out.head);
    local(this.bodyBones.chest, out.chest);
    local(this.bodyBones.hips, out.hips);
  }

  public reset(): void {
    this.mixer.stopAllAction();
    this.current = null;
    this.screamApplied = false;
    // The mixer doesn't write bones whose tracks don't change, which would keep the shake's sway
    for (const { bone, position, quaternion } of this.restPose) {
      bone.position.copy(position);
      bone.quaternion.copy(quaternion);
    }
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
