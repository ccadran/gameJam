import Experience from "../../Experience/Experience";
import * as THREE from "three";
import Environment from "./Environment";
import Senses from "../Senses/Senses";
import type Resources from "../../Utils/Resources";

export default class World {
  experience: Experience;
  scene: THREE.Scene;
  resources: Resources;
  environment: Environment;
  senses: Senses;

  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;
    this.resources = this.experience.resources;
    this.environment = new Environment();
    this.senses = new Senses();
  }

  public reset(): void {
    this.senses.reset();
  }

  public update(): void {
    this.senses.update();
  }

  public destroy(): void {
    this.environment.destroy();
    this.senses.destroy();
  }
}
