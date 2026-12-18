import EventEmitter from "./EventEmitter";

export default class Sizes extends EventEmitter<{ resize: void }> {
  public width: number;
  public height: number;
  public pixelRatio: number;

  // A Retina screen at 2 shades four times the pixels of a 1x screen
  public maxPixelRatio = 0.7;


  private observer: ResizeObserver | null = null;
  private readonly viewport: HTMLElement | null;

  constructor(viewport: HTMLElement | null = null, maxPixelRatio = 0.7) {
    super();
    this.viewport = viewport;
    this.maxPixelRatio = maxPixelRatio;
    this.width = this.viewport?.clientWidth || window.innerWidth;
    this.height = this.viewport?.clientHeight || window.innerHeight;
    this.pixelRatio = Math.min(window.devicePixelRatio, this.maxPixelRatio);
    window.addEventListener("resize", this.resize);
    if (viewport) {
      this.observer = new ResizeObserver(this.resize);
      this.observer.observe(viewport);
    }
  }

  public resize = (): void => {
    this.width = this.viewport?.clientWidth || window.innerWidth;
    this.height = this.viewport?.clientHeight || window.innerHeight;
    this.pixelRatio = Math.min(window.devicePixelRatio, this.maxPixelRatio);
    this.trigger("resize");
  };

  public destroy(): void {
    window.removeEventListener("resize", this.resize);
    this.observer?.disconnect();
  }
}
