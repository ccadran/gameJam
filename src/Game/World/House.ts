import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import CeilingTuning from "./CeilingTuning";
import SurfaceTuning from "./SurfaceTuning";

const HIDDEN_PREFIXES = ["COL_", "FLOOR_", "TRIGGER_"];
const DEBUG_VIEW_HEIGHT_RATIO = 0.6;
const KEY_GLOW = 0.4;
export const FLOOR_LAYERS = { ground: 1, upper: 2, cellar: 3 } as const;
export type Floor = keyof typeof FLOOR_LAYERS;
type DebugFloor = Floor | "all";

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
    this.dimKeyGlow();
    this.hideHelpers();
    this.setFloorLayers();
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

  // The exit key's brass is exported with an emission (prepare_final_house.py) that reads as a
  // highlight: scaled down here rather than re-exporting the house
  private dimKeyGlow(): void {
    for (const key of this.findByPrefix("KEY_")) {
      key.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        const materials = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material];
        for (const material of materials) {
          if (material instanceof THREE.MeshStandardMaterial)
            material.emissiveIntensity = KEY_GLOW;
        }
      });
    }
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

  // A multi-material mesh is a group: its child meshes inherit the group's floor
  private setFloorLayers(): void {
    const assign = (object: THREE.Object3D, inherited: Floor | null) => {
      const own: unknown = object.userData.debugFloor;
      const floor =
        own === "ground" || own === "upper" || own === "cellar"
          ? own
          : inherited;
      if (floor) object.layers.set(FLOOR_LAYERS[floor]);
      for (const child of object.children) assign(child, floor);
    };
    assign(this.instance, null);
    const layers = this.experience.camera.instance.layers;
    for (const layer of Object.values(FLOOR_LAYERS)) layers.enable(layer);
  }

  private setDebugFloors(): void {
    const { debug } = this.experience;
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
