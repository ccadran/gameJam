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
  // Off while the game warms up behind the loading screen: a frame drawn meanwhile would
  // compile every shader at once, synchronously
  public enabled = true;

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

  // Everything the first frames would otherwise do on the fly, done once behind the loading
  // screen: upload every texture, compile every material (in parallel where the driver allows),
  // then draw one whole frame, post-process included, with every object shown and none culled:
  // the hidden ones (keys, helpers) and the ones out of a light's reach (the nanny) compile
  // their shadow shaders too
  public async warmUp(): Promise<void> {
    const renderer = this.instance;
    const hidden: THREE.Object3D[] = [];
    const culled: THREE.Object3D[] = [];
    this.scene.traverse((object) => {
      if (!object.visible) {
        hidden.push(object);
        object.visible = true;
      }
      if (object.frustumCulled) {
        culled.push(object);
        object.frustumCulled = false;
      }
      if (!(object instanceof THREE.Mesh)) return;
      const materials: THREE.Material[] = Array.isArray(object.material)
        ? object.material
        : [object.material];
      for (const material of materials) {
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) renderer.initTexture(value);
        }
      }
    });
    try {
      await renderer.compileAsync(this.scene, this.camera.instance);
      this.dollVision.warmUp(this.camera.instance);
    } finally {
      for (const object of hidden) object.visible = false;
      for (const object of culled) object.frustumCulled = true;
    }
  }

  public update(): void {
    if (!this.enabled) return;
    const camera = this.camera.active;
    // The debug orbit camera sees the scene untouched
    if (this.dollVision.enabled && camera === this.camera.instance) {
      this.dollVision.render(camera);
    } else {
      this.instance.render(this.scene, camera);
    }
  }
}
