import * as THREE from "three";
import type House from "../World/House";

// Player positions are at the feet, which sit exactly on the trigger's bottom face
const PROBE_HEIGHT = 0.5;

export default class ExitZone {
  private box = new THREE.Box3();
  private probe = new THREE.Vector3();

  constructor(house: House) {
    const trigger = house.getMarker("TRIGGER_exit");
    trigger.updateWorldMatrix(true, false);
    this.box.setFromObject(trigger);
  }

  public contains(feet: THREE.Vector3): boolean {
    this.probe.copy(feet);
    this.probe.y += PROBE_HEIGHT;

    return this.box.containsPoint(this.probe);
  }
}
