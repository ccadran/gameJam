import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";

type Resolution = 0 | 1024 | 512 | 256 | 128;

interface SurfaceSettings {
  tint: { r: number; g: number; b: number };
  brightness: number;
  roughness: number;
  normalStrength: number;
  resolution: Resolution;
  repeat: number;
}

interface Surface {
  title: string;
  materials: THREE.MeshStandardMaterial[];
  originalMaps: Map<THREE.MeshStandardMaterial, THREE.Texture>;
  settings: SurfaceSettings;
}

const SURFACES: Record<string, string[]> = {
  Door: ["Porte bois peint", "Chambranle bois"],
  Wallpaper: ["wallpaper"],
};

const RESOLUTIONS = {
  original: 0,
  1024: 1024,
  512: 512,
  256: 256,
  128: 128,
};

// Debug-only tuning of the house surfaces, to find values worth baking into the textures
export default class SurfaceTuning {
  experience: Experience;
  surfaces: Surface[] = [];
  private debugFolder?: FolderApi;

  constructor(root: THREE.Object3D) {
    this.experience = new Experience();
    if (!this.experience.debug.ui) return;

    const byName = new Map<string, THREE.MeshStandardMaterial>();
    root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      for (const material of materials) {
        if (material instanceof THREE.MeshStandardMaterial)
          byName.set(material.name, material);
      }
    });

    for (const [title, names] of Object.entries(SURFACES)) {
      const materials = names
        .map((name) => byName.get(name))
        .filter((m): m is THREE.MeshStandardMaterial => m !== undefined);
      if (materials.length === 0) continue;

      const first = materials[0];
      this.surfaces.push({
        title,
        materials,
        originalMaps: new Map(
          materials.filter((m) => m.map).map((m) => [m, m.map as THREE.Texture])
        ),
        settings: {
          tint: { r: first.color.r, g: first.color.g, b: first.color.b },
          brightness: 1,
          roughness: first.roughness,
          normalStrength: first.normalScale.x,
          resolution: 0,
          repeat: 1,
        },
      });
    }

    this.setDebug();
  }

  private apply(surface: Surface): void {
    const s = surface.settings;
    for (const material of surface.materials) {
      material.color
        .setRGB(s.tint.r, s.tint.g, s.tint.b)
        .multiplyScalar(s.brightness);
      material.roughness = s.roughness;
      material.normalScale.setScalar(s.normalStrength);
      if (material.map) material.map.repeat.setScalar(s.repeat);
      if (material.normalMap) material.normalMap.repeat.setScalar(s.repeat);
    }
  }

  private applyResolution(surface: Surface): void {
    for (const [material, original] of surface.originalMaps) {
      if (material.map !== original) material.map?.dispose();
      material.map =
        surface.settings.resolution === 0
          ? original
          : this.downscale(original, surface.settings.resolution);
      material.needsUpdate = true;
    }
    this.apply(surface);
  }

  private downscale(texture: THREE.Texture, size: number): THREE.Texture {
    const image = texture.image as { width: number; height: number };
    const scale = Math.min(1, size / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas
      .getContext("2d")
      ?.drawImage(
        texture.image as CanvasImageSource,
        0,
        0,
        canvas.width,
        canvas.height
      );

    const copy = new THREE.CanvasTexture(canvas);
    copy.colorSpace = texture.colorSpace;
    copy.flipY = texture.flipY;
    copy.wrapS = texture.wrapS;
    copy.wrapT = texture.wrapT;
    copy.anisotropy = texture.anisotropy;
    copy.channel = texture.channel;
    return copy;
  }

  private setDebug(): void {
    const ui = this.experience.debug.ui;
    if (!ui || this.surfaces.length === 0) return;

    this.debugFolder = ui.addFolder({ title: "Surfaces", expanded: false });
    for (const surface of this.surfaces) {
      const folder = this.debugFolder.addFolder({ title: surface.title });
      const s = surface.settings;
      const apply = () => this.apply(surface);
      folder
        .addBinding(s, "tint", { color: { type: "float" } })
        .on("change", apply);
      folder
        .addBinding(s, "brightness", { min: 0, max: 3, step: 0.01 })
        .on("change", apply);
      folder
        .addBinding(s, "roughness", { min: 0, max: 1, step: 0.01 })
        .on("change", apply);
      folder
        .addBinding(s, "normalStrength", { min: 0, max: 3, step: 0.01 })
        .on("change", apply);
      folder
        .addBinding(s, "resolution", { options: RESOLUTIONS })
        .on("change", () => this.applyResolution(surface));
      folder
        .addBinding(s, "repeat", { min: 0.25, max: 4, step: 0.05 })
        .on("change", apply);
    }
  }

  public destroy(): void {
    this.debugFolder?.dispose();
  }
}
