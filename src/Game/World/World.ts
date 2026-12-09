import Experience from "../../Experience/Experience";
import * as THREE from "three";
import Environment from "./Environment";
import type Resources from "../../Utils/Resources";

export default class World {
  experience: Experience;
  scene: THREE.Scene;
  resources: Resources;
  environment: Environment;

  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;
    this.resources = this.experience.resources;
    this.environment = new Environment();
  }

  public reset(): void {}

  public update(): void {}

  public destroy(): void {
    this.environment.destroy();
  }
}
