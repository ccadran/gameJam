import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type House from "./House";

const TV_NAME = "tele_decor";
// Screen opening in tele_decor's local space: in front of the bulging glass, behind the bezel
const SCREEN_WIDTH = 0.48;
const SCREEN_HEIGHT = 0.355;
const SCREEN_POSITION = new THREE.Vector3(0, 0.553, 0.2);

const vertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uBrightness;
  varying vec2 vUv;

  float hash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  // The CRT glass has rounded corners: the plane is cut to its outline
  float roundedRect(vec2 p, vec2 halfSize, float radius) {
    vec2 q = abs(p) - halfSize + radius;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  }

  void main() {
    vec2 p = (vUv - 0.5) * vec2(${SCREEN_WIDTH.toFixed(3)}, ${SCREEN_HEIGHT.toFixed(3)});
    float edge = roundedRect(p, vec2(${(SCREEN_WIDTH / 2).toFixed(3)}, ${(SCREEN_HEIGHT / 2).toFixed(3)}), 0.06);
    if (edge > 0.0) discard;

    float frame = floor(uTime * 25.0);
    vec2 cell = floor(vUv * vec2(160.0, 120.0));
    float snow = hash(vec3(cell, frame));
    snow = snow * snow;

    float scanline = 0.75 + 0.25 * sin(vUv.y * 120.0 * 3.14159);
    float roll = 1.0 + 0.25 * smoothstep(0.08, 0.0, abs(fract(vUv.y - uTime * 0.15) - 0.5));
    float vignette = smoothstep(0.0, -0.05, edge);

    float level = snow * scanline * roll * vignette * uBrightness;
    gl_FragColor = vec4(vec3(level) * vec3(0.85, 0.92, 1.0), 1.0);
  }
`;

export default class TvScreen {
  private experience: Experience;
  private mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null =
    null;
  private debugFolder: FolderApi | null = null;

  constructor(house: House) {
    this.experience = new Experience();

    const tv = house.instance.getObjectByName(TV_NAME);
    if (!tv) {
      console.warn(`TvScreen: "${TV_NAME}" not found in the house`);
      return;
    }
    this.setMesh(tv);
  }

  private setMesh(tv: THREE.Object3D): void {
    const time = this.experience.time;
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uBrightness: { value: 1.2 },
      },
    });
    const uTime = material.uniforms.uTime;

    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(SCREEN_WIDTH, SCREEN_HEIGHT),
      material
    );
    this.mesh.name = "tvScreen";
    this.mesh.position.copy(SCREEN_POSITION);
    // Updated only when drawn, so it also runs behind the title screen
    this.mesh.onBeforeRender = () => {
      uTime.value = time.elapsed;
    };
    tv.add(this.mesh);

    this.debugFolder =
      this.experience.debug.ui?.addFolder({ title: "TV", expanded: false }) ??
      null;
    this.debugFolder?.addBinding(material.uniforms.uBrightness, "value", {
      label: "brightness",
      min: 0,
      max: 4,
    });
  }

  public destroy(): void {
    this.debugFolder?.dispose();
    if (!this.mesh) return;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
