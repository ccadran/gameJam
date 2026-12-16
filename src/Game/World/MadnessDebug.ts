import type { FolderApi } from "tweakpane";
import type Experience from "../../Experience/Experience";
import type World from "./World";

export default class MadnessDebug {
  private folder: FolderApi | null = null;

  constructor(experience: Experience, world: World) {
    const ui = experience.debug.ui;
    if (!ui) return;

    const eyes = world.senses.eyes;
    const overlay = world.sensesOverlay.settings;
    const vision = experience.renderer.dollVision;
    const sample = { level: 0.55 };

    const folder = ui.addFolder({
      title: "Madness / Screamer",
      expanded: true,
      index: 0,
    });
    this.folder = folder;
    folder.addBinding(world.nanny, "frozen", { label: "Freeze nanny" });
    folder.addButton({ title: "Trigger screamer" }).on("click", () => {
      if (experience.game.phase === "playing" && eyes.enabled)
        eyes.triggerScreamer();
    });
    folder.addBinding(sample, "level", {
      min: 0,
      max: 0.99,
      label: "Test level",
    });
    folder.addButton({ title: "Set madness" }).on("click", () => {
      if (experience.game.phase !== "playing") return;
      eyes.madness = sample.level;
      eyes.recoveryElapsed = 0;
    });
    folder.addBinding(eyes, "madness", { readonly: true });
    folder.addBinding(eyes, "nextScreamerIn", {
      readonly: true,
      label: "Next flash (s)",
    });
    folder.addBinding(eyes, "recoveryElapsed", {
      readonly: true,
      label: "Eyes covered (s)",
    });

    const progression = folder.addFolder({
      title: "Progression",
      expanded: false,
    });
    progression.addBinding(eyes, "recoveryDuration", {
      label: "Recovery (s)",
      min: 0.5,
      max: 15,
    });
    progression.addBinding(eyes, "hauntDuration", { min: 0.2, max: 15 });
    progression.addBinding(eyes, "hauntPenalty", { min: 0, max: 1 });
    progression.addBinding(eyes, "minInterval", { min: 1, max: 60 });
    progression.addBinding(eyes, "maxInterval", { min: 1, max: 120 });
    eyes.growthRates.forEach((_, index) =>
      progression.addBinding(eyes.growthRates, index, {
        label: `Growth stage ${index + 1}`,
        min: 0,
        max: 0.1,
      })
    );

    const preflashes = folder.addFolder({
      title: "Preflashes",
      expanded: false,
    });
    const timing = eyes.preflashTiming;
    const look = world.sensesOverlay.preflashLook;
    preflashes.addBinding(timing, "enabled", {
      label: "Enable two preflashes",
    });
    preflashes.addBinding(timing, "duration", {
      label: "Duration (s)",
      min: 0.04,
      max: 1,
      step: 0.01,
    });
    preflashes.addBinding(timing, "betweenMin", {
      label: "Between min (s)",
      min: 0.05,
      max: 2,
      step: 0.01,
    });
    preflashes.addBinding(timing, "betweenMax", {
      label: "Between max (s)",
      min: 0.05,
      max: 2,
      step: 0.01,
    });
    preflashes.addBinding(timing, "beforeMin", {
      label: "Before screamer min (s)",
      min: 0.05,
      max: 3,
      step: 0.01,
    });
    preflashes.addBinding(timing, "beforeMax", {
      label: "Before screamer max (s)",
      min: 0.05,
      max: 3,
      step: 0.01,
    });
    preflashes.addBinding(look, "opacity", { min: 0, max: 1, step: 0.01 });
    preflashes.addBinding(look, "fadeIn", {
      label: "Fade in (s)",
      min: 0.02,
      max: 0.5,
      step: 0.01,
    });
    preflashes.addBinding(look, "minSize", {
      label: "Min size (% short side)",
      min: 5,
      max: 100,
      step: 1,
    });
    preflashes.addBinding(look, "maxSize", {
      label: "Max size (% short side)",
      min: 5,
      max: 100,
      step: 1,
    });
    preflashes.addBinding(look, "placement", {
      options: {
        "All edges": "all",
        "Left and right": "sides",
        "Top and bottom": "topBottom",
        Left: "left",
        Right: "right",
        Top: "top",
        Bottom: "bottom",
      },
    });
    preflashes.addBinding(look, "edgeDepth", {
      label: "Edge strip depth (%)",
      min: 18,
      max: 80,
      step: 1,
    });
    preflashes.addBinding(look, "minDistance", {
      label: "Min distance between (%)",
      min: 0,
      max: 100,
      step: 1,
    });
    preflashes.addBinding(look, "margin", {
      label: "Screen margin (%)",
      min: 0,
      max: 10,
      step: 0.5,
    });

    const flash = folder.addFolder({
      title: "Flash & Afterimages",
      expanded: false,
    });
    flash.addBinding(overlay, "flashFadeIn", { min: 0, max: 3 });
    flash.addBinding(overlay, "flashDuration", { min: 0.02, max: 1 });
    flash.addBinding(overlay, "flashFadeOut", { min: 0, max: 1 });
    flash.addBinding(overlay, "ghostFadeOut", { min: 0.05, max: 0.8 });
    flash.addBinding(overlay, "flashDarkness", { min: 0, max: 1 });

    const sound = folder.addFolder({ title: "Sound", expanded: false });
    const audio = world.gameAudio.settings;
    sound.addBinding(audio, "warningDelay", {
      label: "start after 1st preflash (s)",
      min: 0,
      max: 2,
    });
    sound.addBinding(audio, "warningRamp", {
      label: "fade in (s)",
      min: 0.05,
      max: 2,
    });
    sound.addBinding(audio, "warningStartVolume", {
      label: "fade in from",
      min: 0,
      max: 1,
    });
    sound.addBinding(audio, "warningPeak", {
      label: "level until screamer",
      min: 0,
      max: 1,
      step: 0.01,
    });
    sound.addBinding(audio, "thoughtsStartVolume", {
      label: "level at screamer",
      min: 0,
      max: 1,
      step: 0.01,
    });
    sound.addBinding(audio, "thoughtsCoverFade", {
      label: "fade out (s)",
      min: 0,
      max: 5,
    });

    const effects = folder.addFolder({ title: "Vision", expanded: false });
    effects.addBinding(vision, "edgeIntensity", { min: 0, max: 2 });
    effects.addBinding(vision.trailSettings, "maxDamp", { min: 0, max: 0.999 });
    effects.addBinding(vision.trailSettings, "curve", { min: 0.1, max: 1 });
    effects.addBinding(overlay, "madnessStrength", { min: 0, max: 1 });
    effects.addBinding(overlay, "madnessFlickerFrom", { min: 0, max: 1 });
    world.player.addSwayDebug(effects);
  }

  public destroy(): void {
    this.folder?.dispose();
  }
}
