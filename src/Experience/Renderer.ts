import * as THREE from "three";
import Experience from "./Experience";
import type Camera from "./Camera";
import DollVision from "./DollVision";

export default class Renderer {
  private experience: Experience;
  private canvas: HTMLCanvasElement;
  private sizes: { width: number; height: number; pixelRatio: number };
  private scene: THREE.Scene;
  private camera: Camera;

  public instance!: THREE.WebGLRenderer;
  public dollVision!: DollVision;

  constructor() {
    this.experience = new Experience();
    this.canvas = this.experience.canvas;
    this.sizes = this.experience.sizes;
    this.scene = this.experience.scene;
    this.camera = this.experience.camera;

    this.setInstance();
    this.dollVision = new DollVision(this.instance);
  }

  private setInstance(): void {
    this.instance = new THREE.WebGLRenderer({
      canvas: this.canvas,
      // The game view is antialiased by DollVision's multisampled scene target; a multisampled
      // canvas would only add a resolve every frame for its single full-screen quad
      antialias: false,
    });

    this.instance.toneMapping = THREE.CineonToneMapping;
    this.instance.toneMappingExposure = 1.75;
    this.instance.shadowMap.enabled = true;
    this.instance.shadowMap.type = THREE.PCFSoftShadowMap;
    this.instance.setClearColor("#211d20");
    this.instance.setSize(this.sizes.width, this.sizes.height);
    this.instance.setPixelRatio(this.sizes.pixelRatio);
  }

  public resize(): void {
    this.instance.setSize(this.sizes.width, this.sizes.height);
    this.instance.setPixelRatio(this.sizes.pixelRatio);
    this.dollVision.resize();
  }

  public update(): void {
    const camera = this.camera.active;
    // The debug orbit camera sees the scene untouched
    if (this.dollVision.enabled && camera === this.camera.instance) {
      this.dollVision.render(camera);
    } else {
      this.instance.render(this.scene, camera);
    }
  }
}
