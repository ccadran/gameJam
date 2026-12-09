import * as THREE from "three";
import Experience from "../../Experience/Experience";

const HIDDEN_PREFIXES = ["COL_", "FLOOR_", "TRIGGER_"];
const DEBUG_VIEW_HEIGHT_RATIO = 0.6;

export default class House {
  experience: Experience;
  scene: THREE.Scene;
  instance!: THREE.Group;
  ceilings: THREE.Object3D[];
  private unsubscribeDebugCamera: () => void;

  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;

    this.setModel();
    this.hideHelpers();
    this.ceilings = this.findByPrefix("CEILING_");

    const camera = this.experience.camera;
    this.showCeilings(!camera.useDebugCamera);
    this.unsubscribeDebugCamera = camera.on("debugCameraChange", (active) =>
      this.showCeilings(!active)
    );
    if (this.experience.debug.active) this.frameDebugCamera();
  }

  private setModel(): void {
    this.instance = this.experience.resources.getGLTF("testWorld").scene;
    this.scene.add(this.instance);
  }

  private hideHelpers(): void {
    for (const prefix of HIDDEN_PREFIXES) {
      for (const helper of this.findByPrefix(prefix)) helper.visible = false;
    }
  }

  private findByPrefix(prefix: string): THREE.Object3D[] {
    const found: THREE.Object3D[] = [];
    this.instance.traverse((child) => {
      if (child.name.startsWith(prefix)) found.push(child);
    });

    return found;
  }

  private showCeilings(visible: boolean): void {
    for (const ceiling of this.ceilings) ceiling.visible = visible;
  }

  private frameDebugCamera(): void {
    const box = new THREE.Box3().setFromObject(this.instance);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const height = Math.max(size.x, size.z) * DEBUG_VIEW_HEIGHT_RATIO;

    // Slight offset: looking exactly straight down makes OrbitControls' azimuth undefined
    this.experience.camera.setDebugView(
      new THREE.Vector3(center.x, box.max.y + height, center.z + 1),
      center
    );
  }

  public getMarker(name: string): THREE.Object3D {
    const marker = this.instance.getObjectByName(name);
    if (!marker) throw new Error(`Marker "${name}" not found in the house`);

    return marker;
  }

  public destroy(): void {
    this.unsubscribeDebugCamera();
    this.scene.remove(this.instance);
  }
}
