import EventEmitter from "../../Utils/EventEmitter";
import SenseCover from "./SenseCover";

export default class Eyes extends EventEmitter<{
  screamer: { intensity: number };
  madness: void;
  exhausted: void;
}> {
  public readonly cover = new SenseCover(10, 6);
  public baseGrowth = 0.004;
  public growthRamp = 0.00005;
  public recoverySpeed = 0.05;
  public screamerBump = 0.08;
  public coveredAttenuation = 0.3;
  public maxInterval = 40;
  public minInterval = 4;
  public intervalJitter = 0.3;

  public enabled = true;
  public madness = 0;
  public mad = false;
  public runTime = 0;
  public nextScreamerIn = 0;

  constructor() {
    super();
    this.reset();
  }

  public triggerScreamer(): void {
    const attenuation = this.cover.covered ? this.coveredAttenuation : 1;
    const intensity = (0.5 + 0.5 * this.madness) * attenuation;

    this.madness = Math.min(1, this.madness + this.screamerBump * attenuation);
    this.nextScreamerIn = this.rollInterval();
    this.trigger("screamer", { intensity });
  }

  public update(value: number, delta: number): void {
    if (this.cover.update(value, delta)) this.trigger("exhausted");

    if (!this.enabled) {
      this.madness = 0;
      return;
    }
    if (this.mad) return;

    this.runTime += delta;

    if (this.cover.covered) {
      this.madness = Math.max(0, this.madness - this.recoverySpeed * delta);
    } else {
      const growth = this.baseGrowth + this.growthRamp * this.runTime;
      this.madness = Math.min(1, this.madness + growth * delta);
    }

    this.nextScreamerIn -= delta;
    if (this.nextScreamerIn <= 0) this.triggerScreamer();

    if (this.madness >= 1) {
      this.mad = true;
      this.trigger("madness");
    }
  }

  private rollInterval(): number {
    const interval =
      this.maxInterval + (this.minInterval - this.maxInterval) * this.madness;
    const jitter = 1 + (Math.random() * 2 - 1) * this.intervalJitter;
    return interval * jitter;
  }

  public reset(): void {
    this.cover.reset();
    this.madness = 0;
    this.mad = false;
    this.runTime = 0;
    this.nextScreamerIn = this.rollInterval();
  }
}
