import * as THREE from "three";
import Experience from "../../Experience/Experience";
import Lights from "./Lights";

export default class Environment {
  lights: Lights;
  experience: Experience;
  scene: THREE.Scene;

  constructor() {
    this.lights = new Lights();
    this.experience = new Experience();
    this.scene = this.experience.scene;
  }

  destroy() {
    this.lights.destroy();
  }
}
