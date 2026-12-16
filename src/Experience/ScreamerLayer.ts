import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

// The layer is drawn below full resolution: it is blurred by the echoes anyway
const LAYER_RESOLUTION = 0.75;
// Seconds the echoes keep running after the nanny is gone: long enough to fade to nothing
const TAIL = 0.9;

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
  uniform float uWaveAmplitude;
  uniform float uWaveFrequency;
  uniform float uWaveSpeed;
  uniform float uSplit;
  uniform float uBodyOpacity;
  uniform float uBreath;
  uniform float uHalo;
  uniform float uHaloRadius;
  uniform float uZoom;
  uniform float uTint;
  uniform float uDecay;
  uniform float uSoftness;
  uniform float uColdShift;

  varying vec2 vUv;

  const float COLUMNS = 4.0;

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
    float t = uTime;

    // Slow sine waves: smooth and periodic, they read as a drifting apparition rather than noise
    vec2 wave = vec2(
      sin(vUv.y * uWaveFrequency + t * uWaveSpeed),
      sin(vUv.x * uWaveFrequency * 0.8 + t * uWaveSpeed * 0.9 + 1.7)
    );
    vec2 bend = wave * uWaveAmplitude * uResolution.y;

    vec2 splitDir = vec2(uSplit * uResolution.y, 0.0);
    vec4 sr = sprite(screenPx, bend + splitDir);
    vec4 sg = sprite(screenPx, bend);
    vec4 sb = sprite(screenPx, bend - splitDir);
    float alpha = max(max(sr.a, sg.a), sb.a);
    vec3 colour = vec3(sr.r, sg.g, sb.b);
    colour = mix(colour, colour * vec3(0.55, 0.85, 1.25), uTint);

    // Cold halo: the blurred silhouette seen outside the body
    float halo = 0.0;
    float radius = uHaloRadius * uResolution.y;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7854;
      halo += sprite(screenPx, bend + vec2(cos(a), sin(a)) * radius).a;
    }
    halo = (halo / 8.0) * (1.0 - alpha) * uHalo;

    // The body is see-through and breathes slowly
    float body = uBodyOpacity * (1.0 - uBreath * (0.5 + 0.5 * sin(t * 2.2)));
    vec4 current = vec4(colour * alpha * body, alpha * body);
    current.rgb += vec3(0.45, 0.75, 1.1) * halo;
    current.a = min(1.0, current.a + halo);
    current *= uOpacity;

    // The echo drifts outward from the centre, as if the nanny were giving off her own image
    vec2 centre = vec2(0.5, 0.5 + uYPercent * -0.01 * min(0.94 * uResolution.y, 0.85 * uResolution.x) / uResolution.y);
    vec2 historyUv = centre + (vUv - centre) * (1.0 - uZoom);
    vec2 texel = 1.0 / uResolution;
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
    waveAmplitude: 0.006,
    waveFrequency: 19,
    waveSpeed: 3.6,
    split: 0.002,
    tint: 0.45,
    bodyOpacity: 0.8,
    breath: 0.12,
    halo: 0.2,
    haloRadius: 0.012,
    zoom: 0.003,
    decay: 0.9,
    softness: 1.5,
    coldShift: 0.2,
    brightness: 0.2,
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
        uWaveAmplitude: { value: 0 },
        uWaveFrequency: { value: 0 },
        uWaveSpeed: { value: 0 },
        uSplit: { value: 0 },
        uBodyOpacity: { value: 1 },
        uBreath: { value: 0 },
        uHalo: { value: 0 },
        uHaloRadius: { value: 0 },
        uZoom: { value: 0 },
        uTint: { value: 0 },
        uDecay: { value: 0 },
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
    layer.addBinding(look, "waveAmplitude", {
      min: 0,
      max: 0.03,
      step: 0.0005,
    });
    layer.addBinding(look, "waveFrequency", { min: 1, max: 40, step: 0.5 });
    layer.addBinding(look, "waveSpeed", { min: 0, max: 10, step: 0.1 });
    layer.addBinding(look, "split", { min: 0, max: 0.02, step: 0.0005 });
    layer.addBinding(look, "tint", { min: 0, max: 1 });
    layer.addBinding(look, "bodyOpacity", { min: 0.2, max: 1 });
    layer.addBinding(look, "breath", { min: 0, max: 0.5 });
    layer.addBinding(look, "halo", { min: 0, max: 2 });
    layer.addBinding(look, "haloRadius", { min: 0, max: 0.05, step: 0.001 });
    layer.addBinding(look, "zoom", { min: 0, max: 0.02, step: 0.0005 });
    layer.addBinding(look, "decay", { min: 0.5, max: 0.98, step: 0.005 });
    layer.addBinding(look, "softness", { min: 0, max: 6, step: 0.1 });
    layer.addBinding(look, "coldShift", { min: 0, max: 1 });
    layer.addBinding(look, "brightness", {
      label: "nanny brightness",
      min: 0.02,
      max: 1.5,
      step: 0.01,
    });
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
    if (this.isVisible()) this.tail = TAIL;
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
    u.uWaveAmplitude.value = look.waveAmplitude;
    u.uWaveFrequency.value = look.waveFrequency;
    u.uWaveSpeed.value = look.waveSpeed;
    u.uSplit.value = look.split;
    u.uBodyOpacity.value = look.bodyOpacity;
    u.uBreath.value = look.breath;
    u.uHalo.value = look.halo;
    u.uHaloRadius.value = look.haloRadius;
    // Tuned for 60 fps, like the decay
    u.uZoom.value = 1 - Math.pow(1 - look.zoom, delta * 60);
    u.uTint.value = look.tint;
    // Tuned for 60 fps, rescaled to the frame's length
    u.uDecay.value = Math.pow(look.decay, delta * 60);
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
