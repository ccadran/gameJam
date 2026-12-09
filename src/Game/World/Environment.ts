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
    this.initFog();
  }

  initFog() {
    const color = "grey";
    const near = 5;
    const far = 20;
    this.scene.fog = new THREE.Fog(color, near, far);
  }

  destroy() {
    this.lights.destroy();
    this.scene.fog = null;
  }
}
