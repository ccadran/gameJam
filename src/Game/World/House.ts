import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import CeilingTuning from "./CeilingTuning";
import SurfaceTuning from "./SurfaceTuning";

const HIDDEN_PREFIXES = ["COL_", "FLOOR_", "TRIGGER_"];
const DEBUG_VIEW_HEIGHT_RATIO = 0.6;
const FLOOR_LAYERS = { ground: 1, upper: 2, cellar: 3 } as const;
type DebugFloor = keyof typeof FLOOR_LAYERS | "all";

export default class House {
  experience: Experience;
  scene: THREE.Scene;
  instance!: THREE.Group;
  ceilings: THREE.Object3D[];
  surfaceTuning: SurfaceTuning;
  ceilingTuning: CeilingTuning;
  private unsubscribeDebugCamera: () => void;
  private debugFolder?: FolderApi;
  private debugView: { floor: DebugFloor; showCeilings: boolean } = {
    floor: "ground",
    showCeilings: false,
  };

  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;

    this.setModel();
    this.hideHelpers();
    this.surfaceTuning = new SurfaceTuning(this.instance);
    this.ceilings = this.findByPrefix("CEILING_");
    this.ceilingTuning = new CeilingTuning(this);

    const camera = this.experience.camera;
    if (camera.debugInstance) {
      this.setDebugFloors();
      this.frameDebugCamera();
    }
    this.unsubscribeDebugCamera = camera.on("debugCameraChange", () =>
      this.applyDebugView()
    );
    this.applyDebugView();
  }

  private setModel(): void {
    this.instance = this.experience.resources.getGLTF("house").scene;
    this.setAnisotropy();
    this.scene.add(this.instance);
  }

  // Without it, walls and floors seen at a grazing angle (most of a first-person view) blur
  private setAnisotropy(): void {
    const anisotropy =
      this.experience.renderer.instance.capabilities.getMaxAnisotropy();
    this.instance.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;

      const materials = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      for (const material of materials) {
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) value.anisotropy = anisotropy;
        }
      }
    });
  }

  private hideHelpers(): void {
    for (const prefix of HIDDEN_PREFIXES) {
      for (const helper of this.findByPrefix(prefix)) helper.visible = false;
    }
  }

  public findByPrefix(prefix: string): THREE.Object3D[] {
    const found: THREE.Object3D[] = [];
    this.instance.traverse((child) => {
      if (child.name.startsWith(prefix)) found.push(child);
    });

    return found;
  }

  private setDebugFloors(): void {
    const { camera, debug } = this.experience;
    this.instance.traverse((object) => {
      const floor: unknown = object.userData.debugFloor;
      if (floor === "ground" || floor === "upper" || floor === "cellar") {
        object.layers.set(FLOOR_LAYERS[floor]);
      }
    });
    camera.instance.layers.enable(FLOOR_LAYERS.ground);
    camera.instance.layers.enable(FLOOR_LAYERS.upper);
    camera.instance.layers.enable(FLOOR_LAYERS.cellar);

    this.debugFolder = (debug.acousticsUi ?? debug.ui)?.addFolder({
      title: "House view",
    });
    this.debugFolder
      ?.addBinding(this.debugView, "floor", {
        label: "floor",
        options: {
          "Ground floor": "ground",
          Upstairs: "upper",
          Cellar: "cellar",
          All: "all",
        },
      })
      .on("change", () => this.applyDebugView());
    this.debugFolder
      ?.addBinding(this.debugView, "showCeilings", { label: "show ceilings" })
      .on("change", () => this.applyDebugView());
  }

  private applyDebugView(): void {
    const camera = this.experience.camera;
    for (const ceiling of this.ceilings) {
      ceiling.visible = !camera.useDebugCamera || this.debugView.showCeilings;
    }
    if (this.debugFolder) this.debugFolder.disabled = !camera.useDebugCamera;

    const layers = camera.debugInstance?.layers;
    if (!layers) return;
    layers.set(0);
    if (this.debugView.floor === "all") {
      for (const layer of Object.values(FLOOR_LAYERS)) layers.enable(layer);
    } else {
      layers.enable(FLOOR_LAYERS[this.debugView.floor]);
    }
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
    this.debugFolder?.dispose();
    this.surfaceTuning.destroy();
    this.ceilingTuning.destroy();
    this.scene.remove(this.instance);
  }
}
