import gsap from "gsap";

const SVG_NS = "http://www.w3.org/2000/svg";
// The mask's alpha is (noise - threshold) × NOISE_SLOPE: steep, so the blobs have crisp edges.
// The noise mostly lies between these two thresholds: nothing shows at the first, nearly
// everything at the second
const NOISE_SLOPE = 30;
const THRESHOLD_HIDDEN = 0.78;
const THRESHOLD_SHOWN = 0.18;

let filterCount = 0;

// Shows or hides an element through growing blobs of noise: its own SVG filter thresholds smooth
// noise and keeps the element only where the noise passes. The filter is only applied while the
// element is (partly) hidden: it is re-rasterized every frame of a transition. Blob size in vw,
// so the pattern keeps its proportions on any screen
export default class NoiseDissolve {
  private target: HTMLElement;
  private blobSize: number;
  private svg: SVGSVGElement;
  private turbulence: SVGFETurbulenceElement;
  private alpha: SVGFEFuncAElement;
  private filterUrl: string;
  // 0 hidden, 1 shown
  private state = { progress: 1 };

  constructor(target: HTMLElement, blobSize = 0.8) {
    this.target = target;
    this.blobSize = blobSize;

    const id = `noise-dissolve-${filterCount++}`;
    this.filterUrl = `url(#${id})`;
    this.svg = document.createElementNS(SVG_NS, "svg");
    this.svg.setAttribute("aria-hidden", "true");
    this.svg.setAttribute("width", "0");
    this.svg.setAttribute("height", "0");
    this.svg.style.position = "absolute";

    const filter = document.createElementNS(SVG_NS, "filter");
    filter.id = id;
    this.turbulence = document.createElementNS(SVG_NS, "feTurbulence");
    this.turbulence.setAttribute("type", "fractalNoise");
    this.turbulence.setAttribute("numOctaves", "1");
    const transfer = document.createElementNS(SVG_NS, "feComponentTransfer");
    this.alpha = document.createElementNS(SVG_NS, "feFuncA");
    this.alpha.setAttribute("type", "linear");
    this.alpha.slope.baseVal = NOISE_SLOPE;
    transfer.append(this.alpha);
    const composite = document.createElementNS(SVG_NS, "feComposite");
    composite.setAttribute("in", "SourceGraphic");
    composite.setAttribute("operator", "in");
    filter.append(this.turbulence, transfer, composite);
    this.svg.append(filter);
    document.body.append(this.svg);
  }

  // At once (a running transition stops), filter on: call it before the element turns visible,
  // or it would show whole for a frame
  public hide(): void {
    gsap.killTweensOf(this.state);
    this.state.progress = 0;
    this.start();
  }

  // At once (a running transition stops), filter off
  public show(): void {
    gsap.killTweensOf(this.state);
    this.state.progress = 1;
    this.target.style.filter = "none";
  }

  // A tween to add to a timeline: a new pattern when it starts, the filter off once fully shown
  public to(progress: number, duration: number): gsap.core.Tween {
    return gsap.to(this.state, {
      progress,
      duration,
      ease: "none",
      onStart: this.start,
      onUpdate: this.update,
      onComplete: () => {
        if (progress === 1) this.target.style.filter = "none";
      },
    });
  }

  // The frequency is in px, hence the viewport width
  private start = (): void => {
    const frequency = 1 / (2 * this.blobSize * (window.innerWidth / 100));
    this.turbulence.seed.baseVal = (Math.random() * 1000) | 0;
    this.turbulence.baseFrequencyX.baseVal = frequency;
    this.turbulence.baseFrequencyY.baseVal = frequency;
    this.update();
    this.target.style.filter = this.filterUrl;
  };

  // Through the SVG DOM numbers rather than setAttribute: no string built every frame
  private update = (): void => {
    const threshold =
      THRESHOLD_HIDDEN +
      (THRESHOLD_SHOWN - THRESHOLD_HIDDEN) * this.state.progress;
    this.alpha.intercept.baseVal = -threshold * NOISE_SLOPE;
  };

  public destroy(): void {
    gsap.killTweensOf(this.state);
    this.target.style.filter = "none";
    this.svg.remove();
  }
}
