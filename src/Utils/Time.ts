import EventEmitter from "./EventEmitter";

export default class Time extends EventEmitter {
  public start: number;
  public current: number;
  public elapsed: number;
  public delta: number;

  constructor() {
    super();

    // Initial setup
    this.start = Date.now();
    this.current = this.start;
    this.elapsed = 0;
    this.delta = 16;

    window.requestAnimationFrame(() => {
      this.tick();
    });
  }

  private tick(): void {
    const currentTime = Date.now();
    this.delta = currentTime - this.current;
    this.current = currentTime;
    this.elapsed = this.current - this.start;

    this.trigger("tick");

    window.requestAnimationFrame(() => {
      this.tick();
    });
  }
}
