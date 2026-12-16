import type * as THREE from "three";

export default interface Usable {
  readonly id: string;
  readonly aimPoint: THREE.Vector3;
}
