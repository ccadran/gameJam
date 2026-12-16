import * as THREE from "three";
import Experience from "../../Experience/Experience";
import Lights from "./Lights";

export default class Environment {
  lights: Lights;
  experience: Experience;
  scene: THREE.Scene;
  fog!: THREE.Fog;
  private unsubscribeDebugCamera: () => void;

  constructor() {
    this.lights = new Lights();
    this.experience = new Experience();
    this.scene = this.experience.scene;
    this.initFog();

    const camera = this.experience.camera;
    this.applyFog(camera.useDebugCamera);
    this.unsubscribeDebugCamera = camera.on("debugCameraChange", (active) =>
      this.applyFog(active)
    );
  }

  initFog() {
    // A brighter fog color lifts unlit surfaces as they recede into the distance.
    const color = 0x141217;
    const near = 5;
    const far = 20;
    this.fog = new THREE.Fog(color, near, far);
  }

  // The debug camera looks from far above, where the fog would hide everything
  private applyFog(debugCameraActive: boolean): void {
    this.scene.fog = debugCameraActive ? null : this.fog;
  }

  destroy() {
    this.unsubscribeDebugCamera();
    this.lights.destroy();
    this.scene.fog = null;
  }
}
