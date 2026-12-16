import gsap from "gsap";
import { MathUtils } from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../Experience/Experience";
import type { GamePhase } from "../Game/Game";
import type Senses from "../Game/Senses/Senses";
import type SenseCover from "../Game/Senses/SenseCover";
import EventEmitter from "../Utils/EventEmitter";
import type Sizes from "../Utils/Sizes";
import type Time from "../Utils/Time";
import EyeCoverOverlay from "./EyeCoverOverlay";

type SenseName = "ears" | "mouth" | "eyes";

interface SenseView {
  cover: SenseCover;
  hands: HTMLElement;
  icon: HTMLElement;
  fill: HTMLElement;
  covered: boolean;
  exhausted: boolean;
  trembling: boolean;
  reserve: number;
}

const SCREAMER_ATLAS = "/images/senses/nanny-screamer.webp";
const SCREAMER_COLUMNS = 4;
const SCREAMER_LAST_FRAME = 15;
const THOUGHT_FRAME = 10;
const SCREAMER_FRAMES = Array.from(
  { length: SCREAMER_LAST_FRAME + 1 },
  (_, frame) => {
    const x = (frame % SCREAMER_COLUMNS) * -25;
    const y = Math.floor(frame / SCREAMER_COLUMNS) * -25;
    return `translate(${x}%, ${y}%)`;
  }
);

const PREFLASH_EDGES = {
  all: ["left", "right", "top", "bottom"],
  sides: ["left", "right"],
  topBottom: ["top", "bottom"],
  left: ["left"],
  right: ["right"],
  top: ["top"],
  bottom: ["bottom"],
} as const;

const PREFLASH_ATTEMPTS = 12;

const VISIBLE_PHASES: readonly GamePhase[] = ["playing", "paused", "dying"];

export default class SensesOverlay extends EventEmitter<{
  screamerEnd: void;
}> {
  public readonly settings = {
    trembleBelow: 0.3,
    flashFadeIn: 0.1,
    flashDuration: 0.8,
    flashFadeOut: 0.15,
    flashDarkness: 0.2,
    screamerBrightness: 0.6,
    ghostOpacity: 0.4,
    ghostDelay: 0.12,
    ghostDrift: 4,
    breathingStrength: 0.55,
    breathingCalmRate: 0.25,
    breathingPanicRate: 1.1,
    madnessStrength: 0.9,
    madnessFlickerFrom: 0.7,
    shake: 6,
    // A still from the screamer returns during the haunt and fades when the haunt ends.
    thoughtOpacity: 0.55,
    thoughtIntervalStart: 0.8,
    thoughtIntervalEnd: 0.5,
    thoughtDuration: 1.2,
  };

  public readonly preflashLook = {
    opacity: 0.15,
    fadeIn: 0.2,
    minSize: 40,
    maxSize: 65,
    placement: "all" as keyof typeof PREFLASH_EDGES,
    edgeDepth: 60,
    margin: 2.5,
    minDistance: 50,
  };

  private senses: Senses;
  private time: Time;
  private sizes: Sizes;
  private canvas: HTMLCanvasElement;
  private root: HTMLElement;
  private breathingVignette: HTMLElement;
  private madnessVignette: HTMLElement;
  private flashBackdrop: HTMLElement;
  private flash: HTMLElement;
  private preflash: HTMLElement;
  private flashImage: HTMLImageElement;
  private flashPose = { frame: 0 };
  private ghost: HTMLElement;
  private ghostImage: HTMLImageElement;
  private ghostPose = { frame: 0 };
  private thought: HTMLElement;
  private eyeCover: EyeCoverOverlay;
  private views: Record<SenseName, SenseView>;

  private screamerTimeline: gsap.core.Timeline | null = null;
  private preflashTween: gsap.core.Timeline | null = null;
  private lastPreflash: { x: number; y: number } | null = null;
  private breathingPhase = 0;
  private breathingAmplitude = 0;
  private breathingOpacity = -1;
  private madnessOpacity = -1;
  private thoughtTimer = 0;
  private thoughtPulse = 0;
  private thoughtOpacity = -1;
  private wasHaunted = false;
  // The haunt level of the running thought, kept when the haunt ends so its image fades out
  private thoughtHaunt = 0;

  private unsubscribers: (() => void)[] = [];
  private debugFolder: FolderApi | null = null;

  constructor(senses: Senses) {
    super();
    const experience = new Experience();
    this.senses = senses;
    this.time = experience.time;
    this.sizes = experience.sizes;
    this.canvas = experience.canvas;

    this.root = this.getElement("senses-overlay");
    this.applyScreamerBrightness();
    this.breathingVignette = this.getElement("senses-breathing");
    this.madnessVignette = this.getElement("senses-madness");
    const screamers = this.getElement("senses-screamers");
    this.flashBackdrop = document.createElement("div");
    this.flashBackdrop.className = "screamer-backdrop";
    const flash = this.createScreamerSprite();
    const ghost = this.createScreamerSprite();
    const preflash = this.createScreamerSprite();
    const thought = this.createScreamerSprite();
    this.preflash = preflash.frame;
    this.preflash.classList.add("screamer--preflash");
    this.preflash.hidden = true;
    preflash.image.style.transform = SCREAMER_FRAMES[THOUGHT_FRAME];
    this.ghost = ghost.frame;
    this.ghostImage = ghost.image;
    this.flash = flash.frame;
    this.flashImage = flash.image;
    this.thought = thought.frame;
    thought.image.style.transform = SCREAMER_FRAMES[THOUGHT_FRAME];
    screamers.append(
      this.flashBackdrop,
      this.preflash,
      this.ghost,
      this.flash,
      this.thought
    );
    this.views = {
      ears: this.createView("ears", senses.ears.cover),
      mouth: this.createView("mouth", senses.mouth.cover),
      eyes: this.createView("eyes", senses.eyes.cover),
    };

    this.eyeCover = new EyeCoverOverlay(this.views.eyes.hands);
    this.setListeners(experience);
    this.setDebug();
    this.reset();
  }

  private getElement(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Element "#${id}" not found`);

    return element;
  }

  private createView(name: SenseName, cover: SenseCover): SenseView {
    const icon = this.getElement(`senses-icon-${name}`);
    const fill = icon.querySelector<HTMLElement>(".sense-icon__fill");
    if (!fill) throw new Error(`Fill of "#senses-icon-${name}" not found`);

    return {
      cover,
      hands: this.getElement(`senses-hands-${name}`),
      icon,
      fill,
      covered: false,
      exhausted: false,
      trembling: false,
      reserve: -1,
    };
  }

  private createScreamerSprite() {
    const frame = document.createElement("div");
    frame.className = "screamer";
    const image = document.createElement("img");
    image.src = SCREAMER_ATLAS;
    image.alt = "";
    image.decoding = "async";
    frame.append(image);

    return { frame, image };
  }

  private setListeners(experience: Experience): void {
    this.unsubscribers.push(
      this.senses.eyes.on("preflash", () => this.playPreflash()),
      this.senses.eyes.on("screamer", ({ intensity }) =>
        this.playScreamer(intensity)
      ),
      this.senses.ears.on("screamStart", () => this.setShaking(true)),
      this.senses.ears.on("screamEnd", () => this.setShaking(false)),
      this.sizes.on("resize", () => this.hidePreflash()),
      experience.game.on("phase", ({ to }) => this.onPhase(to))
    );
  }

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui) return;

    const s = this.settings;
    this.debugFolder = ui.addFolder({
      title: "Senses overlay",
      expanded: false,
    });
    this.debugFolder.addBinding(s, "trembleBelow", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "flashFadeIn", { min: 0, max: 3 });
    this.debugFolder.addBinding(s, "flashDuration", { min: 0.02, max: 1 });
    this.debugFolder.addBinding(s, "flashFadeOut", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "breathingStrength", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "breathingCalmRate", { min: 0, max: 2 });
    this.debugFolder.addBinding(s, "breathingPanicRate", { min: 0, max: 3 });
    this.debugFolder.addBinding(s, "madnessStrength", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "madnessFlickerFrom", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "thoughtOpacity", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "thoughtIntervalStart", {
      min: 0.2,
      max: 10,
    });
    this.debugFolder.addBinding(s, "thoughtIntervalEnd", { min: 0.2, max: 10 });
    this.debugFolder.addBinding(s, "thoughtDuration", { min: 0.1, max: 5 });
    this.debugFolder
      .addBinding(s, "screamerBrightness", { min: 0.1, max: 1 })
      .on("change", () => this.applyScreamerBrightness());
    this.debugFolder.addBinding(s, "ghostOpacity", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "ghostDelay", { min: 0, max: 0.4 });
    this.debugFolder.addBinding(s, "ghostDrift", { min: 0, max: 15 });
    this.debugFolder
      .addBinding(s, "shake", { min: 0, max: 30 })
      .on("change", () => this.applyShakeAmplitude());
  }

  private onPhase(phase: GamePhase): void {
    const visible = VISIBLE_PHASES.includes(phase);
    this.root.classList.toggle("is-visible", visible);
    if (!visible) {
      this.clearScreamers();
      this.clearThoughts();
    }
    if (phase !== "playing" && phase !== "paused") {
      this.hidePreflash();
      this.setShaking(false);
    }
  }

  private setShaking(shaking: boolean): void {
    this.applyShakeAmplitude();
    this.canvas.classList.toggle("is-shaking", shaking);
  }

  private applyScreamerBrightness(): void {
    this.root.style.setProperty(
      "--screamer-brightness",
      String(this.settings.screamerBrightness)
    );
  }

  private applyShakeAmplitude(): void {
    this.canvas.style.setProperty("--shake", `${this.settings.shake}px`);
  }

  private playPreflash(): void {
    const look = this.preflashLook;
    const { width, height } = this.sizes;
    const edges = PREFLASH_EDGES[look.placement];
    const shortSide = Math.min(width, height);
    const margin = shortSide * (look.margin / 100);
    const minDistance = shortSide * (look.minDistance / 100);
    let size = 0;
    let x = 0;
    let y = 0;
    let farthest = -1;
    for (let attempt = 0; attempt < PREFLASH_ATTEMPTS; attempt++) {
      const edge = edges[Math.floor(Math.random() * edges.length)];
      const horizontal = edge === "top" || edge === "bottom";
      const depth = (horizontal ? height : width) * (look.edgeDepth / 100);
      // Keep the entire sprite in the chosen edge strip, including in narrow viewports.
      const candidateSize = Math.min(
        (MathUtils.randFloat(look.minSize, look.maxSize) / 100) * shortSide,
        depth - margin
      );
      const inset = margin + candidateSize / 2;
      const along = MathUtils.randFloat(
        inset,
        (horizontal ? width : height) - inset
      );
      const inward = MathUtils.randFloat(inset, depth - candidateSize / 2);
      const candidateX = horizontal
        ? along
        : edge === "left"
          ? inward
          : width - inward;
      const candidateY = horizontal
        ? edge === "top"
          ? inward
          : height - inward
        : along;
      const distance = this.lastPreflash
        ? Math.hypot(
            candidateX - this.lastPreflash.x,
            candidateY - this.lastPreflash.y
          )
        : Infinity;
      if (distance > farthest) {
        farthest = distance;
        size = candidateSize;
        x = candidateX;
        y = candidateY;
      }
      if (distance >= minDistance) break;
    }
    this.lastPreflash = { x, y };
    const eyes = this.senses.eyes;
    const opacity =
      look.opacity * (eyes.cover.covered ? eyes.coveredAttenuation : 1);

    const style = this.preflash.style;
    style.width = `${size}px`;
    style.left = `${x}px`;
    style.top = `${y}px`;
    this.preflashTween?.kill();
    style.opacity = "0";
    this.preflash.hidden = false;
    const total = this.senses.eyes.preflashTiming.duration;
    const fadeIn = Math.min(look.fadeIn, total * 0.5);
    this.preflashTween = gsap
      .timeline({ onComplete: () => this.hidePreflash() })
      .to(this.preflash, { opacity, duration: fadeIn, ease: "sine.out" })
      .to(this.preflash, {
        opacity: 0,
        duration: total - fadeIn,
        ease: "sine.in",
      });
  }

  private hidePreflash(): void {
    this.preflashTween?.kill();
    this.preflashTween = null;
    this.preflash.hidden = true;
  }

  private playScreamer(intensity: number): void {
    const s = this.settings;
    const flash = this.flash;
    const backdrop = this.flashBackdrop;
    const covered = this.senses.eyes.cover.covered;
    const opacity = covered ? intensity : 0.7 + 0.3 * intensity;
    const darkness = s.flashDarkness * (covered ? intensity : 1);
    const duration = s.flashFadeIn + s.flashDuration;
    const moveDuration = Math.min(0.15, s.flashDuration);
    const release = Math.min(0.08, s.flashDuration);
    const fadeOut = Math.min(s.flashFadeOut, s.flashDuration);

    this.clearScreamers();
    this.clearThoughts();
    this.flashPose.frame = 0;
    this.ghostPose.frame = 0;
    this.updateFlashFrame();

    const timeline = gsap.timeline({ onComplete: this.onScreamerEnd });
    timeline
      .set(flash, { opacity: 0, scale: 1.28, yPercent: -14 })
      .to(
        flash,
        {
          opacity,
          scale: 1.72,
          yPercent: -19,
          duration: s.flashFadeIn,
          ease: "power3.out",
        },
        0
      )
      .to(
        backdrop,
        { opacity: darkness, duration: s.flashFadeIn, ease: "power3.out" },
        0
      )
      .to(
        this.flashPose,
        {
          frame: SCREAMER_LAST_FRAME,
          duration: s.flashFadeIn + moveDuration,
          ease: "power2.out",
          onUpdate: this.updateFlashFrame,
        },
        0
      )
      .to(
        flash,
        { scale: 1.82, duration: moveDuration, ease: "power2.out" },
        s.flashFadeIn
      )
      .to(backdrop, { opacity: 0, duration: release }, duration - release)
      .to(
        flash,
        { opacity: 0, duration: fadeOut, ease: "sine.in" },
        duration - fadeOut
      )
      .set(flash, { opacity: 0 }, duration);
    this.addGhost(timeline, opacity, duration, moveDuration, fadeOut);

    this.screamerTimeline = timeline;
  }

  private addGhost(
    timeline: gsap.core.Timeline,
    opacity: number,
    duration: number,
    moveDuration: number,
    fadeOut: number
  ): void {
    const s = this.settings;
    const ghost = this.ghost;
    const delay = Math.min(s.ghostDelay, duration - s.flashFadeIn - fadeOut);
    const drift = s.ghostDrift * (Math.random() < 0.5 ? -1 : 1);
    timeline
      .set(ghost, { opacity: 0, scale: 1.28, yPercent: -14, xPercent: 0 }, 0)
      .to(
        ghost,
        {
          opacity: opacity * s.ghostOpacity,
          scale: 1.72,
          yPercent: -19,
          duration: s.flashFadeIn,
          ease: "power3.out",
        },
        delay
      )
      .to(
        this.ghostPose,
        {
          frame: SCREAMER_LAST_FRAME,
          duration: s.flashFadeIn + moveDuration,
          ease: "power2.out",
          onUpdate: this.updateGhostFrame,
        },
        delay
      )
      .to(
        ghost,
        { scale: 1.82, duration: moveDuration, ease: "power2.out" },
        delay + s.flashFadeIn
      )
      .to(
        ghost,
        { xPercent: drift, duration: duration - delay, ease: "none" },
        delay
      )
      .to(
        ghost,
        { opacity: 0, duration: fadeOut, ease: "sine.in" },
        duration - fadeOut
      )
      .set(ghost, { opacity: 0 }, duration);
  }

  private onScreamerEnd = (): void => {
    this.screamerTimeline = null;
    this.trigger("screamerEnd");
  };

  private updateGhostFrame = (): void => {
    this.ghostImage.style.transform =
      SCREAMER_FRAMES[Math.round(this.ghostPose.frame)];
  };

  private updateFlashFrame = (): void => {
    this.flashImage.style.transform =
      SCREAMER_FRAMES[Math.round(this.flashPose.frame)];
  };

  private clearScreamers(): void {
    this.screamerTimeline?.kill();
    this.screamerTimeline = null;
    this.flash.style.opacity = "0";
    this.ghost.style.opacity = "0";
    this.flashBackdrop.style.opacity = "0";
    this.lastPreflash = null;
    this.hidePreflash();
  }

  public update(): void {
    const eyes = this.senses.eyes;
    if (!this.preflash.hidden && !eyes.preflashTiming.enabled) {
      this.hidePreflash();
    }
    this.updateSense(this.views.ears);
    this.updateSense(this.views.mouth);
    this.updateSense(this.views.eyes);
    this.updateBreathing();
    this.updateMadness();
    this.updateThoughts();
  }

  private updateThoughts(): void {
    const s = this.settings;
    const delta = this.time.delta;
    const eyes = this.senses.eyes;

    if (eyes.haunted && !this.wasHaunted)
      this.thoughtTimer = s.thoughtIntervalStart;
    this.wasHaunted = eyes.haunted;
    if (eyes.haunted) this.thoughtHaunt = eyes.haunt;

    if (eyes.haunted && !eyes.cover.covered && !this.screamerTimeline) {
      this.thoughtTimer -= delta;
      if (this.thoughtTimer <= 0) {
        this.thoughtPulse = 1;
        this.thoughtTimer =
          s.thoughtIntervalStart +
          (s.thoughtIntervalEnd - s.thoughtIntervalStart) * eyes.haunt;
      }
    }

    if (this.thoughtPulse === 0 && this.thoughtOpacity === 0) return;
    this.thoughtPulse = Math.max(
      0,
      this.thoughtPulse - delta / s.thoughtDuration
    );
    this.thoughtOpacity = this.writeOpacity(
      this.thought,
      this.thoughtPulse * this.thoughtHaunt * s.thoughtOpacity,
      this.thoughtPulse === 0 ? -1 : this.thoughtOpacity
    );
  }

  private clearThoughts(): void {
    this.thought.style.opacity = "0";
    this.thoughtPulse = 0;
    this.thoughtOpacity = 0;
    this.wasHaunted = false;
    this.thoughtHaunt = 0;
  }

  private updateSense(view: SenseView): void {
    const { cover } = view;
    const trembling =
      cover.covered && cover.reserve < this.settings.trembleBelow;

    if (view.covered !== cover.covered) {
      view.covered = cover.covered;
      if (view === this.views.eyes) {
        this.eyeCover.setCovered(cover.covered, cover.exhausted);
      }
      view.hands.classList.toggle("is-covered", cover.covered);
      view.icon.classList.toggle("is-covered", cover.covered);
    }

    if (view.exhausted !== cover.exhausted) {
      view.exhausted = cover.exhausted;
      view.hands.classList.toggle("is-torn", cover.exhausted);
      view.icon.classList.toggle("is-exhausted", cover.exhausted);
    }

    if (view.trembling !== trembling) {
      view.trembling = trembling;
      view.hands.classList.toggle("is-trembling", trembling);
    }

    if (Math.abs(view.reserve - cover.reserve) > 0.005) {
      view.reserve = cover.reserve;
      view.fill.style.transform = `scaleY(${cover.reserve.toFixed(3)})`;
    }
  }

  private updateBreathing(): void {
    const s = this.settings;
    const delta = this.time.delta;
    const breathing = this.senses.mouth.breathing;

    this.breathingAmplitude +=
      (breathing - this.breathingAmplitude) * Math.min(1, delta * 4);

    const rate =
      s.breathingCalmRate +
      (s.breathingPanicRate - s.breathingCalmRate) * this.breathingAmplitude;
    this.breathingPhase = (this.breathingPhase + delta * rate) % 1;

    const pulse = 0.5 - 0.5 * Math.cos(this.breathingPhase * Math.PI * 2);
    this.breathingOpacity = this.writeOpacity(
      this.breathingVignette,
      this.breathingAmplitude * s.breathingStrength * pulse,
      this.breathingOpacity
    );
  }

  private updateMadness(): void {
    const s = this.settings;
    const madness = this.senses.eyes.madness;
    let opacity = madness * madness * s.madnessStrength;

    if (madness > s.madnessFlickerFrom) {
      const amount =
        (madness - s.madnessFlickerFrom) / (1 - s.madnessFlickerFrom);
      opacity = Math.min(1, opacity + Math.random() * 0.2 * amount);
    }

    this.madnessOpacity = this.writeOpacity(
      this.madnessVignette,
      opacity,
      this.madnessOpacity
    );
  }

  private writeOpacity(
    element: HTMLElement,
    opacity: number,
    previous: number
  ): number {
    if (Math.abs(opacity - previous) < 0.004) return previous;

    element.style.opacity = opacity.toFixed(3);
    return opacity;
  }

  public reset(): void {
    this.eyeCover.reset();
    this.clearScreamers();
    this.clearThoughts();
    this.setShaking(false);

    for (const view of Object.values(this.views)) {
      view.covered = false;
      view.exhausted = false;
      view.trembling = false;
      view.reserve = -1;
      view.hands.classList.remove("is-covered", "is-torn", "is-trembling");
      view.icon.classList.remove("is-covered", "is-exhausted");
    }

    this.breathingPhase = 0;
    this.breathingAmplitude = 0;
    this.breathingOpacity = this.writeOpacity(this.breathingVignette, 0, -1);
    this.madnessOpacity = this.writeOpacity(this.madnessVignette, 0, -1);
    this.update();
  }

  public destroy(): void {
    this.eyeCover.destroy();
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.clearScreamers();
    this.setShaking(false);
    this.flashBackdrop.remove();
    this.preflash.remove();
    this.ghost.remove();
    this.flash.remove();
    this.thought.remove();
    this.debugFolder?.dispose();
  }
}
