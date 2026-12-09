import * as THREE from "three";
import Experience from "../../Experience/Experience";

const HIDDEN_PREFIXES = ["COL_", "FLOOR_", "TRIGGER_"];

export default class House {
  experience: Experience;
  scene: THREE.Scene;
  instance!: THREE.Group;

  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;

    this.setModel();
    this.hideHelpers();
  }

  private setModel(): void {
    this.instance = this.experience.resources.getGLTF("testWorld").scene;
    this.scene.add(this.instance);
  }

  private hideHelpers(): void {
    this.instance.traverse((child) => {
      if (HIDDEN_PREFIXES.some((prefix) => child.name.startsWith(prefix))) {
        child.visible = false;
      }
    });
  }

  public getMarker(name: string): THREE.Object3D {
    const marker = this.instance.getObjectByName(name);
    if (!marker) throw new Error(`Marker "${name}" not found in the house`);

    return marker;
  }

  public destroy(): void {
    this.scene.remove(this.instance);
  }
}
