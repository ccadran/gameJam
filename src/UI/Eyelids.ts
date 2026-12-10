export default class Eyelids {
  private root: HTMLElement;
  private top: HTMLElement;
  private bottom: HTMLElement;
  private openness = -1;

  constructor() {
    this.root = this.getElement("eyelids");
    this.top = this.getElement("eyelid-top");
    this.bottom = this.getElement("eyelid-bottom");
    this.set(1);
  }

  private getElement(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Element "#${id}" not found`);

    return element;
  }

  // 0 = closed, 1 = fully open (hidden, so the browser stops compositing it)
  public set(openness: number): void {
    if (openness === this.openness) return;

    this.openness = openness;
    this.root.style.visibility = openness >= 1 ? "hidden" : "visible";
    const offset = openness * 100;
    this.top.style.transform = `translate3d(0, ${-offset}%, 0)`;
    this.bottom.style.transform = `translate3d(0, ${offset}%, 0)`;
  }
}
