import gsap from "gsap";

export type ScreenName = "title" | "victory";

export default class Screens {
  private veil: HTMLElement;
  private screens: Record<ScreenName, HTMLElement>;
  private veilTween: gsap.core.Tween | null = null;

  constructor() {
    this.veil = this.getElement("veil");
    this.screens = {
      title: this.getElement("screen-title"),
      victory: this.getElement("screen-victory"),
    };
  }

  private getElement(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Element "#${id}" not found`);

    return element;
  }

  public show(name: ScreenName | null): void {
    for (const key of Object.keys(this.screens) as ScreenName[]) {
      this.screens[key].classList.toggle("is-visible", key === name);
    }
  }

  public fade(opacity: number, duration: number): gsap.core.Tween {
    this.veilTween?.kill();
    this.veilTween = gsap.to(this.veil, { opacity, duration, ease: "none" });

    return this.veilTween;
  }

  public setVeil(opacity: number): void {
    this.veilTween?.kill();
    this.veilTween = null;
    gsap.set(this.veil, { opacity });
  }

  public destroy(): void {
    this.veilTween?.kill();
  }
}
