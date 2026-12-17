import * as THREE from "three";

const UP = new THREE.Vector3(0, 1, 0);

// Procedural shake laid over her frozen pose: the upper arms and the chest
// sway about her three axes at slightly different rates, so the doll held
// between her hands is moved in every direction without a regular beat. She
// stays in place.
export default class DeathShake {
  public readonly settings = {
    frequency: 1.8,
    armPitch: 3,
    armSide: 3,
    armRoll: 1.5,
    spinePitch: 0.8,
    spineTwist: 1.2,
    rampIn: 0.6,
  };

  private readonly worldQuaternion = new THREE.Quaternion();
  private readonly parentQuaternion = new THREE.Quaternion();
  private readonly delta = new THREE.Quaternion();
  private readonly forward = new THREE.Vector3();
  private readonly upperArms: THREE.Object3D[];
  private readonly spine: THREE.Object3D;

  constructor(upperArms: THREE.Object3D[], spine: THREE.Object3D) {
    this.upperArms = upperArms;
    this.spine = spine;
  }

  // `seconds` since the freeze, `rightAxis` her right-hand axis in world space
  public apply(seconds: number, rightAxis: THREE.Vector3): void {
    const s = this.settings;
    const ramp = THREE.MathUtils.smoothstep(
      seconds,
      0,
      Math.max(s.rampIn, 1e-3)
    );
    const phase = seconds * s.frequency * Math.PI * 2;
    const pitch = ramp * Math.sin(phase);
    const side = ramp * Math.sin(phase * 1.37 + 1.2);
    const roll = ramp * Math.sin(phase * 0.81 + 2.4);
    const radians = THREE.MathUtils.degToRad;
    this.forward.crossVectors(rightAxis, UP);

    this.rotate(this.spine, rightAxis, -radians(s.spinePitch) * pitch);
    this.rotate(this.spine, UP, radians(s.spineTwist) * side);
    for (const arm of this.upperArms) {
      this.rotate(arm, rightAxis, radians(s.armPitch) * pitch);
      this.rotate(arm, UP, radians(s.armSide) * side);
      this.rotate(arm, this.forward, radians(s.armRoll) * roll);
    }
  }

  private rotate(
    bone: THREE.Object3D,
    axis: THREE.Vector3,
    angle: number
  ): void {
    if (!bone.parent) return;
    bone.updateWorldMatrix(true, false);
    bone.getWorldQuaternion(this.worldQuaternion);
    this.delta.setFromAxisAngle(axis, angle);
    this.worldQuaternion.premultiply(this.delta);
    bone.parent.getWorldQuaternion(this.parentQuaternion).invert();
    bone.quaternion.copy(this.parentQuaternion.multiply(this.worldQuaternion));
  }
}
