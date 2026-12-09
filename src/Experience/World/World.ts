import Experience from "../Experience";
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

    // Attente du chargement des ressources
    this.resources.on("ready", () => {});
  }

  public update(): void {}
}
