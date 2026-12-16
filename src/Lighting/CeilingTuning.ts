import * as THREE from "three";
import type House from "../Game/World/House";
import type { CeilingSettings } from "./lightProfile";

export default class CeilingTuning {
  private readonly materials = new Set<THREE.MeshStandardMaterial>();
  private readonly textureStrength = { value: 1 };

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
  }

  public getDefaults(): CeilingSettings {
    const material = this.materials.values().next().value;
    return {
      color: material ? `#${material.color.getHexString()}` : "#d5d0c6",
      roughness: material ? Number(material.roughness.toFixed(2)) : 0.94,
      textureStrength: 1,
    };
  }

  public apply(settings: CeilingSettings): void {
    this.textureStrength.value = settings.textureStrength;
    for (const material of this.materials) {
      material.color.set(settings.color);
      material.roughness = settings.roughness;
    }
  }
}
