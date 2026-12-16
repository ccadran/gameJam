import gsap from "gsap";

const APPEAR = 0.8;
const HOLD = 3;
const DISAPPEAR = 1;
// The noise mask's alpha is (noise - threshold) × NOISE_SLOPE: steep, so the blobs have crisp
// edges. The noise mostly lies between these two
// thresholds: nothing shows at the first, nearly everything at the second
const NOISE_SLOPE = 30;
const THRESHOLD_HIDDEN = 0.78;
const THRESHOLD_SHOWN = 0.18;
// Blob size in vw, so the pattern keeps its proportions on any screen
const BLOB_SIZE = 0.8;

// "New objective" banner, top centre (#objective in index.html). Its content appears and
// disappears through blobs of noise (an SVG filter whose threshold moves) while the halo behind
// it fades. The filter is only applied during those transitions: it is re-rasterized every
// frame. A gsap timeline rather than CSS so it freezes with the rest of the game while the exit
// overlay is open
export default class ObjectiveBanner {
  private element: HTMLElement;
  private halo: HTMLElement;
  private content: HTMLElement;
  private turbulence: SVGFETurbulenceElement;
  private threshold: SVGFEFuncAElement;
  // 0 hidden, 1 shown
  private reveal = { progress: 0 };
  private timeline: gsap.core.Timeline | null = null;

  constructor() {
    const element = document.getElementById("objective");
    const halo = element?.querySelector<HTMLElement>(".objective__halo");
    const content = element?.querySelector<HTMLElement>(".objective__content");
    const turbulence = element?.querySelector("feTurbulence");
    const threshold = element?.querySelector("feFuncA");
    if (!element || !halo || !content || !turbulence || !threshold) {
      throw new Error('Element "#objective" or one of its parts not found');
    }

    this.element = element;
    this.halo = halo;
    this.content = content;
    this.turbulence = turbulence;
    this.threshold = threshold;
    this.threshold.slope.baseVal = NOISE_SLOPE;
    gsap.set(this.element, { autoAlpha: 0 });
  }

  public show(): void {
    this.timeline?.kill();
    this.reveal.progress = 0;
    // Before it turns visible, or the content would show whole for a frame
    this.startNoise();
    gsap.set(this.halo, { opacity: 0 });
    gsap.set(this.element, { autoAlpha: 1 });

    this.timeline = gsap
      .timeline()
      .to(this.reveal, {
        progress: 1,
        duration: APPEAR,
        ease: "none",
        onUpdate: this.updateNoise,
      })
      .to(this.halo, { opacity: 1, duration: APPEAR, ease: "none" }, "<")
      .call(this.stopNoise)
      .call(this.startNoise, undefined, `+=${HOLD}`)
      .to(this.reveal, {
        progress: 0,
        duration: DISAPPEAR,
        ease: "none",
        onUpdate: this.updateNoise,
      })
      .to(this.halo, { opacity: 0, duration: DISAPPEAR, ease: "none" }, "<")
      .call(() => this.hide());
  }

  // A new pattern each time; the frequency is in px, hence the viewport width
  private startNoise = (): void => {
    const frequency = 1 / (2 * BLOB_SIZE * (window.innerWidth / 100));
    this.turbulence.seed.baseVal = (Math.random() * 1000) | 0;
    this.turbulence.baseFrequencyX.baseVal = frequency;
    this.turbulence.baseFrequencyY.baseVal = frequency;
    this.updateNoise();
    this.content.style.filter = "url(#objective-noise)";
  };

  private stopNoise = (): void => {
    this.content.style.filter = "none";
  };

  // Through the SVG DOM numbers rather than setAttribute: no string built every frame
  private updateNoise = (): void => {
    const threshold =
      THRESHOLD_HIDDEN +
      (THRESHOLD_SHOWN - THRESHOLD_HIDDEN) * this.reveal.progress;
    this.threshold.intercept.baseVal = -threshold * NOISE_SLOPE;
  };

  public hide(): void {
    this.timeline?.kill();
    this.timeline = null;
    this.stopNoise();
    gsap.set(this.element, { autoAlpha: 0 });
  }

  public destroy(): void {
    this.timeline?.kill();
  }
}
