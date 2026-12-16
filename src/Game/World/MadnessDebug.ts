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
    progression.addBinding(eyes, "hauntDuration", { min: 1, max: 15 });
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

    const flash = folder.addFolder({
      title: "Flash & Afterimages",
      expanded: false,
    });
    flash.addBinding(overlay, "flashFadeIn", { min: 0, max: 3 });
    flash.addBinding(overlay, "flashDuration", { min: 0.02, max: 1 });
    flash.addBinding(overlay, "flashDarkness", { min: 0, max: 1 });
    flash.addBinding(overlay, "thoughtOpacity", { min: 0, max: 1 });
    flash.addBinding(overlay, "thoughtDuration", { min: 0.1, max: 5 });
    flash.addBinding(overlay, "thoughtIntervalStart", { min: 0.2, max: 10 });
    flash.addBinding(overlay, "thoughtIntervalEnd", { min: 0.2, max: 10 });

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
