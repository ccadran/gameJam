import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { FolderApi } from "tweakpane";
import { GAME_OVER_FRAGMENT, GAME_OVER_VERTEX } from "./GameOverShader";

// The game over look as one pass of DollVision: it only runs while `progress` is above 0, so it
// costs nothing during the game. The caller drives `progress` (0 to 1) from the death sequence.
export default class GameOverPass {
  public progress = 0;
  public readonly settings = {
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
      depthBuffer: false,
    });
    this.material = new THREE.ShaderMaterial({
      vertexShader: GAME_OVER_VERTEX,
      fragmentShader: GAME_OVER_FRAGMENT,
      defines: { LINEAR_OUTPUT: "" },
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tScene: { value: null },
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

  public render(
    renderer: THREE.WebGLRenderer,
    read: THREE.WebGLRenderTarget
  ): THREE.WebGLRenderTarget {
    const u = this.material.uniforms;
    u.tScene.value = read.texture;
    u.uProgress.value = this.progress;
    u.uWarp.value = this.settings.warp;
    u.uSplit.value = this.settings.split;
    u.uGrain.value = this.settings.grain;
    u.uChroma.value = this.settings.chroma;
    u.uEcho.value = this.settings.echo;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    return this.target;
  }

  public setDebug(folder: FolderApi): void {
    const look = folder.addFolder({ title: "Game over" });
    const s = this.settings;
    look.addBinding(s, "warp", {
      min: 0,
      max: 0.6,
      step: 0.01,
      label: "distortion",
    });
    look.addBinding(s, "split", {
      min: 0,
      max: 0.05,
      step: 0.001,
      label: "colour split",
    });
    look.addBinding(s, "grain", { min: 0, max: 1, step: 0.01 });
    look.addBinding(s, "chroma", {
      min: 0,
      max: 0.6,
      step: 0.01,
      label: "colour noise",
    });
    look.addBinding(s, "echo", { min: 0, max: 2, step: 0.05, label: "echoes" });
    look.addBinding(this, "progress", {
      min: 0,
      max: 1,
      step: 0.001,
      label: "preview",
    });
  }

  public destroy(): void {
    this.quad.dispose();
    this.material.dispose();
    this.target.dispose();
  }
}
