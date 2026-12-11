import gsap from "gsap";
import type { FolderApi } from "tweakpane";
import Experience from "../Experience/Experience";
import type { GamePhase } from "../Game/Game";
import type Senses from "../Game/Senses/Senses";
import type SenseCover from "../Game/Senses/SenseCover";
import EventEmitter from "../Utils/EventEmitter";
import type Time from "../Utils/Time";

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

const SCREAMER_PATHS = [
  "/images/senses/screamer-1.svg",
  "/images/senses/screamer-2.svg",
  "/images/senses/screamer-3.svg",
];

const VISIBLE_PHASES: readonly GamePhase[] = ["playing", "paused", "dying"];

const HOLD_BATCH = 8;

export default class SensesOverlay extends EventEmitter<{
  screamerEnd: void;
}> {
  public readonly settings = {
    trembleBelow: 0.3,
    flashFadeIn: 1,
    flashDuration: 0.15,
    afterimageOpacity: 0.45,
    afterimageMin: 2,
    afterimageMax: 5,
    calmFade: 0.5,
    holdIntervalMin: 0.5,
    holdIntervalMax: 1.4,
    holdGapChance: 0.3,
    holdRamp: 0,
    holdJitter: 20,
    breathingStrength: 0.55,
    breathingCalmRate: 0.25,
    breathingPanicRate: 1.1,
    madnessStrength: 0.9,
    madnessFlickerFrom: 0.7,
    shake: 6,
  };

  private senses: Senses;
  private time: Time;
  private canvas: HTMLCanvasElement;
  private root: HTMLElement;
  private breathingVignette: HTMLElement;
  private madnessVignette: HTMLElement;
  private screamersContainer: HTMLElement;
  private flashes: HTMLImageElement[] = [];
  private afterimages: HTMLImageElement[] = [];
  private views: Record<SenseName, SenseView>;

  private screamerTimeline: gsap.core.Timeline | null = null;
  private holdTimeline: gsap.core.Timeline | null = null;
  private holdIntensity = 0;
  private holdElapsed = 0;
  private lastScreamer = -1;
  private breathingPhase = 0;
  private breathingAmplitude = 0;
  private breathingOpacity = -1;
  private madnessOpacity = -1;

  private unsubscribers: (() => void)[] = [];
  private debugFolder: FolderApi | null = null;

  constructor(senses: Senses) {
    super();
    const experience = new Experience();
    this.senses = senses;
    this.time = experience.time;
    this.canvas = experience.canvas;

    this.root = this.getElement("senses-overlay");
    this.breathingVignette = this.getElement("senses-breathing");
    this.madnessVignette = this.getElement("senses-madness");
    this.screamersContainer = this.getElement("senses-screamers");
    this.views = {
      ears: this.createView("ears", senses.ears.cover),
      mouth: this.createView("mouth", senses.mouth.cover),
      eyes: this.createView("eyes", senses.eyes.cover),
    };

    this.setScreamers();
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

  private setScreamers(): void {
    for (const path of SCREAMER_PATHS) {
      this.flashes.push(this.createScreamerImage(path, "screamer"));
      this.afterimages.push(
        this.createScreamerImage(path, "screamer screamer--afterimage")
      );
    }
  }

  private createScreamerImage(path: string, className: string) {
    const image = document.createElement("img");
    image.src = path;
    image.alt = "";
    image.decoding = "async";
    image.className = className;
    this.screamersContainer.appendChild(image);

    return image;
  }

  private setListeners(experience: Experience): void {
    this.unsubscribers.push(
      this.senses.eyes.on("screamer", ({ intensity }) =>
        this.playScreamer(intensity)
      ),
      this.senses.eyes.on("calmed", () => this.releaseHold()),
      this.senses.ears.on("screamStart", () => this.setShaking(true)),
      this.senses.ears.on("screamEnd", () => this.setShaking(false)),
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
    this.debugFolder.addBinding(s, "afterimageOpacity", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "afterimageMin", { min: 0, max: 10 });
    this.debugFolder.addBinding(s, "afterimageMax", { min: 0, max: 10 });
    this.debugFolder.addBinding(s, "calmFade", { min: 0.05, max: 3 });
    this.debugFolder.addBinding(s, "holdIntervalMin", { min: 0.1, max: 3 });
    this.debugFolder.addBinding(s, "holdIntervalMax", { min: 0.1, max: 3 });
    this.debugFolder.addBinding(s, "holdGapChance", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "holdRamp", { min: 0, max: 10 });
    this.debugFolder.addBinding(s, "holdJitter", { min: 0, max: 100 });
    this.debugFolder.addBinding(s, "breathingStrength", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "breathingCalmRate", { min: 0, max: 2 });
    this.debugFolder.addBinding(s, "breathingPanicRate", { min: 0, max: 3 });
    this.debugFolder.addBinding(s, "madnessStrength", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "madnessFlickerFrom", { min: 0, max: 1 });
    this.debugFolder
      .addBinding(s, "shake", { min: 0, max: 30 })
      .on("change", () => this.applyShakeAmplitude());
  }

  private onPhase(phase: GamePhase): void {
    const visible = VISIBLE_PHASES.includes(phase);
    this.root.classList.toggle("is-visible", visible);
    // A held screamer loops until calmed: don't leave it running behind the title or victory
    if (!visible) this.clearScreamers();
    if (phase !== "playing" && phase !== "paused") this.setShaking(false);
  }

  private setShaking(shaking: boolean): void {
    this.applyShakeAmplitude();
    this.canvas.classList.toggle("is-shaking", shaking);
  }

  private applyShakeAmplitude(): void {
    this.canvas.style.setProperty("--shake", `${this.settings.shake}px`);
  }

  private playScreamer(intensity: number): void {
    const s = this.settings;
    const madness = this.senses.eyes.madness;
    const index = this.pickScreamer();
    const flash = this.flashes[index];
    const afterimage = this.afterimages[index];

    this.clearScreamers();

    const timeline = gsap.timeline({ onComplete: this.onScreamerEnd });
    let time = 0;

    timeline
      .set(flash, { opacity: 0, scale: 1.04 }, time)
      .to(
        flash,
        { opacity: intensity, duration: s.flashFadeIn, ease: "sine.inOut" },
        time
      )
      .to(
        flash,
        {
          scale: 1.12,
          duration: s.flashFadeIn + s.flashDuration,
          ease: "none",
        },
        time
      );
    time += s.flashFadeIn;

    timeline
      .set(flash, { opacity: 0 }, time + s.flashDuration)
      .set(
        afterimage,
        { opacity: intensity * s.afterimageOpacity },
        time + s.flashDuration
      )
      .to(
        afterimage,
        {
          opacity: 0,
          duration:
            s.afterimageMin + (s.afterimageMax - s.afterimageMin) * madness,
          ease: "power2.in",
        },
        time + s.flashDuration
      );

    // Seen with open eyes, it starts a panic: images keep cycling until the eyes are covered
    if (!this.senses.eyes.cover.covered)
      timeline.addPause(time + s.flashDuration, () =>
        this.startHold(intensity)
      );

    this.screamerTimeline = timeline;
  }

  private startHold(intensity: number): void {
    // Calmed during the fade-in (eyes covered, even briefly): nothing would release the hold
    const eyes = this.senses.eyes;
    if (!eyes.panicking && !eyes.mad) {
      this.fadeOutScreamer();
      return;
    }

    this.holdIntensity = intensity;
    this.holdElapsed = 0;
    this.playHoldBatch();
  }

  // Random batches chained on completion, so the cycle never settles into a rhythm
  private playHoldBatch = (): void => {
    const s = this.settings;
    const random = gsap.utils.random;
    const hold = gsap.timeline({ onComplete: this.playHoldBatch });
    let time = 0;
    for (let i = 0; i < HOLD_BATCH; i++) {
      const duration = random(s.holdIntervalMin, s.holdIntervalMax);
      if (Math.random() < s.holdGapChance) {
        time += duration;
        continue;
      }

      // Thoughts creep in: the images grow stronger over the first holdRamp seconds
      const ramp =
        s.holdRamp > 0
          ? Math.min(1, (this.holdElapsed + time) / s.holdRamp)
          : 1;
      const flash = this.flashes[this.pickScreamer()];
      const scale = random(0.98, 1.1);
      const half = duration / 2;
      hold
        .set(
          flash,
          {
            opacity: 0,
            scale,
            x: random(-s.holdJitter, s.holdJitter),
            y: random(-s.holdJitter, s.holdJitter),
          },
          time
        )
        .to(
          flash,
          {
            opacity: this.holdIntensity * random(0.6, 1) * Math.max(0.15, ramp),
            duration: half,
            ease: "sine.inOut",
          },
          time
        )
        .to(
          flash,
          { scale: scale + random(-0.04, 0.12), duration, ease: "none" },
          time
        )
        .to(
          flash,
          { opacity: 0, duration: half, ease: "sine.inOut" },
          time + half
        );
      time += duration;
    }
    hold.set({}, {}, time);
    this.holdElapsed += time;
    this.holdTimeline = hold;
  };

  private releaseHold(): void {
    if (!this.holdTimeline) return;

    this.holdTimeline.kill();
    this.holdTimeline = null;
    this.fadeOutScreamer();
  }

  // Covering the eyes chases the thoughts away quickly instead of letting the afterimage linger
  private fadeOutScreamer(): void {
    this.screamerTimeline?.kill();
    this.screamerTimeline = gsap
      .timeline({ onComplete: this.onScreamerEnd })
      .to([...this.flashes, ...this.afterimages], {
        opacity: 0,
        duration: this.settings.calmFade,
        ease: "power1.out",
      })
      .set(this.flashes, { scale: 1, x: 0, y: 0 });
  }

  private onScreamerEnd = (): void => {
    this.screamerTimeline = null;
    this.trigger("screamerEnd");
  };

  private pickScreamer(): number {
    const count = this.flashes.length;
    let index = Math.floor(Math.random() * count);
    if (count > 1 && index === this.lastScreamer) index = (index + 1) % count;
    this.lastScreamer = index;

    return index;
  }

  private clearScreamers(): void {
    this.screamerTimeline?.kill();
    this.screamerTimeline = null;
    this.holdTimeline?.kill();
    this.holdTimeline = null;
    gsap.set(this.flashes, { opacity: 0, scale: 1, x: 0, y: 0 });
    gsap.set(this.afterimages, { opacity: 0 });
  }

  public update(): void {
    this.updateSense(this.views.ears);
    this.updateSense(this.views.mouth);
    this.updateSense(this.views.eyes);
    this.updateBreathing();
    this.updateMadness();
  }

  private updateSense(view: SenseView): void {
    const { cover } = view;
    const trembling =
      cover.covered && cover.reserve < this.settings.trembleBelow;

    if (view.covered !== cover.covered) {
      view.covered = cover.covered;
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
    this.clearScreamers();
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
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.clearScreamers();
    this.setShaking(false);
    for (const image of [...this.flashes, ...this.afterimages]) image.remove();
    this.debugFolder?.dispose();
  }
}
