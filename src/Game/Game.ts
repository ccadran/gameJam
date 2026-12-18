import { Axis } from "axis-api";
import gsap from "gsap";
import type { FolderApi } from "tweakpane";
import Experience from "../Experience/Experience";
import type AudioManager from "../Audio/AudioManager";
import type Renderer from "../Experience/Renderer";
import EventEmitter from "../Utils/EventEmitter";
import Eyelids from "../UI/Eyelids";
import LoadingScreen from "../UI/LoadingScreen";
import ObjectiveBanner from "../UI/ObjectiveBanner";
import Screens from "../UI/Screens";
import TitleMenu from "../UI/TitleMenu";
import preloadPage from "../UI/preloadPage";
import World from "./World/World";
import WakeUpSequence from "./Sequences/WakeUpSequence";
import DeathSequence from "./Sequences/DeathSequence";
import CaptureSequence from "./Sequences/CaptureSequence";
import type Time from "../Utils/Time";

export type GamePhase =
  "loading" | "title" | "wakeUp" | "playing" | "paused" | "dying";

export type DeathCause = "caught" | "madness" | "corridor";

const TITLE_FADE_IN = 2;
const TITLE_FADE_OUT = 1.4;
// How much of the loading thread each step draws: the files, then the warm-up
const LOADED_FILES = 0.8;
const BUILT_WORLD = 0.85;
const PRELOADED_PAGE = 0.9;

export default class Game extends EventEmitter<{
  phase: { from: GamePhase; to: GamePhase };
  death: { cause: DeathCause };
}> {
  public phase: GamePhase = "loading";

  private audio: AudioManager;
  private renderer: Renderer;
  private loading = new LoadingScreen();
  private screens = new Screens();
  private world: World | null = null;
  private wakeUp: WakeUpSequence | null = null;
  private death: DeathSequence | null = null;
  private capture: CaptureSequence | null = null;
  private time: Time;
  private leavingTitle = false;
  private objective: ObjectiveBanner;
  // Only the run started from the title shows the objective, not the retries after a death
  private objectivePending = false;
  private titleMenu: TitleMenu;
  // The X that cancels the exit overlay also reaches the input on the next frame: it must not
  // confirm the selected title menu item
  private skipTitleInput = false;
  private unsubscribeReady: () => void;
  private unsubscribeProgress: () => void;
  private unsubscribeMenuSelect: () => void;
  private unsubscribeMenuNavigate: () => void;
  private debugFolder: FolderApi | null = null;
  private exitOverlayOpen = false;

  constructor() {
    super();
    const experience = new Experience();
    this.time = experience.time;
    this.audio = experience.audio;
    this.renderer = experience.renderer;
    this.titleMenu = new TitleMenu();
    this.objective = new ObjectiveBanner();
    this.unsubscribeMenuSelect = this.titleMenu.on("selected", () =>
      this.audio.play("menuHover")
    );
    this.unsubscribeMenuNavigate = this.titleMenu.on("navigated", () =>
      this.audio.play("clickUi")
    );
    this.screens.setVeil(1);
    this.setExitOverlay();

    this.unsubscribeProgress = experience.resources.on("progress", (share) =>
      this.loading.setProgress(share * LOADED_FILES)
    );
    this.unsubscribeReady = experience.resources.on("ready", () => {
      void this.prepare();
    });
  }

  // Once the files are in: build the world and warm everything up behind the loading screen,
  // so the title and the first run don't hitch, then fade the loader out into the title. A
  // failed warm-up step still ends on the title rather than on the loader
  private async prepare(): Promise<void> {
    this.renderer.enabled = false;
    // Building the world blocks for a moment: let a frame of the loader paint first
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => setTimeout(resolve))
    );
    const world = new World();
    this.world = world;
    const wakeUpMarker = world.house.getMarker("SPAWN_wakeup");
    const wakeUpDoor: unknown = wakeUpMarker.userData.door;
    this.wakeUp = new WakeUpSequence(
      world.house,
      world.doors.get(typeof wakeUpDoor === "string" ? wakeUpDoor : "bedroom"),
      this.screens,
      new Eyelids()
    );
    this.death = new DeathSequence(this.screens);
    this.capture = new CaptureSequence(world.nanny, world.player, this.screens);
    this.setDebug();
    try {
      this.loading.setProgress(BUILT_WORLD);
      await preloadPage();
      this.loading.setProgress(PRELOADED_PAGE);
      world.stageTitle();
      await this.renderer.warmUp();
    } catch (error) {
      console.error("Warm-up failed", error);
    }
    this.renderer.enabled = true;
    await this.loading.finish();
    this.showTitle();
  }

  private setExitOverlay(): void {
    Axis.registerKeys("Enter", "a", 2);
    Axis.registerKeys("Backspace", "x", 2);
    Axis.addEventListener("exit:attempted", this.onExitAttempted);
    Axis.addEventListener("exit:canceled", this.onExitCanceled);
  }

  // The cabinet's exit overlay can open during any phase: freezing gsap holds
  // the wake-up and death sequences too, not only gameplay.
  private onExitAttempted = (): void => {
    this.exitOverlayOpen = true;
    gsap.globalTimeline.pause();
    this.pause();
  };

  private onExitCanceled = (): void => {
    this.exitOverlayOpen = false;
    // Only the title reads the press on its next frame; in play the flag would stay up until the
    // next title and eat its first frame
    if (this.phase === "title") this.skipTitleInput = true;
    gsap.globalTimeline.resume();
    this.resume();
  };

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui || !this.wakeUp || !this.death || !this.capture) return;

    this.debugFolder = ui.addFolder({ title: "Game", expanded: false });
    this.debugFolder.addBinding(this, "phase", { readonly: true });
    this.debugFolder
      .addButton({ title: "kill (caught)" })
      .on("click", () => this.kill("caught"));
    this.debugFolder
      .addButton({ title: "kill (madness)" })
      .on("click", () => this.kill("madness"));

    const wakeUp = this.debugFolder.addFolder({ title: "Wake-up" });
    const w = this.wakeUp.settings;
    wakeUp.addBinding(w, "headHeight", { min: 0, max: 1 });
    wakeUp.addBinding(w, "eyesClosed", { min: 0, max: 3 });
    wakeUp.addBinding(w, "eyesDuration", { min: 0.5, max: 6 });
    wakeUp.addBinding(w, "blur", { min: 0, max: 30 });
    wakeUp.addBinding(w, "blurDuration", { min: 0.1, max: 8 });
    wakeUp.addBinding(w, "doorDelay", { min: 0, max: 5 });
    wakeUp.addBinding(w, "doorDuration", { min: 0.1, max: 4 });
    wakeUp.addBinding(w, "getUpDuration", { min: 0.1, max: 4 });

    const title = this.debugFolder.addFolder({ title: "Title intro" });
    const intro = this.titleMenu.introSettings;
    title.addBinding(intro, "delay", { min: -3, max: 3, step: 0.05 });
    title.addBinding(intro, "logo", { min: 0.05, max: 4, step: 0.05 });
    title.addBinding(intro, "itemsAt", {
      label: "items at",
      min: -4,
      max: 4,
      step: 0.05,
    });
    title.addBinding(intro, "item", { min: 0.05, max: 3, step: 0.05 });
    title.addBinding(intro, "stagger", { min: -1, max: 1, step: 0.02 });
    title.addBinding(intro, "reveal", {
      label: "halo + needle",
      min: -3,
      max: 3,
      step: 0.05,
    });
    const replay = (): void => {
      if (this.phase !== "title" || this.leavingTitle) return;
      this.titleMenu.reset();
      this.titleMenu.enter();
    };
    title.addButton({ title: "replay" }).on("click", replay);
    // A slider is only read when the sequence starts: replay on release
    title.on("change", (event) => {
      if (event.last) replay();
    });

    const death = this.debugFolder.addFolder({ title: "Death" });
    const d = this.death.settings;
    death.addBinding(d, "duration", { min: 0.1, max: 4 });
    death.addBinding(d, "drop", { min: 0, max: 1 });
    death.addBinding(d, "pitch", { min: -90, max: 90 });
    death.addBinding(d, "roll", { min: -90, max: 90 });
    death.addBinding(d, "fadeOut", { min: 0.1, max: 4 });

    this.capture.setDebug(
      this.debugFolder.addFolder({ title: "Death by the nanny" })
    );
  }

  private setPhase(phase: GamePhase): void {
    const from = this.phase;
    this.phase = phase;
    this.debugFolder?.refresh();
    this.trigger("phase", { from, to: phase });
  }

  private showTitle(): void {
    this.screens.setVeil(1);
    this.world?.stageTitle();
    this.titleMenu.reset();
    this.screens.show("title");
    this.titleMenu.enter();
    this.screens.fade(0, TITLE_FADE_IN);
    this.setPhase("title");
  }

  // Play: the logo and the menu dissolve while the living room fades to black, then the usual
  // wake-up
  private startRun(): void {
    this.leavingTitle = true;
    this.objectivePending = true;
    this.audio.play("menuPlay");
    this.titleMenu.dissolve(TITLE_FADE_OUT);
    this.screens.fade(1, TITLE_FADE_OUT).eventCallback("onComplete", () => {
      this.screens.show(null);
      this.playWakeUp();
    });
  }

  private playWakeUp(): void {
    const { world, wakeUp } = this;
    if (!world || !wakeUp) return;

    this.leavingTitle = false;
    this.reset();
    world.player.enabled = false;
    this.setPhase("wakeUp");
    wakeUp.play(() => {
      const { player } = world;
      player.setPose(player.position.add(wakeUp.arrivalShift), player.yaw);
      player.enabled = true;
      this.setPhase("playing");
      if (this.objectivePending) {
        this.objectivePending = false;
        this.objective.show();
      }
    });
  }

  public kill(cause: DeathCause): void {
    if (this.phase !== "playing" || !this.world || !this.death) return;

    this.world.player.enabled = false;
    this.setPhase("dying");
    this.trigger("death", { cause });

    // Stay in the dark until the capture sound is over, so it is heard alone
    const hold = this.audio.getDuration("capture") ?? 0;
    if (cause === "caught" && this.capture) {
      this.capture.play(() => this.playWakeUp(), hold);
    } else {
      this.death.play(() => this.playWakeUp(), hold);
    }
  }

  public pause(): void {
    if (this.phase !== "playing") return;

    this.setPhase("paused");
  }

  public resume(): void {
    if (this.phase !== "paused") return;

    this.setPhase("playing");
  }

  public reset(): void {
    this.capture?.stop();
    this.objective.hide();
    this.world?.reset();
  }

  public update(): void {
    if (this.exitOverlayOpen) return;

    switch (this.phase) {
      case "title":
        if (this.skipTitleInput) this.skipTitleInput = false;
        else if (!this.leavingTitle && this.titleMenu.update() === "play") {
          this.startRun();
        }
        break;
      case "playing":
        this.world?.update();
        break;
      case "dying":
        this.capture?.update(this.time.delta);
        break;
    }
    this.world?.updateView();
  }

  public destroy(): void {
    this.unsubscribeReady();
    this.unsubscribeProgress();
    this.loading.destroy();
    Axis.removeEventListener("exit:attempted", this.onExitAttempted);
    Axis.removeEventListener("exit:canceled", this.onExitCanceled);
    this.wakeUp?.stop();
    this.death?.stop();
    this.capture?.stop();
    this.screens.destroy();
    this.unsubscribeMenuSelect();
    this.unsubscribeMenuNavigate();
    this.titleMenu.destroy();
    this.objective.destroy();
    this.debugFolder?.dispose();
    this.world?.destroy();
    this.world = null;
  }
}
