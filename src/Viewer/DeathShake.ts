import * as THREE from "three";

// Procedural shake laid over her frozen pose: the upper arms and the chest
// pitch back and forth about her right axis, so the doll held between her
// hands is thrown up and down while she stays in place.
export default class DeathShake {
  public readonly settings = {
    frequency: 3.5,
    armAmplitude: 28,
    spineAmplitude: 7,
    rampIn: 0.2,
  };

  private readonly worldQuaternion = new THREE.Quaternion();
  private readonly parentQuaternion = new THREE.Quaternion();
  private readonly delta = new THREE.Quaternion();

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
    const swing = ramp * Math.sin(seconds * s.frequency * Math.PI * 2);
    this.rotate(
      this.spine,
      rightAxis,
      -THREE.MathUtils.degToRad(s.spineAmplitude) * swing
    );
    for (const arm of this.upperArms)
      this.rotate(
        arm,
        rightAxis,
        THREE.MathUtils.degToRad(s.armAmplitude) * swing
      );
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
