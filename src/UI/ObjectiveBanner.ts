import gsap from "gsap";
import type AudioManager from "../Audio/AudioManager";
import Experience from "../Experience/Experience";
import NoiseDissolve from "./NoiseDissolve";

const APPEAR = 0.8;
const HOLD = 3;
const DISAPPEAR = 1;

// "New objective" banner, top centre (#objective in index.html). Its content appears and
// disappears through blobs of noise, each time with a whoosh, while the halo behind it fades.
// A gsap timeline rather than CSS so it freezes with the rest of the game while the exit
// overlay is open
export default class ObjectiveBanner {
  private audio: AudioManager;
  private element: HTMLElement;
  private halo: HTMLElement;
  private dissolve: NoiseDissolve;
  private timeline: gsap.core.Timeline | null = null;

  constructor() {
    this.audio = new Experience().audio;
    const element = document.getElementById("objective");
    const halo = element?.querySelector<HTMLElement>(".objective__halo");
    const content = element?.querySelector<HTMLElement>(".objective__content");
    if (!element || !halo || !content) {
      throw new Error('Element "#objective" or one of its parts not found');
    }

    this.element = element;
    this.halo = halo;
    this.dissolve = new NoiseDissolve(content);
    gsap.set(this.element, { autoAlpha: 0 });
  }

  public show(): void {
    this.timeline?.kill();
    this.dissolve.hide();
    gsap.set(this.halo, { opacity: 0 });
    gsap.set(this.element, { autoAlpha: 1 });
    this.audio.play("coverWhoosh");

    this.timeline = gsap
      .timeline()
      .add(this.dissolve.to(1, APPEAR))
      .to(this.halo, { opacity: 1, duration: APPEAR, ease: "none" }, "<")
      .add(this.dissolve.to(0, DISAPPEAR), `+=${HOLD}`)
      .call(() => this.audio.play("coverWhoosh"), undefined, "<")
      .to(this.halo, { opacity: 0, duration: DISAPPEAR, ease: "none" }, "<")
      .call(() => this.hide());
  }

  public hide(): void {
    this.timeline?.kill();
    this.timeline = null;
    this.dissolve.show();
    gsap.set(this.element, { autoAlpha: 0 });
  }

  public destroy(): void {
    this.timeline?.kill();
    this.dissolve.destroy();
  }
}
