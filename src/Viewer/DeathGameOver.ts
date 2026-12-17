import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import {
  GAME_OVER_FRAGMENT,
  GAME_OVER_VERTEX,
} from "../Experience/GameOverShader";

// The game over look, as a full-screen pass over the 3D view: the picture
// bends through an evolving noise field, the colours split, three echoes of
// the image (red-tinted) jump to random offsets, grain and colour noise grow,
// then everything fades to black. Only a function of `progress` (0 to 1), so
// it follows the clip's clock and can be scrubbed.
export default class DeathGameOver {
  public readonly settings = {
    enabled: true,
    start: 0.63,
    duration: 2.5,
    warp: 0.2,
    split: 0.012,
    grain: 0.2,
    chroma: 0.35,
    echo: 1,
  };

  private readonly target: THREE.WebGLRenderTarget;
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;

  constructor() {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.material = new THREE.ShaderMaterial({
      vertexShader: GAME_OVER_VERTEX,
      fragmentShader: GAME_OVER_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tScene: { value: this.target.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uProgress: { value: 0 },
        uWarp: { value: this.settings.warp },
        uSplit: { value: this.settings.split },
        uGrain: { value: this.settings.grain },
        uChroma: { value: this.settings.chroma },
        uEcho: { value: this.settings.echo },
      },
    });
    this.quad = new FullScreenQuad(this.material);
  }

  public setSize(width: number, height: number): void {
    this.target.setSize(width, height);
    this.material.uniforms.uResolution.value.set(width, height);
  }

  public progress(time: number): number {
    const { start, duration } = this.settings;
    return Math.min(Math.max((time - start) / duration, 0), 1);
  }

  public render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    time: number
  ): void {
    const progress = this.settings.enabled ? this.progress(time) : 0;
    if (progress <= 0) renderer.render(scene, camera);
    else this.draw(renderer, scene, camera, progress);
  }

  // The first frame with the look compiles its shader and allocates its
  // target, which would be a visible hitch when the animation starts: do it
  // once up front (the next normal frame overwrites this one)
  public warmUp(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera
  ): void {
    this.draw(renderer, scene, camera, 0.01);
  }

  private draw(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    progress: number
  ): void {
    const u = this.material.uniforms;
    u.uProgress.value = progress;
    u.uWarp.value = this.settings.warp;
    u.uSplit.value = this.settings.split;
    u.uGrain.value = this.settings.grain;
    u.uChroma.value = this.settings.chroma;
    u.uEcho.value = this.settings.echo;
    renderer.setRenderTarget(this.target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }
}
