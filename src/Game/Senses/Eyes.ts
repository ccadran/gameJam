import { MathUtils } from "three";
import EventEmitter from "../../Utils/EventEmitter";
import SenseCover from "./SenseCover";

export default class Eyes extends EventEmitter<{
  preflash: void;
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
  public readonly preflashTiming = {
    enabled: true,
    count: 3,
    duration: 1.1,
    betweenMin: 0.7,
    betweenMax: 0.9,
    beforeMin: 1,
    beforeMax: 1.25,
  };
  // A screamer seen with open eyes haunts the doll with the thought for `hauntDuration` seconds
  // (`haunt` rises 0 → 1; about the flash minus the fade out of the thoughts sound, which ends with it), adding `hauntPenalty` to the madness along the way: covering the eyes
  // ends it at once and stops the rise, letting it run to the end adds the whole penalty
  public hauntDuration = 0.35;
  public hauntPenalty = 0.3;

  public enabled = true;
  // The exit corridor: no more screamers or haunting thoughts, the madness fades away
  public calm = false;
  public calmFade = 1.5;
  public madness = 0;
  public mad = false;
  public runTime = 0;
  // 1-based, for the debug panel
  public growthStage = 1;
  public nextScreamerIn = 0;
  public haunted = false;
  public scareHold = false;
  public haunt = 0;
  public recoveryElapsed = 0;
  public preflashRemaining = 0;
  private recoveryStart = 0;
  private screamerPhase: "idle" | "preflash" | "mainFlash" = "idle";
  private preflashesShown = 0;

  constructor() {
    super();
    this.reset();
  }

  public triggerScreamer(): void {
    if (
      !this.enabled ||
      this.calm ||
      this.mad ||
      this.haunted ||
      this.screamerPhase !== "idle"
    )
      return;

    if (this.preflashTiming.enabled) {
      this.screamerPhase = "preflash";
      this.preflashesShown = 0;
      this.showNextPreflash();
    } else {
      this.showScreamer();
    }
  }

  private showNextPreflash(): void {
    const timing = this.preflashTiming;
    this.preflashesShown++;
    const last = this.preflashesShown >= timing.count;
    if (last) this.screamerPhase = "mainFlash";
    this.showPreflash(
      last
        ? MathUtils.randFloat(timing.beforeMin, timing.beforeMax)
        : MathUtils.randFloat(timing.betweenMin, timing.betweenMax)
    );
  }

  private showPreflash(gap: number): void {
    this.preflashRemaining = this.preflashTiming.duration;
    this.nextScreamerIn = this.preflashRemaining + gap;
    this.trigger("preflash");
  }

  private showScreamer(): void {
    this.screamerPhase = "idle";
    this.preflashRemaining = 0;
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
      if (this.screamerPhase !== "idle") {
        this.screamerPhase = "idle";
        this.preflashRemaining = 0;
        this.nextScreamerIn = this.rollInterval();
      }
      return;
    }
    if (this.mad) return;
    if (this.calm) {
      this.madness = Math.max(0, this.madness - delta / this.calmFade);
      this.haunted = false;
      this.haunt = 0;
      this.screamerPhase = "idle";
      this.preflashRemaining = 0;
      return;
    }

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

    if (this.madness >= 1) {
      this.mad = true;
      this.preflashRemaining = 0;
      this.trigger("madness");
      return;
    }

    // The next sequence waits until the current haunt has ended.
    // A hold only freezes the countdown to the next sequence, never one already running.
    const held = this.scareHold && this.screamerPhase === "idle";
    if (!this.haunted && !held) this.updateScreamer(delta);
  }

  private updateScreamer(delta: number): void {
    this.preflashRemaining = Math.max(0, this.preflashRemaining - delta);
    this.nextScreamerIn -= delta;
    if (this.nextScreamerIn > 0) return;

    if (this.screamerPhase === "idle") {
      this.triggerScreamer();
    } else if (
      this.screamerPhase === "preflash" &&
      this.preflashTiming.enabled
    ) {
      this.showNextPreflash();
    } else {
      this.showScreamer();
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
    this.calm = false;
    this.runTime = 0;
    this.growthStage = 1;
    this.screamerPhase = "idle";
    this.preflashRemaining = 0;
    this.haunted = false;
    this.haunt = 0;
    this.scareHold = false;
    this.nextScreamerIn = this.rollInterval();
  }
}
