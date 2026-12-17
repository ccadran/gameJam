import type { FolderApi } from "tweakpane";
import type Experience from "../../Experience/Experience";
import type Doors from "../Interactables/Doors";
import type Nanny from "../Nanny/Nanny";
import type Player from "../Player/Player";
import type SenseCover from "../Senses/SenseCover";
import type Senses from "../Senses/Senses";

/**
 * Top-level balancing folders in the Tweakpane debug panel:
 * 1. Abilities (toggles to isolate mechanics)
 * 2. Nanny Radii (+ speeds & timings subfolder)
 * 3. Senses & Reserves (Ears, Mouth, Eyes + Copy JSON export)
 */
export default class BalancingDebug {
  private experience: Experience;
  private player: Player;
  private nanny: Nanny;
  private senses: Senses;
  private doors: Doors;
  private folders: FolderApi[] = [];
  private doorsState = { openAll: false };
  private openAllBinding: { refresh(): void } | null = null;
  private copyButton: { title: string } | null = null;
  private copyResetTimer: number | null = null;

  constructor(
    experience: Experience,
    player: Player,
    nanny: Nanny,
    senses: Senses,
    doors: Doors
  ) {
    this.experience = experience;
    this.player = player;
    this.nanny = nanny;
    this.senses = senses;
    this.doors = doors;
    this.build();
  }

  private build(): void {
    const ui = this.experience.debug.ui;
    if (!ui) return;

    this.buildAbilities(ui);
    this.buildNannyRadii(ui);
    this.buildSenses(ui);
  }

  private buildAbilities(ui: NonNullable<Experience["debug"]["ui"]>): void {
    const folder = ui.addFolder({
      title: "Abilities",
      expanded: true,
      index: 2,
    });
    this.folders.push(folder);

    folder.addBinding(this.senses.eyes, "enabled", { label: "nightTerror" });
    folder.addBinding(this.senses.mouth, "enabled", { label: "mouth" });
    folder.addBinding(this.senses.ears, "enabled", { label: "ears" });

    this.doorsState.openAll = this.experience.debug.active;
    this.doors.setOpenAll(this.doorsState.openAll);
    this.openAllBinding = folder
      .addBinding(this.doorsState, "openAll", { label: "openAllDoors" })
      .on("change", ({ value }) => this.doors.setOpenAll(value));

    const abilities = this.nanny.abilities;
    for (const ability of Object.keys(
      abilities
    ) as (keyof typeof abilities)[]) {
      folder.addBinding(abilities, ability);
    }
  }

  private buildNannyRadii(ui: NonNullable<Experience["debug"]["ui"]>): void {
    const folder = ui.addFolder({
      title: "Nanny Radii",
      expanded: true,
      index: 3,
    });
    this.folders.push(folder);

    const s = this.nanny.settings;
    folder.addBinding(s, "radius", {
      label: "Collision radius (m)",
      min: 0.05,
      max: 0.6,
      step: 0.01,
    });
    folder.addBinding(s, "hearingRadius", { min: 0, max: 20 });
    folder.addBinding(s, "killRadius", { min: 0, max: 10 });
    folder.addBinding(s, "contactRadius", { min: 0.1, max: 2 });
    folder.addBinding(s, "listenDistance", { min: 0.3, max: 3 });

    const speeds = folder.addFolder({
      title: "Speeds & Timings",
      expanded: false,
    });
    speeds.addBinding(s, "patrolSpeed", { min: 0, max: 4 });
    speeds.addBinding(s, "investigateSpeed", { min: 0, max: 4 });
    speeds.addBinding(s, "listenDuration", { min: 0, max: 10 });
    speeds.addBinding(s, "listenCaptureGrace", {
      label: "Listen grace (s)",
      min: 0,
      max: 2,
      step: 0.05,
    });
    speeds.addBinding(s, "stepLoudness", { min: 0, max: 2 });
    speeds.addBinding(s, "screamMinInterval", { min: 1, max: 120 });
    speeds.addBinding(s, "screamMaxInterval", { min: 1, max: 120 });
  }

  private buildSenses(ui: NonNullable<Experience["debug"]["ui"]>): void {
    const folder = ui.addFolder({
      title: "Senses & Reserves",
      expanded: true,
      index: 4,
    });
    this.folders.push(folder);

    const ears = folder.addFolder({ title: "Ears", expanded: false });
    this.addCoverBindings(ears, this.senses.ears.cover);
    ears
      .addButton({ title: "Trigger scream" })
      .on("click", () => this.senses.ears.triggerScream());

    const mouth = folder.addFolder({ title: "Mouth", expanded: false });
    this.addCoverBindings(mouth, this.senses.mouth.cover);
    mouth.addBinding(this.senses.mouth, "calmLevel", { min: 0, max: 1 });
    mouth.addBinding(this.senses.mouth, "panicLevel", { min: 0, max: 1 });
    mouth.addBinding(this.senses.mouth, "riseSpeed", { min: 0, max: 2 });
    mouth.addBinding(this.senses.mouth, "fallSpeed", { min: 0, max: 2 });
    mouth.addBinding(this.senses.mouth, "gaspDuration", { min: 0, max: 5 });

    const eyes = folder.addFolder({ title: "Eyes", expanded: false });
    this.addCoverBindings(eyes, this.senses.eyes.cover);
    this.senses.eyes.growthRates.forEach((_, i) =>
      eyes.addBinding(this.senses.eyes.growthRates, i, {
        label: `growth ${i + 1}`,
        min: 0,
        max: 0.1,
      })
    );
    eyes.addBinding(this.senses.eyes, "growthPhaseLength", {
      min: 10,
      max: 600,
      step: 10,
    });
    eyes.addBinding(this.senses.eyes, "recoveryDuration", {
      min: 0.5,
      max: 15,
    });
    eyes.addBinding(this.senses.eyes, "hauntDuration", { min: 1, max: 15 });
    eyes.addBinding(this.senses.eyes, "hauntPenalty", { min: 0, max: 1 });
    eyes.addBinding(this.senses.eyes, "coveredAttenuation", { min: 0, max: 1 });
    eyes.addBinding(this.senses.eyes, "maxInterval", { min: 1, max: 120 });
    eyes.addBinding(this.senses.eyes, "minInterval", { min: 1, max: 60 });
    eyes
      .addButton({ title: "Trigger screamer" })
      .on("click", () => this.senses.eyes.triggerScreamer());

    const button = folder.addButton({ title: "Copy balancing JSON" });
    this.copyButton = button;
    button.on("click", () => this.copyJson());
  }

  private addCoverBindings(folder: FolderApi, cover: SenseCover): void {
    folder.addBinding(cover, "threshold", { min: 0, max: 1 });
    folder.addBinding(cover, "maxDuration", { min: 1, max: 30 });
    folder.addBinding(cover, "rechargeDuration", { min: 1, max: 30 });
    folder.addBinding(cover, "unlockReserve", { min: 0, max: 1 });
  }

  private copyJson(): void {
    const n = this.nanny.settings;
    const p = this.player.settings;
    const { ears, mouth, eyes } = this.senses;

    const payload = {
      nanny: {
        radius: n.radius,
        hearingRadius: n.hearingRadius,
        killRadius: n.killRadius,
        contactRadius: n.contactRadius,
        listenDistance: n.listenDistance,
        patrolSpeed: n.patrolSpeed,
        investigateSpeed: n.investigateSpeed,
        listenDuration: n.listenDuration,
        listenCaptureGrace: n.listenCaptureGrace,
        stepLoudness: n.stepLoudness,
        screamMinInterval: n.screamMinInterval,
        screamMaxInterval: n.screamMaxInterval,
      },
      player: {
        speed: p.speed,
        backwardSpeed: p.backwardSpeed,
        sneakSpeed: p.sneakSpeed,
        sneakThreshold: p.sneakThreshold,
        sneakLoudness: p.sneakLoudness,
        stepLength: p.stepLength,
      },
      senses: {
        ears: {
          threshold: ears.cover.threshold,
          maxDuration: ears.cover.maxDuration,
          rechargeDuration: ears.cover.rechargeDuration,
          unlockReserve: ears.cover.unlockReserve,
        },
        mouth: {
          threshold: mouth.cover.threshold,
          maxDuration: mouth.cover.maxDuration,
          rechargeDuration: mouth.cover.rechargeDuration,
          unlockReserve: mouth.cover.unlockReserve,
          calmLevel: mouth.calmLevel,
          panicLevel: mouth.panicLevel,
          riseSpeed: mouth.riseSpeed,
          fallSpeed: mouth.fallSpeed,
          gaspDuration: mouth.gaspDuration,
        },
        eyes: {
          threshold: eyes.cover.threshold,
          maxDuration: eyes.cover.maxDuration,
          rechargeDuration: eyes.cover.rechargeDuration,
          unlockReserve: eyes.cover.unlockReserve,
          growthRates: [...eyes.growthRates],
          growthPhaseLength: eyes.growthPhaseLength,
          recoveryDuration: eyes.recoveryDuration,
          hauntDuration: eyes.hauntDuration,
          hauntPenalty: eyes.hauntPenalty,
          coveredAttenuation: eyes.coveredAttenuation,
          maxInterval: eyes.maxInterval,
          minInterval: eyes.minInterval,
        },
      },
    };

    const json = JSON.stringify(payload, null, 2);
    console.info("[Balancing JSON]\n" + json);
    void navigator.clipboard?.writeText(json).catch(() => {});

    if (this.copyButton) {
      this.copyButton.title = "Copied!";
      if (this.copyResetTimer !== null)
        window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = window.setTimeout(() => {
        if (this.copyButton) this.copyButton.title = "Copy balancing JSON";
        this.copyResetTimer = null;
      }, 1500);
    }
  }

  public disableOpenAllDoors(): void {
    if (!this.doorsState.openAll) return;
    this.doorsState.openAll = false;
    this.doors.setOpenAll(false);
    this.openAllBinding?.refresh();
  }

  public destroy(): void {
    if (this.copyResetTimer !== null) window.clearTimeout(this.copyResetTimer);
    for (const folder of this.folders) folder.dispose();
    this.folders.length = 0;
  }
}
