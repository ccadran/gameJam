import EventEmitter from "./EventEmitter";

const MAX_DELTA = 0.1;

export default class Time extends EventEmitter<{ tick: void }> {
  public start: number;
  public current: number;
  public elapsed: number;
  public delta: number;

  constructor() {
    super();

    // Initial setup
    this.start = performance.now();
    this.current = this.start;
    this.elapsed = 0;
    this.delta = 1 / 60;

    window.requestAnimationFrame(() => {
      this.tick();
    });
  }

  private tick(): void {
    const currentTime = performance.now();
    // Clamped so a long frame (tab switch, hitch) can't push the player through walls
    this.delta = Math.min((currentTime - this.current) / 1000, MAX_DELTA);
    this.current = currentTime;
    this.elapsed = (this.current - this.start) / 1000;

    this.trigger("tick");

    window.requestAnimationFrame(() => {
      this.tick();
    });
  }
}
