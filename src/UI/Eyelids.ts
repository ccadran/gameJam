import Experience from "../Experience/Experience";

export default class Eyelids {
  private root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private openness = -1;
  private blur = -1;

  constructor() {
    const root = document.getElementById("eyelids");
    if (!root) throw new Error(`Element "#eyelids" not found`);

    this.root = root;
    this.canvas = new Experience().canvas;
    this.set(1);
    this.setBlur(0);
  }

  // 0 = closed, 1 = fully open; hidden once open so the browser stops
  // compositing it
  public set(openness: number): void {
    if (openness === this.openness) return;

    this.openness = openness;
    const open = openness >= 1;
    this.root.style.visibility = open ? "hidden" : "visible";
    if (open) return;

    // A slow start reads as a slit between heavy lids, the steep end clears
    // the whole screen
    const burst = openness ** 4;
    const style = this.root.style;
    style.setProperty("--eyelids-rx", `${45 + 130 * burst}vw`);
    style.setProperty("--eyelids-ry", `${30 * openness + 170 * burst}vh`);
  }

  // Blurring the canvas re-rasterizes it every frame: only during the wake-up,
  // and the filter is removed at 0
  public setBlur(pixels: number): void {
    if (pixels === this.blur) return;

    this.blur = pixels;
    this.canvas.style.filter = pixels > 0 ? `blur(${pixels}px)` : "";
  }
}
