import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import Experience from "./Experience";
import type Debug from "../Utils/Debug";
import EventEmitter from "../Utils/EventEmitter";

export default class Camera extends EventEmitter<{
  debugCameraChange: boolean;
}> {
  private experience: Experience;
  private sizes: { width: number; height: number };
  private scene: THREE.Scene;
  private canvas: HTMLCanvasElement;
  private debug: Debug;

  public instance!: THREE.PerspectiveCamera;
  public debugInstance: THREE.PerspectiveCamera | null = null;
  public controls: OrbitControls | null = null;
  public useDebugCamera = false;

  constructor() {
    super();
    this.experience = new Experience();
    this.sizes = this.experience.sizes;
    this.scene = this.experience.scene;
    this.canvas = this.experience.canvas;
    this.debug = this.experience.debug;

    this.setInstance();
    if (this.debug.ui || this.debug.acousticsUi) this.setDebugCamera();
  }

  public get active(): THREE.PerspectiveCamera {
    return this.useDebugCamera && this.debugInstance
      ? this.debugInstance
      : this.instance;
  }

  private setInstance(): void {
    this.instance = new THREE.PerspectiveCamera(
      75,
      this.sizes.width / this.sizes.height,
      0.1,
      100
    );
    this.instance.position.set(10, 10, 30);
    this.scene.add(this.instance);
  }

  private setDebugCamera(): void {
    this.debugInstance = this.instance.clone();
    this.controls = new OrbitControls(this.debugInstance, this.canvas);
    this.controls.enableDamping = true;
    this.useDebugCamera = this.debug.active;
    this.controls.enabled = this.useDebugCamera;

    (this.debug.acousticsUi ?? this.debug.ui)
      ?.addBinding(this, "useDebugCamera", {
        label: "debug camera",
        index: 0,
      })
      .on("change", ({ value }) => {
        if (this.controls) this.controls.enabled = value;
        this.trigger("debugCameraChange", value);
      });
  }

  public setDebugView(position: THREE.Vector3, target: THREE.Vector3): void {
    if (!this.debugInstance || !this.controls) return;

    this.debugInstance.position.copy(position);
    this.controls.target.copy(target);
    this.controls.update();
  }

  public resize(): void {
    for (const camera of [this.instance, this.debugInstance]) {
      if (!camera) continue;
      camera.aspect = this.sizes.width / this.sizes.height;
      camera.updateProjectionMatrix();
    }
  }

  public update(): void {
    if (this.useDebugCamera) this.controls?.update();
  }

  public destroy(): void {
    this.controls?.dispose();
  }
}
