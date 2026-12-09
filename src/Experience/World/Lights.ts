import * as THREE from "three";
import Experience from "../Experience";

export default class Lights {
  experience: Experience;
  scene: THREE.Scene;
  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;
    this.initAmbientLight();
  }

  initAmbientLight() {
    const ambientLight = new THREE.AmbientLight("white", 1);
    this.scene.add(ambientLight);
  }
}
