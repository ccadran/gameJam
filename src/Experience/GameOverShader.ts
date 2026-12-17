// The game over look, shared by the game (DollVision's GameOverPass, linear output into the final
// pass) and by the death playground (DeathGameOver, display output straight to the canvas).
// Input is the linear HDR scene; the effect works on gamma values, like on the mock-ups.
export const GAME_OVER_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const GAME_OVER_FRAGMENT = /* glsl */ `
  uniform sampler2D tScene;
  uniform vec2 uResolution;
  uniform float uProgress;
  uniform float uWarp;
  uniform float uSplit;
  uniform float uGrain;
  uniform float uChroma;
  uniform float uEcho;
  varying vec2 vUv;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; }
    return s;
  }
  vec3 sceneAt(vec2 q) {
    vec3 c = texture2D(tScene, clamp(q, 0.001, 0.999)).rgb;
    return pow(max(c, 0.0), vec3(1.0 / 2.2));
  }

  void main() {
    float t = uProgress;
    float aspect = uResolution.x / uResolution.y;
    float g = smoothstep(0.1, 0.7, t);
    float step12 = floor(t * 12.0);

    vec2 q = (vUv - 0.5) / (1.0 + 0.06 * g) + 0.5;
    q += (vec2(fbm(q * 3.5 + vec2(t * 6.0, 0.0)), fbm(q * 3.5 + vec2(4.0, t * 7.0))) - 0.5) * uWarp * g;
    q += vec2(sin(q.y * 19.0 + t * 14.0), sin(q.x * 15.0 + t * 12.6)) * 0.008 * g;

    float s = uSplit * g * g;
    vec3 c = vec3(sceneAt(q + vec2(s, 0.0)).r, sceneAt(q).g, sceneAt(q - vec2(s, 0.0)).b);

    for (int i = 0; i < 3; i++) {
      float fi = float(i) + 1.0;
      vec2 jitter = (vec2(hash(vec2(step12, fi)), hash(vec2(step12, fi + 7.0))) - 0.5) * 0.05 * g * fi;
      vec3 echo = sceneAt((q - 0.5) * (1.0 + 0.1 * fi * g) + 0.5 + jitter);
      c += g * uEcho * mix(vec3(0.9, 0.1, 0.08), vec3(0.4, 0.05, 0.1), fi / 3.0) * dot(echo, vec3(0.33)) * (0.4 / fi);
    }

    vec3 chroma = vec3(
      hash(vUv * uResolution + 1.0 + step12),
      hash(vUv * uResolution + 2.0 + step12),
      hash(vUv * uResolution + 3.0 + step12)
    ) - 0.5;
    float grain = hash(vUv * uResolution + fract(t * 3.7) * 97.0) - 0.5;
    c += chroma * uChroma * g + grain * uGrain * g;

    c *= 1.0 - 0.8 * smoothstep(0.2, 0.95, length((vUv - 0.5) * vec2(aspect, 1.0))) * g;
    c *= 1.0 - smoothstep(0.74, 0.97, t);
    #ifdef LINEAR_OUTPUT
    c = pow(max(c, 0.0), vec3(2.2));
    #endif
    gl_FragColor = vec4(c, 1.0);
  }
`;
