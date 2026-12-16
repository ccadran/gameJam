import * as THREE from "three";
import Experience from "../../Experience/Experience";

export default class Lights {
  experience: Experience;
  scene: THREE.Scene;
  ambientLight!: THREE.AmbientLight;
  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;
    this.initAmbientLight();
  }

  initAmbientLight() {
    this.ambientLight = new THREE.AmbientLight("white", 0.1);
    this.scene.add(this.ambientLight);
  }

  destroy() {
    this.scene.remove(this.ambientLight);
    this.ambientLight.dispose();
  }
}
