import EventEmitter from "../../Utils/EventEmitter";
import SenseCover from "./SenseCover";

export type ScreamPhase = "idle" | "cue" | "scream";

export default class Ears extends EventEmitter<{
  cue: void;
  screamStart: void;
  screamEnd: void;
  tinnitus: void;
  exhausted: void;
}> {
  public readonly cover = new SenseCover(8, 6);
  public cueDuration = 1.5;
  public screamDuration = 2.5;

  public enabled = true;
  public phase: ScreamPhase = "idle";
  public tinnitus = false;

  private phaseTime = 0;
  private canStartScream: (() => boolean) | undefined;
  private exposedDuringScream = false;

  public triggerScream(canStartScream?: () => boolean): void {
    if (!this.enabled || this.phase !== "idle") return;

    this.setPhase("cue");
    this.canStartScream = canStartScream;
    this.trigger("cue");
  }

  public update(value: number, delta: number): void {
    if (!this.enabled) {
      if (this.phase !== "idle") this.setPhase("idle");
      this.tinnitus = false;
      return;
    }

    if (this.cover.update(value, delta)) this.trigger("exhausted");

    if (this.phase === "idle") return;

    this.phaseTime += delta;

    if (this.phase === "cue") {
      if (this.phaseTime >= this.cueDuration) {
        if (this.canStartScream && !this.canStartScream()) {
          this.setPhase("idle");
          this.trigger("screamEnd");
          return;
        }
        this.setPhase("scream");
        this.exposedDuringScream = !this.cover.covered;
        this.trigger("screamStart");
      }
      return;
    }

    this.exposedDuringScream ||= !this.cover.covered;

    if (this.phaseTime >= this.screamDuration) {
      const startsTinnitus = this.exposedDuringScream && !this.tinnitus;
      this.setPhase("idle");
      this.trigger("screamEnd");
      if (startsTinnitus) {
        this.tinnitus = true;
        this.trigger("tinnitus");
      }
    }
  }

  private setPhase(phase: ScreamPhase): void {
    this.phase = phase;
    this.phaseTime = 0;
    this.canStartScream = undefined;
    this.exposedDuringScream = false;
  }

  public reset(): void {
    this.cover.reset();
    this.setPhase("idle");
    this.tinnitus = false;
  }
}
