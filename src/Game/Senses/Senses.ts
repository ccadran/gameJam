import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type { InputState } from "../../Input/InputState";
import EventEmitter from "../../Utils/EventEmitter";
import type Time from "../../Utils/Time";
import Ears from "./Ears";
import Eyes from "./Eyes";
import Mouth from "./Mouth";
import type SenseCover from "./SenseCover";

export default class Senses extends EventEmitter<{ madness: void }> {
  public readonly ears = new Ears();
  public readonly mouth = new Mouth();
  public readonly eyes = new Eyes();
  public nannyNear = false;
  public mad = false;

  private input: InputState;
  private time: Time;
  private unsubscribers: (() => void)[] = [];
  private debugFolder: FolderApi | null = null;
  public eyesDebugFolder: FolderApi | null = null;

  constructor() {
    super();
    const experience = new Experience();
    this.input = experience.input.state;
    this.time = experience.time;

    this.setListeners();
    this.setDebug();
  }

  private setListeners(): void {
    this.unsubscribers.push(this.eyes.on("madness", this.goMad));
  }

  private goMad = (): void => {
    if (this.mad) return;

    this.mad = true;
    this.trigger("madness");
  };

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui) return;

    this.debugFolder = ui.addFolder({ title: "Senses", expanded: false });
    this.debugFolder.addBinding(this, "nannyNear", { label: "nanny near" });

    const ears = this.debugFolder.addFolder({ title: "Ears" });
    this.addCoverDebug(ears, this.ears.cover);
    ears.addBinding(this.ears, "phase", { readonly: true });
    ears.addBinding(this.ears, "tinnitus", { readonly: true });
    ears.addBinding(this.ears, "cueDuration", { readonly: true });
    ears.addBinding(this.ears, "screamDuration", { readonly: true });
    ears
      .addButton({ title: "Trigger scream" })
      .on("click", () => this.ears.triggerScream());

    const mouth = this.debugFolder.addFolder({ title: "Mouth" });
    this.addCoverDebug(mouth, this.mouth.cover);
    mouth.addBinding(this.mouth, "breathing", {
      readonly: true,
      view: "graph",
      min: 0,
      max: 1,
    });
    mouth.addBinding(this.mouth, "gasping", { readonly: true });
    mouth.addBinding(this.mouth, "calmLevel", { min: 0, max: 1 });
    mouth.addBinding(this.mouth, "panicLevel", { min: 0, max: 1 });
    mouth.addBinding(this.mouth, "riseSpeed", { min: 0, max: 2 });
    mouth.addBinding(this.mouth, "fallSpeed", { min: 0, max: 2 });
    mouth.addBinding(this.mouth, "gaspDuration", { min: 0, max: 5 });

    const eyes = this.debugFolder.addFolder({ title: "Eyes" });
    this.eyesDebugFolder = eyes;
    this.addCoverDebug(eyes, this.eyes.cover);
    eyes.addBinding(this.eyes, "madness", {
      readonly: true,
      view: "graph",
      min: 0,
      max: 1,
    });
    eyes.addBinding(this.eyes, "mad", { readonly: true });
    eyes.addBinding(this.eyes, "nextScreamerIn", { readonly: true });
    eyes.addBinding(this.eyes, "haunt", {
      label: "haunt (thought)",
      readonly: true,
      view: "graph",
      min: 0,
      max: 1,
    });
    eyes.addBinding(this.eyes, "hauntDuration", { min: 1, max: 15 });
    eyes.addBinding(this.eyes, "hauntPenalty", { min: 0, max: 1 });
    eyes.addBinding(this.eyes, "growthStage", {
      label: "growth phase",
      readonly: true,
      format: (v: number) => v.toFixed(0),
    });
    this.eyes.growthRates.forEach((_, i) =>
      eyes.addBinding(this.eyes.growthRates, i, {
        label: `growth ${i + 1}`,
        min: 0,
        max: 0.1,
      })
    );
    eyes.addBinding(this.eyes, "growthPhaseLength", {
      label: "growth phase length (s)",
      min: 10,
      max: 600,
      step: 10,
    });
    eyes.addBinding(this.eyes, "recoveryDuration", { min: 0.5, max: 15 });
    eyes.addBinding(this.eyes, "coveredAttenuation", { min: 0, max: 1 });
    eyes.addBinding(this.eyes, "maxInterval", { min: 1, max: 120 });
    eyes.addBinding(this.eyes, "minInterval", { min: 1, max: 60 });
    eyes
      .addButton({ title: "Trigger screamer" })
      .on("click", () => this.eyes.triggerScreamer());

    this.debugFolder
      .addButton({ title: "Reset senses" })
      .on("click", () => this.reset());
  }

  private addCoverDebug(folder: FolderApi, cover: SenseCover): void {
    folder.addBinding(cover, "covered", { readonly: true });
    folder.addBinding(cover, "reserve", {
      readonly: true,
      view: "graph",
      min: 0,
      max: 1,
    });
    folder.addBinding(cover, "exhausted", { readonly: true });
    folder.addBinding(cover, "threshold", { min: 0, max: 1 });
    folder.addBinding(cover, "maxDuration", { min: 1, max: 30 });
    folder.addBinding(cover, "rechargeDuration", { min: 1, max: 30 });
    folder.addBinding(cover, "unlockReserve", { min: 0, max: 1 });
  }

  public update(): void {
    const delta = this.time.delta;
    this.ears.update(this.input.ears, delta);
    this.mouth.update(this.input.mouth, this.nannyNear, delta);
    this.eyes.update(this.input.eyes, delta);
  }

  public reset(): void {
    this.ears.reset();
    this.mouth.reset();
    this.eyes.reset();
    this.nannyNear = false;
    this.mad = false;
  }

  public destroy(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.debugFolder?.dispose();
  }
}
