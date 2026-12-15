import EventEmitter from "../../Utils/EventEmitter";
import SenseCover from "./SenseCover";

export default class Eyes extends EventEmitter<{
  screamer: { intensity: number };
  madness: void;
  exhausted: void;
}> {
  public readonly cover = new SenseCover(10, 6);
  // While the eyes are open the madness also creeps up, faster as the run goes on: one rate
  // (per second) per phase of `growthPhaseLength` seconds of run time, the last one then stays
  public readonly growthRates = [0.006, 0.012, 0.018, 0.024, 0.03];
  public growthPhaseLength = 120;
  public recoveryDuration = 5;
  public coveredAttenuation = 0.3;
  public maxInterval = 40;
  public minInterval = 4;
  public intervalJitter = 0.3;
  // A screamer seen with open eyes haunts the doll with the thought for `hauntDuration` seconds
  // (`haunt` rises 0 → 1), adding `hauntPenalty` to the madness along the way: covering the eyes
  // ends it at once and stops the rise, letting it run to the end adds the whole penalty
  public hauntDuration = 4;
  public hauntPenalty = 0.3;

  public enabled = true;
  public madness = 0;
  public mad = false;
  public runTime = 0;
  // 1-based, for the debug panel
  public growthStage = 1;
  public nextScreamerIn = 0;
  public haunted = false;
  public haunt = 0;
  public recoveryElapsed = 0;
  private recoveryStart = 0;

  constructor() {
    super();
    this.reset();
  }

  public triggerScreamer(): void {
    // One reaction window per haunt: a new flash would look like a fresh 4 s
    if (this.haunted) return;

    const attenuation = this.cover.covered ? this.coveredAttenuation : 1;
    const intensity = (0.5 + 0.5 * this.madness) * attenuation;

    this.nextScreamerIn = this.rollInterval();
    if (!this.cover.covered) this.haunted = true;
    this.trigger("screamer", { intensity });
  }

  public update(value: number, delta: number): void {
    if (this.cover.update(value, delta)) this.trigger("exhausted");

    if (!this.enabled) {
      this.madness = 0;
      this.haunted = false;
      this.haunt = 0;
      this.recoveryElapsed = 0;
      return;
    }
    if (this.mad) return;

    this.runTime += delta;

    if (this.cover.covered) {
      if (this.recoveryElapsed === 0) this.recoveryStart = this.madness;
      this.recoveryElapsed += delta;
      const progress = (this.recoveryElapsed + 1e-8) / this.recoveryDuration;
      this.madness = this.recoveryStart * Math.max(0, 1 - progress);
    } else {
      this.recoveryElapsed = 0;
      const rates = this.growthRates;
      const stage = Math.min(
        rates.length - 1,
        Math.floor(this.runTime / this.growthPhaseLength)
      );
      this.growthStage = stage + 1;
      this.madness = Math.min(1, this.madness + rates[stage] * delta);
    }

    this.updateHaunt(delta);

    // The countdown to the next screamer waits for the haunt to end
    if (!this.haunted) {
      this.nextScreamerIn -= delta;
      if (this.nextScreamerIn <= 0) this.triggerScreamer();
    }

    if (this.madness >= 1) {
      this.mad = true;
      this.trigger("madness");
    }
  }

  private updateHaunt(delta: number): void {
    if (!this.haunted) return;
    if (this.cover.covered) {
      this.endHaunt();
      return;
    }
    const step = Math.min(delta / this.hauntDuration, 1 - this.haunt);
    this.haunt += step;
    this.madness = Math.min(1, this.madness + this.hauntPenalty * step);
    if (this.haunt >= 1) this.endHaunt();
  }

  private endHaunt(): void {
    this.haunted = false;
    this.haunt = 0;
  }

  private rollInterval(): number {
    const interval =
      this.maxInterval + (this.minInterval - this.maxInterval) * this.madness;
    const jitter = 1 + (Math.random() * 2 - 1) * this.intervalJitter;
    return interval * jitter;
  }

  public reset(): void {
    this.cover.reset();
    this.recoveryElapsed = 0;
    this.recoveryStart = 0;
    this.madness = 0;
    this.mad = false;
    this.runTime = 0;
    this.growthStage = 1;
    this.haunted = false;
    this.haunt = 0;
    this.nextScreamerIn = this.rollInterval();
  }
}
