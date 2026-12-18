import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import {
  FullScreenQuad,
  type Pass,
} from "three/examples/jsm/postprocessing/Pass.js";
import GameOverPass from "./GameOverPass";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import Experience from "./Experience";
import ScreamerLayer from "./ScreamerLayer";

// The doll's vision, the whole post-process, kept to as few full-screen passes as possible (it
// runs on an arcade cabinet). The scene renders into a multisampled target with mipmaps, then:
// - the glass eyes, on linear colours: madness brings in waves that distort and blur the edges;
//   the centre stays sharp (and costs a single texture read);
// - the ghost trails, the screamers' afterimage, only while the doll has some madness;
// - one final pass to the canvas: tone mapping and sRGB, then the look of three.js'
//   "postprocessing / advanced" example (top-right view, without its bloom and vignette): film
//   grain and bleach bypass. Same maths as the stock OutputPass, FilmShader and
//   BleachBypassShader, in the same order, merged into one shader. No vignette here: the senses
//   overlay's breathing vignette already darkens the edges when the nanny comes close.
// Passes are chained by hand rather than with EffectComposer, so that only the scene target is
// multisampled and mipmapped, and a disabled pass is simply skipped

const vertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uTime;
  uniform float uAspect;
  uniform float uIntensity;
  uniform float uBlur;
  uniform float uWaveAmplitude;
  uniform float uWaveFrequency;
  uniform float uSpeed;
  uniform float uExtent;
  uniform float uSoftness;
  uniform float uSmoothing;

  varying vec2 vUv;

  const int TAPS = 16;
  const float GOLDEN_ANGLE = 2.39996;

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

  float fbm(vec2 p) {
    float sum = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 3; i++) {
      sum += valueNoise(p) * amplitude;
      p = p * 2.03 + 17.0;
      amplitude *= 0.5;
    }
    return sum;
  }

  void main() {
    float t = uTime * uSpeed;
    // Aspect-corrected, so shapes are round rather than stretched with the screen
    vec2 screen = vec2(vUv.x * uAspect, vUv.y);

    // Distance to the nearest edge, in half screen heights on both axes, so the band is as thick
    // on the sides as at the top and bottom; a smooth min rounds the inner corners. radius is 1 on
    // every edge
    vec2 centered = vUv * 2.0 - 1.0;
    vec2 toEdge = (1.0 - abs(centered)) * vec2(uAspect, 1.0);
    float k = 0.3;
    float h = max(k - abs(toEdge.x - toEdge.y), 0.0) / k;
    float radius = 1.0 - (min(toEdge.x, toEdge.y) - h * h * k * 0.25);
    float start = 1.0 - uExtent;

    // The noise moves the border by 0.08 at most: well inside it, skip the noise and the blur
    // (most of the screen, the sharp centre)
    if (radius + 0.08 <= start || uIntensity <= 0.0) {
      gl_FragColor = textureLod(tDiffuse, vUv, 0.0);
      return;
    }

    // Waves: domain-warped noise drifting slowly, shapeless rather than a regular ripple. They
    // also bend the border of the effect, so it creeps in unevenly
    vec2 p = screen * uWaveFrequency;
    vec2 warp = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, -t * 0.8)));
    vec2 wave = vec2(
      fbm(p + 2.5 * warp + vec2(1.7, 9.2) + t * 0.3),
      fbm(p + 2.5 * warp + vec2(8.3, 2.8) - t * 0.2)
    ) * 2.0 - 1.0;

    float edge = radius + wave.x * 0.08;
    float mask = smoothstep(start, start + uSoftness, edge) * uIntensity;

    if (mask <= 0.001) {
      gl_FragColor = textureLod(tDiffuse, vUv, 0.0);
    } else {
      vec2 uv = vUv + wave * uWaveAmplitude * mask;

      // Vogel-disc blur whose radius grows with the mask; a fixed per-pixel rotation turns the
      // disc pattern into fine noise instead of visible rings, and lower mip levels pre-blur each
      // tap so a wide radius stays smooth
      vec2 blurRadius = vec2(1.0 / uAspect, 1.0) * uBlur * 0.012 * mask;
      float rotation = hash(gl_FragCoord.xy) * 6.2832;
      float lod = mask * uBlur * uSmoothing;
      vec3 color = vec3(0.0);
      for (int i = 0; i < TAPS; i++) {
        float fi = float(i);
        float r = sqrt((fi + 0.5) / float(TAPS));
        float a = fi * GOLDEN_ANGLE + rotation;
        color += textureLod(tDiffuse, uv + vec2(cos(a), sin(a)) * r * blurRadius, lod).rgb;
      }
      color /= float(TAPS);

      gl_FragColor = vec4(color, 1.0);
    }
  }
`;

const trailFragmentShader = /* glsl */ `
  uniform float damp;
  uniform vec3 uLuminanceWeights;
  uniform sampler2D tOld;
  uniform sampler2D tNew;

  varying vec2 vUv;

  void main() {
    vec4 current = texture2D(tNew, vUv);
    vec4 history = texture2D(tOld, vUv);

    // Keep dark trails and limit how much a bright history can lift the current pixel.
    // The capped result also becomes the next history, so a light can't linger over a dark wall.
    float luminanceGain = dot(history.rgb - current.rgb, uLuminanceWeights);
    float maxGain = dot(current.rgb, uLuminanceWeights) * 0.15;
    float weight = damp;
    if (luminanceGain * damp > maxGain) {
      weight = maxGain / luminanceGain;
    }

    gl_FragColor = mix(current, history, weight);
  }
`;

// OutputShader's tone mapping and sRGB, then FilmShader and BleachBypassShader
const finalVertexShader = /* glsl */ `
  precision highp float;

  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;

  attribute vec3 position;
  attribute vec2 uv;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const finalFragmentShader = /* glsl */ `
  precision highp float;

  #include <common>
  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>

  // three.js only injects luminance() into ShaderMaterial; same weights as its own
  uniform vec3 uLuminanceWeights;
  float luminance(const in vec3 rgb) {
    return dot(uLuminanceWeights, rgb);
  }

  uniform sampler2D tDiffuse;
  uniform float uTime;
  uniform float uFilm;
  uniform bool uGrayscale;
  uniform float uBleach;

  varying vec2 vUv;

  void main() {
    vec4 base = texture2D(tDiffuse, vUv);

    #ifdef CINEON_TONE_MAPPING
      base.rgb = CineonToneMapping(base.rgb);
    #elif defined(ACES_FILMIC_TONE_MAPPING)
      base.rgb = ACESFilmicToneMapping(base.rgb);
    #elif defined(AGX_TONE_MAPPING)
      base.rgb = AgXToneMapping(base.rgb);
    #elif defined(NEUTRAL_TONE_MAPPING)
      base.rgb = NeutralToneMapping(base.rgb);
    #elif defined(REINHARD_TONE_MAPPING)
      base.rgb = ReinhardToneMapping(base.rgb);
    #elif defined(LINEAR_TONE_MAPPING)
      base.rgb = LinearToneMapping(base.rgb);
    #endif
    #ifdef SRGB_TRANSFER
      base = sRGBTransferOETF(base);
    #endif

    // Film
    float noise = rand(fract(vUv + uTime));
    vec3 color = base.rgb + base.rgb * clamp(0.1 + noise, 0.0, 1.0);
    color = mix(base.rgb, color, uFilm);
    if (uGrayscale) color = vec3(luminance(color));

    // Bleach bypass
    float lum = luminance(color);
    vec3 blend = vec3(lum);
    float L = min(1.0, max(0.0, 10.0 * (lum - 0.45)));
    vec3 result1 = 2.0 * color * blend;
    vec3 result2 = 1.0 - 2.0 * (1.0 - blend) * (1.0 - color);
    vec3 bleached = mix(result1, result2, L);
    float A2 = uBleach * base.a;
    color = A2 * bleached + (1.0 - A2) * color;

    gl_FragColor = vec4(color, base.a);
  }
`;

export default class DollVision {
  private experience: Experience;
  private renderer: THREE.WebGLRenderer;
  private sceneTarget: THREE.WebGLRenderTarget;
  private eyesTarget: THREE.WebGLRenderTarget;
  // Two history targets swapped every frame: the blend reads one and writes the other, which the
  // final pass then reads directly (no copy, unlike three.js' AfterimagePass)
  private trailTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private trailHistory = 0;
  public eyes: ShaderPass;
  private trailMaterial: THREE.ShaderMaterial;
  private trailQuad: FullScreenQuad;
  private trailsOn = false;
  private trailFresh = false;
  private finalMaterial: THREE.RawShaderMaterial;
  private finalQuad: FullScreenQuad;
  public readonly screamer: ScreamerLayer;
  public readonly gameOver = new GameOverPass();
  private debugFolder: FolderApi | null = null;

  public enabled = true;
  // Ghost trails, the screamers' afterimage, driven by gameplay (the madness): `trailLevel` (0–1) sets how much
  // of the previous view lingers, up to `maxDamp`, along level^curve (under 1: strong early); at 0
  // the pass is off. The damp is tuned for 60 fps and rescaled to the frame's length, so the
  // trails last as long whatever the framerate
  public trailLevel = 0;
  public trailSettings = { enabled: false, maxDamp: 0.993, curve: 0.35 };
  // Scripted trails (the exit corridor): shown even while trailSettings.enabled is off, and they
  // leave the glass eyes alone, unlike trailLevel
  public forcedTrailLevel = 0;
  public edgeIntensity = 1.2;
  // Debug only: forces the level over whatever gameplay sets, to test the trails at will
  private trailOverride = { enabled: false, level: 0.5 };
  public look = {
    film: true,
    filmIntensity: 0.15,
    grayscale: false,
    bleach: true,
    bleachOpacity: 1,
  };

  constructor(renderer: THREE.WebGLRenderer) {
    this.experience = new Experience();
    this.renderer = renderer;

    // Half float keeps the HDR range until the final pass tone maps it. Only the scene target is
    // multisampled (4 samples replace the canvas antialiasing) and mipmapped (for the eyes' blur)
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    const passTarget = { type: THREE.HalfFloatType, depthBuffer: false };
    this.eyesTarget = new THREE.WebGLRenderTarget(1, 1, passTarget);
    this.trailTargets = [
      new THREE.WebGLRenderTarget(1, 1, passTarget),
      new THREE.WebGLRenderTarget(1, 1, passTarget),
    ];

    this.eyes = new ShaderPass({
      vertexShader,
      fragmentShader,
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uIntensity: { value: 0 },
        uBlur: { value: 8.5 },
        uWaveAmplitude: { value: 0.05 },
        uWaveFrequency: { value: 10 },
        uSpeed: { value: 0.93 },
        uExtent: { value: 0.25 },
        uSoftness: { value: 0.28 },
        // Mip level per unit of blur: higher reads blurrier mips, less grain, softer smear
        uSmoothing: { value: 0.65 },
      },
    });

    const luminanceWeights = THREE.ColorManagement.getLuminanceCoefficients(
      new THREE.Vector3()
    );
    this.trailMaterial = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader: trailFragmentShader,
      uniforms: {
        damp: { value: 0 },
        uLuminanceWeights: { value: luminanceWeights },
        tOld: { value: null },
        tNew: { value: null },
      },
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.trailQuad = new FullScreenQuad(this.trailMaterial);

    this.finalMaterial = new THREE.RawShaderMaterial({
      vertexShader: finalVertexShader,
      fragmentShader: finalFragmentShader,
      defines: this.getOutputDefines(),
      uniforms: {
        tDiffuse: { value: null },
        toneMappingExposure: { value: 1 },
        uLuminanceWeights: { value: luminanceWeights },
        uTime: { value: 0 },
        uFilm: { value: 0 },
        uGrayscale: { value: false },
        uBleach: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.finalQuad = new FullScreenQuad(this.finalMaterial);

    this.screamer = new ScreamerLayer(renderer);
    this.resize();
    this.setDebug();
  }

  // Same defines as the stock OutputPass, from the renderer's settings
  private getOutputDefines(): Record<string, string> {
    const defines: Record<string, string> = {};
    const transfer = THREE.ColorManagement.getTransfer(
      this.renderer.outputColorSpace
    );
    if (transfer === THREE.SRGBTransfer) defines.SRGB_TRANSFER = "";
    const toneMappings: Partial<Record<THREE.ToneMapping, string>> = {
      [THREE.LinearToneMapping]: "LINEAR_TONE_MAPPING",
      [THREE.ReinhardToneMapping]: "REINHARD_TONE_MAPPING",
      [THREE.CineonToneMapping]: "CINEON_TONE_MAPPING",
      [THREE.ACESFilmicToneMapping]: "ACES_FILMIC_TONE_MAPPING",
      [THREE.AgXToneMapping]: "AGX_TONE_MAPPING",
      [THREE.NeutralToneMapping]: "NEUTRAL_TONE_MAPPING",
    };
    const toneMapping = toneMappings[this.renderer.toneMapping];
    if (toneMapping) defines[toneMapping] = "";
    return defines;
  }

  private setDebug(): void {
    const ui = this.experience.debug.ui;
    if (!ui) return;

    const folder = ui.addFolder({ title: "Doll vision", expanded: false });
    this.debugFolder = folder;
    folder.addBinding(this, "enabled");
    this.screamer.setDebug(folder);
    this.gameOver.setDebug(folder);

    // ShaderPass clones the uniforms it is given: bind its own copies
    const u = this.eyes.uniforms;
    const eyes = folder.addFolder({ title: "Glass eyes" });
    eyes.addBinding(this.eyes, "enabled");
    eyes.addBinding(this, "edgeIntensity", {
      label: "intensity",
      min: 0,
      max: 2,
    });
    eyes.addBinding(u.uBlur, "value", { label: "blur", min: 0, max: 12 });
    eyes.addBinding(u.uSmoothing, "value", {
      label: "smoothing",
      min: 0.3,
      max: 1,
    });
    eyes.addBinding(u.uExtent, "value", { label: "extent", min: 0, max: 1 });
    eyes.addBinding(u.uSoftness, "value", {
      label: "softness",
      min: 0.05,
      max: 1.5,
    });
    eyes.addBinding(u.uWaveAmplitude, "value", {
      label: "wave amplitude",
      min: 0,
      max: 0.05,
      step: 0.0005,
    });
    eyes.addBinding(u.uWaveFrequency, "value", {
      label: "wave frequency",
      min: 0.5,
      max: 10,
    });
    eyes.addBinding(u.uSpeed, "value", { label: "wave speed", min: 0, max: 2 });

    const l = this.look;
    const film = folder.addFolder({ title: "Film" });
    film.addBinding(l, "film", { label: "enabled" });
    film.addBinding(l, "filmIntensity", { label: "intensity", min: 0, max: 1 });
    film.addBinding(l, "grayscale");

    const bleach = folder.addFolder({ title: "Bleach bypass" });
    bleach.addBinding(l, "bleach", { label: "enabled" });
    bleach.addBinding(l, "bleachOpacity", { label: "opacity", min: 0, max: 1 });

    const trails = folder.addFolder({ title: "Ghost trails" });
    trails.addBinding(this, "trailLevel", {
      label: "level",
      readonly: true,
      view: "graph",
      min: 0,
      max: 1,
    });
    trails.addBinding(this.trailSettings, "enabled");
    trails.addBinding(this.trailOverride, "enabled", { label: "override" });
    trails.addBinding(this.trailOverride, "level", {
      label: "override level",
      min: 0,
      max: 1,
    });
    trails.addBinding(this.trailSettings, "maxDamp", {
      label: "max damp",
      min: 0,
      max: 0.995,
    });
    trails.addBinding(this.trailSettings, "curve", { min: 0.1, max: 1 });
  }

  public resize(): void {
    const { width, height, pixelRatio } = this.experience.sizes;
    const w = Math.floor(width * pixelRatio);
    const h = Math.floor(height * pixelRatio);
    this.sceneTarget.setSize(w, h);
    this.eyesTarget.setSize(w, h);
    for (const target of this.trailTargets) target.setSize(w, h);
    // Resizing reallocates the history: start again from the current view
    this.trailFresh = true;
    this.eyes.uniforms.uAspect.value = width / height;
    this.screamer.resize(w, h);
    this.gameOver.setSize(w, h);
  }

  public clearTrails(): void {
    this.trailLevel = 0;
    this.forcedTrailLevel = 0;
    this.trailsOn = false;
  }

  // Off at level 0, so the trails cost nothing between screamers
  private updateTrails(delta: number): void {
    const gameplay = this.trailOverride.enabled
      ? this.trailOverride.level
      : this.trailLevel;
    const level = Math.max(
      this.trailSettings.enabled ? gameplay : 0,
      this.forcedTrailLevel
    );
    if (level <= 0.001) {
      this.trailsOn = false;
      return;
    }
    // Its history buffer still holds the view from the last time: the first frame copies the
    // current one in instead of blending with that stale image
    if (!this.trailsOn) {
      this.trailsOn = true;
      this.trailFresh = true;
    }
    const damp = this.trailMaterial.uniforms.damp;
    if (this.trailFresh) {
      this.trailFresh = false;
      damp.value = 0;
      return;
    }
    const { maxDamp, curve } = this.trailSettings;
    const dampAt60 = maxDamp * Math.pow(level, curve);
    damp.value = Math.pow(dampAt60, delta * 60);
  }

  private updateFinal(delta: number): void {
    const l = this.look;
    const u = this.finalMaterial.uniforms;
    u.toneMappingExposure.value = this.renderer.toneMappingExposure;
    u.uTime.value += delta;
    u.uFilm.value = l.film ? l.filmIntensity : 0;
    u.uGrayscale.value = l.film && l.grayscale;
    u.uBleach.value = l.bleach ? l.bleachOpacity : 0;
  }

  private runPass(
    pass: Pass,
    write: THREE.WebGLRenderTarget,
    read: THREE.WebGLRenderTarget,
    delta: number
  ): THREE.WebGLRenderTarget {
    pass.render(this.renderer, write, read, delta, false);
    return write;
  }

  private blendTrails(read: THREE.WebGLRenderTarget): THREE.WebGLRenderTarget {
    const history = this.trailTargets[this.trailHistory];
    const write = this.trailTargets[1 - this.trailHistory];
    const u = this.trailMaterial.uniforms;
    u.tOld.value = history.texture;
    u.tNew.value = read.texture;
    this.renderer.setRenderTarget(write);
    this.trailQuad.render(this.renderer);
    this.trailHistory = 1 - this.trailHistory;
    return write;
  }

  // One frame with the ghost trails and the game over pass on, so their shaders are compiled
  // before the first screamer or death, then both are off again
  public warmUp(camera: THREE.Camera): void {
    this.trailLevel = 1;
    // The trails are off by default (trailSettings.enabled): forced, they compile all the same
    this.forcedTrailLevel = 1;
    this.gameOver.progress = 0.01;
    this.render(camera);
    this.gameOver.progress = 0;
    this.clearTrails();
  }

  public render(camera: THREE.Camera): void {
    const { delta, elapsed } = this.experience.time;
    const renderer = this.renderer;

    renderer.setRenderTarget(this.sceneTarget);
    renderer.render(this.experience.scene, camera);
    let read = this.sceneTarget;

    const edgeIntensity = this.edgeIntensity * this.trailLevel;
    if (this.eyes.enabled && edgeIntensity > 0.001) {
      this.eyes.uniforms.uIntensity.value = edgeIntensity;
      this.eyes.uniforms.uTime.value = elapsed;
      read = this.runPass(this.eyes, this.eyesTarget, read, delta);
    }
    this.updateTrails(delta);
    if (this.trailsOn) read = this.blendTrails(read);

    if (this.screamer.active) read = this.screamer.render(read, delta);
    if (this.gameOver.progress > 0) read = this.gameOver.render(renderer, read);

    this.updateFinal(delta);
    this.finalMaterial.uniforms.tDiffuse.value = read.texture;
    renderer.setRenderTarget(null);
    this.finalQuad.render(renderer);
  }

  public destroy(): void {
    this.debugFolder?.dispose();
    this.screamer.destroy();
    this.gameOver.destroy();
    this.eyes.dispose();
    this.trailQuad.dispose();
    this.trailMaterial.dispose();
    this.finalQuad.dispose();
    this.finalMaterial.dispose();
    this.sceneTarget.dispose();
    this.eyesTarget.dispose();
    for (const target of this.trailTargets) target.dispose();
  }
}
