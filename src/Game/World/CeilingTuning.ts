import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type House from "./House";

const DEFAULT_TINT = { r: 63, g: 63, b: 63 };
const DEFAULT_TEXTURE_STRENGTH = 0.7;

export default class CeilingTuning {
  private readonly materials = new Set<THREE.MeshStandardMaterial>();
  private readonly textureStrength = { value: DEFAULT_TEXTURE_STRENGTH };
  private readonly settings = {
    tint: { ...DEFAULT_TINT },
    roughness: 0,
    textureStrength: DEFAULT_TEXTURE_STRENGTH,
  };
  private debugFolder?: FolderApi;

  constructor(house: House) {
    for (const ceiling of house.findByPrefix("CEILING_house")) {
      ceiling.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const materials = Array.isArray(object.material)
          ? object.material
          : [object.material];
        for (const material of materials) {
          if (material instanceof THREE.MeshStandardMaterial)
            this.materials.add(material);
        }
      });
    }

    const first = this.materials.values().next().value;
    if (first) this.settings.roughness = Number(first.roughness.toFixed(2));

    for (const material of this.materials) {
      material.onBeforeCompile = (shader) => {
        shader.uniforms.ceilingTextureStrength = this.textureStrength;
        const map = THREE.ShaderChunk.map_fragment.replace(
          "diffuseColor *= sampledDiffuseColor;",
          "diffuseColor *= mix(vec4(1.0), sampledDiffuseColor, ceilingTextureStrength);"
        );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <map_pars_fragment>",
            "#include <map_pars_fragment>\nuniform float ceilingTextureStrength;"
          )
          .replace("#include <map_fragment>", map);
      };
      material.needsUpdate = true;
    }

    this.apply();
    this.setDebug();
  }

  private apply(): void {
    const { tint, roughness, textureStrength } = this.settings;
    this.textureStrength.value = textureStrength;
    for (const material of this.materials) {
      material.color.setRGB(
        tint.r / 255,
        tint.g / 255,
        tint.b / 255,
        THREE.SRGBColorSpace
      );
      material.roughness = roughness;
    }
  }

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui || this.materials.size === 0) return;

    this.debugFolder = ui.addFolder({ title: "Ceiling", expanded: false });
    const apply = () => this.apply();
    this.debugFolder
      .addBinding(this.settings, "tint", { color: { type: "int" } })
      .on("change", apply);
    this.debugFolder
      .addBinding(this.settings, "roughness", { min: 0, max: 1, step: 0.01 })
      .on("change", apply);
    this.debugFolder
      .addBinding(this.settings, "textureStrength", {
        label: "texture",
        min: 0,
        max: 1,
        step: 0.01,
      })
      .on("change", apply);
  }

  public destroy(): void {
    this.debugFolder?.dispose();
  }
}
