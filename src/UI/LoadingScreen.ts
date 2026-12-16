import gsap from "gsap";

// The dash offset that hides the whole thread (see .loader__reveal in style.scss)
const HIDDEN_OFFSET = 1.05;
// The thread follows the progress every frame rather than tweening to each new value, so it
// never surges: it eases towards it (FOLLOW, per second), never faster than MAX_SPEED (share
// of the thread per second), and draws the rest at that speed once loading is done
const FOLLOW = 2.5;
const MAX_SPEED = 0.35;
// A long frame (the world being built) only advances it this much: no jump once it is over
const MAX_DELTA = 1 / 30;
const FADE_OUT = 1.2;

// The black loading screen (#loader in index.html, shown from the first paint): next to the
// needle in the bottom right corner, the thread draws itself along its curve as the progress
// goes from 0 to 1, then both fade out
export default class LoadingScreen {
  private element: HTMLElement;
  private reveal: SVGPathElement;
  private art: HTMLElement;
  private target = 0;
  private drawn = 0;
  private onDrawn: (() => void) | null = null;

  constructor() {
    const element = document.getElementById("loader");
    const art = element?.querySelector<HTMLElement>(".loader__art");
    const reveal = element?.querySelector<SVGPathElement>(".loader__reveal");
    if (!element || !art || !reveal) {
      throw new Error('Element "#loader" or one of its parts not found');
    }

    this.element = element;
    this.reveal = reveal;
    this.art = art;
    gsap.ticker.add(this.tick);
  }

  public setProgress(progress: number): void {
    this.target = Math.max(this.target, progress);
  }

  // Draws the rest of the thread, fades it and the needle out, then takes the black screen
  // away (the veil under it is black too)
  public async finish(): Promise<void> {
    this.target = 1;
    await new Promise<void>((resolve) => (this.onDrawn = resolve));
    await gsap.to(this.art, { opacity: 0, duration: FADE_OUT, ease: "none" });
    this.element.classList.add("is-done");
  }

  // deltaTime in ms
  private tick = (_time: number, deltaTime: number): void => {
    const delta = Math.min(deltaTime / 1000, MAX_DELTA);
    const gap = this.target - this.drawn;
    if (gap > 0) {
      const maxStep = MAX_SPEED * delta;
      const step = this.onDrawn
        ? maxStep
        : Math.min(gap * (1 - Math.exp(-FOLLOW * delta)), maxStep);
      this.drawn = Math.min(this.drawn + step, this.target);
      this.reveal.style.strokeDashoffset = String(
        HIDDEN_OFFSET * (1 - this.drawn)
      );
    }
    if (this.onDrawn && this.drawn === 1) {
      gsap.ticker.remove(this.tick);
      this.onDrawn();
      this.onDrawn = null;
    }
  };

  public destroy(): void {
    gsap.ticker.remove(this.tick);
    gsap.killTweensOf(this.art);
  }
}
