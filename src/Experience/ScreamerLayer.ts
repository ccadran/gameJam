import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

// The layer is drawn below full resolution: it is blurred by the echoes anyway
const LAYER_RESOLUTION = 0.75;

const vertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Draws the nanny's close-up, then mixes it with a decaying, drifting and slightly blurred copy
// of the previous result: the ghost echoes. Output is premultiplied
const layerFragmentShader = /* glsl */ `
  uniform sampler2D tAtlas;
  uniform sampler2D tHistory;
  uniform vec2 uResolution;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uScale;
  uniform float uYPercent;
  uniform float uFrame;
  uniform float uDistort;
  uniform float uSplit;
  uniform float uTint;
  uniform float uDecay;
  uniform vec2 uDrift;
  uniform float uSoftness;
  uniform float uColdShift;

  varying vec2 vUv;

  const float COLUMNS = 4.0;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  vec2 warp(vec2 p, float t) {
    return vec2(
      valueNoise(p * 3.0 + vec2(0.0, t)),
      valueNoise(p * 3.0 + vec2(7.3, -t * 0.8))
    ) * 2.0 - 1.0;
  }

  vec4 sprite(vec2 screenPx, vec2 shift) {
    float size = min(0.94 * uResolution.y, 0.85 * uResolution.x);
    // yPercent moves the frame by a share of its own height, before the scale
    vec2 centre = uResolution * 0.5 + vec2(0.0, -uYPercent * 0.01 * size);
    vec2 local = (screenPx - centre + shift) / (size * uScale) + 0.5;
    if (local.x < 0.0 || local.x > 1.0 || local.y < 0.0 || local.y > 1.0) {
      return vec4(0.0);
    }
    float frame = floor(uFrame + 0.5);
    float column = mod(frame, COLUMNS);
    float row = floor(frame / COLUMNS);
    vec2 uv = vec2(
      (column + local.x) / COLUMNS,
      1.0 - (row + 1.0 - local.y) / COLUMNS
    );
    return texture2D(tAtlas, uv);
  }

  void main() {
    vec2 screenPx = vUv * uResolution;
    vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
    vec2 w = warp(vUv * aspect, uTime * 0.6);
    vec2 bend = w * uDistort * uResolution.y;

    vec2 splitDir = vec2(uSplit * uResolution.y, 0.0);
    vec4 sr = sprite(screenPx, bend + splitDir);
    vec4 sg = sprite(screenPx, bend);
    vec4 sb = sprite(screenPx, bend - splitDir);
    float alpha = max(max(sr.a, sg.a), sb.a);
    vec3 colour = vec3(sr.r, sg.g, sb.b);
    colour = mix(colour, colour * vec3(0.55, 0.85, 1.25), uTint);
    vec4 current = vec4(colour * alpha, alpha) * uOpacity;

    vec2 texel = 1.0 / uResolution;
    vec2 historyUv = vUv + uDrift * texel + w * 0.0015;
    vec4 history = texture2D(tHistory, historyUv) * 0.4
      + texture2D(tHistory, historyUv + vec2(texel.x, 0.0) * uSoftness) * 0.15
      + texture2D(tHistory, historyUv - vec2(texel.x, 0.0) * uSoftness) * 0.15
      + texture2D(tHistory, historyUv + vec2(0.0, texel.y) * uSoftness) * 0.15
      + texture2D(tHistory, historyUv - vec2(0.0, texel.y) * uSoftness) * 0.15;
    history.rgb *= mix(vec3(1.0), vec3(0.9, 0.98, 1.06), uColdShift);
    history *= uDecay;

    gl_FragColor = current + history * (1.0 - current.a);
  }
`;

const compositeFragmentShader = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tLayer;
  uniform float uDarkness;
  uniform float uBrightness;

  varying vec2 vUv;

  void main() {
    vec4 scene = texture2D(tScene, vUv);
    vec4 layer = texture2D(tLayer, vUv);
    vec3 dark = scene.rgb * (1.0 - uDarkness);
    gl_FragColor = vec4(dark * (1.0 - layer.a) + layer.rgb * uBrightness, 1.0);
  }
`;

// The screamer drawn in WebGL, as an alternative to the DOM sprites: SensesOverlay tweens the plain
// objects below instead of the DOM elements, and DollVision runs it before the final pass, so the
// film grain and bleach bypass apply to the nanny too. Both passes only run while it is visible
export default class ScreamerLayer {
  public enabled = true;
  public readonly flash = { opacity: 0, scale: 1.28, yPercent: -14 };
  public readonly backdrop = { opacity: 0 };
  public readonly pose = { frame: 0 };
  public readonly look = {
    distort: 0.012,
    split: 0.004,
    tint: 0.7,
    decay: 0.9,
    driftX: 3,
    driftY: -2,
    softness: 1.5,
    coldShift: 1,
    brightness: 0.3,
  };

  private renderer: THREE.WebGLRenderer;
  private targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private composeTarget: THREE.WebGLRenderTarget;
  private history = 0;
  private layerMaterial: THREE.ShaderMaterial;
  private layerQuad: FullScreenQuad;
  private compositeMaterial: THREE.ShaderMaterial;
  private compositeQuad: FullScreenQuad;
  private atlas: THREE.Texture | null = null;
  private tail = 0;
  private wasActive = false;
  private time = 0;
  private width = 1;
  private height = 1;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    const target = { type: THREE.HalfFloatType, depthBuffer: false };
    this.targets = [
      new THREE.WebGLRenderTarget(1, 1, target),
      new THREE.WebGLRenderTarget(1, 1, target),
    ];
    this.composeTarget = new THREE.WebGLRenderTarget(1, 1, target);

    const material = {
      vertexShader,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    };
    this.layerMaterial = new THREE.ShaderMaterial({
      ...material,
      fragmentShader: layerFragmentShader,
      uniforms: {
        tAtlas: { value: null },
        tHistory: { value: null },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uScale: { value: 1 },
        uYPercent: { value: 0 },
        uFrame: { value: 0 },
        uDistort: { value: 0 },
        uSplit: { value: 0 },
        uTint: { value: 0 },
        uDecay: { value: 0 },
        uDrift: { value: new THREE.Vector2() },
        uSoftness: { value: 1 },
        uColdShift: { value: 0 },
      },
    });
    this.layerQuad = new FullScreenQuad(this.layerMaterial);
    this.compositeMaterial = new THREE.ShaderMaterial({
      ...material,
      fragmentShader: compositeFragmentShader,
      uniforms: {
        tScene: { value: null },
        tLayer: { value: null },
        uDarkness: { value: 0 },
        uBrightness: { value: 1 },
      },
    });
    this.compositeQuad = new FullScreenQuad(this.compositeMaterial);
  }

  public setAtlas(texture: THREE.Texture): void {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    this.atlas = texture;
    this.layerMaterial.uniforms.tAtlas.value = texture;
  }

  public setDebug(folder: FolderApi): void {
    const look = this.look;
    const layer = folder.addFolder({ title: "Screamer (WebGL)" });
    layer.addBinding(this, "enabled");
    layer.addBinding(look, "distort", { min: 0, max: 0.06, step: 0.001 });
    layer.addBinding(look, "split", { min: 0, max: 0.02, step: 0.0005 });
    layer.addBinding(look, "tint", { min: 0, max: 1 });
    layer.addBinding(look, "decay", { min: 0.5, max: 0.98, step: 0.005 });
    layer.addBinding(look, "driftX", { min: -15, max: 15, step: 0.5 });
    layer.addBinding(look, "driftY", { min: -15, max: 15, step: 0.5 });
    layer.addBinding(look, "softness", { min: 0, max: 6, step: 0.1 });
    layer.addBinding(look, "coldShift", { min: 0, max: 1 });
    layer.addBinding(look, "brightness", { min: 0.1, max: 2 });
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.applyResolution();
  }

  private applyResolution(): void {
    const w = Math.max(1, Math.floor(this.width * LAYER_RESOLUTION));
    const h = Math.max(1, Math.floor(this.height * LAYER_RESOLUTION));
    for (const target of this.targets) target.setSize(w, h);
    this.composeTarget.setSize(this.width, this.height);
    this.layerMaterial.uniforms.uResolution.value.set(w, h);
    this.clearHistory();
  }

  private clearHistory(): void {
    const renderer = this.renderer;
    const previous = renderer.getRenderTarget();
    const colour = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    for (const target of this.targets) {
      renderer.setRenderTarget(target);
      renderer.clear();
    }
    renderer.setClearColor(colour, alpha);
    renderer.setRenderTarget(previous);
  }

  public get ready(): boolean {
    return this.enabled && this.atlas !== null;
  }

  public get active(): boolean {
    return (
      this.enabled && this.atlas !== null && (this.isVisible() || this.tail > 0)
    );
  }

  private isVisible(): boolean {
    return this.flash.opacity > 0.001;
  }

  public reset(): void {
    this.tail = 0;
    this.wasActive = false;
    this.flash.opacity = 0;
    this.backdrop.opacity = 0;
  }

  public render(
    scene: THREE.WebGLRenderTarget,
    delta: number
  ): THREE.WebGLRenderTarget {
    const look = this.look;
    if (this.isVisible()) this.tail = 0.9;
    else this.tail = Math.max(0, this.tail - delta);
    if (!this.wasActive) this.clearHistory();
    this.wasActive = true;
    this.time += delta;

    const read = this.targets[this.history];
    const write = this.targets[1 - this.history];
    const u = this.layerMaterial.uniforms;
    u.tHistory.value = read.texture;
    u.uTime.value = this.time;
    u.uOpacity.value = this.flash.opacity;
    u.uScale.value = this.flash.scale;
    u.uYPercent.value = this.flash.yPercent;
    u.uFrame.value = this.pose.frame;
    u.uDistort.value = look.distort;
    u.uSplit.value = look.split;
    u.uTint.value = look.tint;
    // Tuned for 60 fps, rescaled to the frame's length
    u.uDecay.value = Math.pow(look.decay, delta * 60);
    u.uDrift.value.set(look.driftX, look.driftY);
    u.uSoftness.value = look.softness;
    u.uColdShift.value = look.coldShift;
    this.renderer.setRenderTarget(write);
    this.layerQuad.render(this.renderer);
    this.history = 1 - this.history;

    const c = this.compositeMaterial.uniforms;
    c.tScene.value = scene.texture;
    c.tLayer.value = write.texture;
    c.uDarkness.value = this.backdrop.opacity;
    c.uBrightness.value = look.brightness;
    this.renderer.setRenderTarget(this.composeTarget);
    this.compositeQuad.render(this.renderer);

    if (!this.active) this.wasActive = false;
    return this.composeTarget;
  }

  public destroy(): void {
    for (const target of this.targets) target.dispose();
    this.composeTarget.dispose();
    this.layerQuad.dispose();
    this.layerMaterial.dispose();
    this.compositeQuad.dispose();
    this.compositeMaterial.dispose();
  }
}
