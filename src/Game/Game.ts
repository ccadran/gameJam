import { Axis } from "axis-api";
import gsap from "gsap";
import type { FolderApi } from "tweakpane";
import Experience from "../Experience/Experience";
import type AudioManager from "../Audio/AudioManager";
import type Renderer from "../Experience/Renderer";
import type Time from "../Utils/Time";
import RenderScalePanel from "../UI/RenderScalePanel";
import type { InputState } from "../Input/InputState";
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

export type GamePhase =
  "loading" | "title" | "wakeUp" | "playing" | "paused" | "dying" | "victory";

export type DeathCause = "caught" | "madness";

const TITLE_FADE_IN = 2;
const TITLE_FADE_OUT = 1.4;
// How much of the loading thread each step draws: the files, then the warm-up
const LOADED_FILES = 0.8;
const BUILT_WORLD = 0.85;
const PRELOADED_PAGE = 0.9;

export default class Game extends EventEmitter<{
  phase: { from: GamePhase; to: GamePhase };
  death: { cause: DeathCause };
  victory: void;
}> {
  public phase: GamePhase = "loading";

  private input: InputState;
  private audio: AudioManager;
  private renderer: Renderer;
  private time: Time;
  private renderScalePanel: RenderScalePanel;
  private loading = new LoadingScreen();
  private screens = new Screens();
  private world: World | null = null;
  private wakeUp: WakeUpSequence | null = null;
  private death: DeathSequence | null = null;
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
  private performanceTest = false;

  constructor() {
    super();
    const experience = new Experience();
    this.input = experience.input.state;
    this.audio = experience.audio;
    this.renderer = experience.renderer;
    this.time = experience.time;
    this.renderScalePanel = new RenderScalePanel(experience.sizes);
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
    this.renderScalePanel.close();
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
    if (!ui || !this.wakeUp || !this.death) return;

    this.debugFolder = ui.addFolder({ title: "Game", expanded: false });
    this.debugFolder.addBinding(this, "phase", { readonly: true });
    this.debugFolder
      .addButton({ title: "kill (caught)" })
      .on("click", () => this.kill("caught"));
    this.debugFolder
      .addButton({ title: "kill (madness)" })
      .on("click", () => this.kill("madness"));
    this.debugFolder.addButton({ title: "win" }).on("click", () => this.win());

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

    const death = this.debugFolder.addFolder({ title: "Death" });
    const d = this.death.settings;
    death.addBinding(d, "duration", { min: 0.1, max: 4 });
    death.addBinding(d, "drop", { min: 0, max: 1 });
    death.addBinding(d, "pitch", { min: -90, max: 90 });
    death.addBinding(d, "roll", { min: -90, max: 90 });
    death.addBinding(d, "fadeOut", { min: 0.1, max: 4 });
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
    this.screens.fade(0, TITLE_FADE_IN);
    this.setPhase("title");
    this.renderScalePanel.showFps(this.time.current);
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
    if (!this.world || !this.wakeUp) return;

    this.leavingTitle = false;
    this.reset();
    this.world.player.enabled = false;
    this.setPhase("wakeUp");
    this.wakeUp.play(() => {
      if (this.world) this.world.player.enabled = true;
      this.setPhase("playing");
      if (this.objectivePending) {
        this.objectivePending = false;
        this.objective.show();
      }
    });
  }

  public kill(cause: DeathCause): void {
    if (
      this.performanceTest ||
      this.phase !== "playing" ||
      !this.world ||
      !this.death
    )
      return;

    this.world.player.enabled = false;
    this.setPhase("dying");
    this.trigger("death", { cause });

    // Stay in the dark until the capture sound is over, so it is heard alone
    const hold = this.audio.getDuration("capture") ?? 0;
    this.death.play(() => this.playWakeUp(), hold);
  }

  public win(): void {
    if (this.phase !== "playing" || !this.world) return;

    this.world.player.enabled = false;
    this.setPhase("victory");
    this.trigger("victory");
    this.screens.fade(1, 0.6);
    this.screens.show("victory");
  }

  public pause(): void {
    if (this.phase !== "playing") return;

    this.setPhase("paused");
  }

  public resume(): void {
    if (this.phase !== "paused") return;

    this.setPhase("playing");
  }

  private anyButtonPressed(): boolean {
    return this.input.grab.justPressed || this.input.use.justPressed;
  }

  public reset(): void {
    this.objective.hide();
    this.world?.reset();
  }

  private startPerformanceTest(): void {
    if (this.performanceTest || !this.world) return;
    this.performanceTest = true;
    this.world.nanny.frozen = true;
    this.world.senses.eyes.enabled = false;
    this.renderScalePanel.showTestMode();
  }

  private updateRenderScale(): boolean {
    const panel = this.renderScalePanel;
    if (this.input.renderScale.justPressed) {
      if (panel.active) {
        panel.close();
        if (this.phase === "paused") {
          gsap.globalTimeline.resume();
          this.resume();
        }
        return true;
      }
      if (
        this.phase === "playing" ||
        (this.phase === "title" && !this.leavingTitle)
      ) {
        if (this.phase === "playing") {
          gsap.globalTimeline.pause();
          this.pause();
        }
        this.startPerformanceTest();
        panel.open();
        return true;
      }
    }
    if (!panel.active) return false;
    panel.updateStick(this.input.move.x);
    return true;
  }

  public update(): void {
    this.renderScalePanel.updateFps(this.time.current);
    if (this.exitOverlayOpen) return;
    if (this.updateRenderScale()) {
      this.world?.updateView();
      return;
    }

    switch (this.phase) {
      case "title":
        if (this.skipTitleInput) this.skipTitleInput = false;
        else if (!this.leavingTitle && this.titleMenu.update() === "play") {
          this.startRun();
        }
        break;
      case "victory":
        if (this.anyButtonPressed()) this.showTitle();
        break;
      case "playing":
        this.world?.update();
        break;
    }
    this.world?.updateView();
  }

  public destroy(): void {
    this.unsubscribeReady();
    this.unsubscribeProgress();
    this.loading.destroy();
    this.renderScalePanel.destroy();
    Axis.removeEventListener("exit:attempted", this.onExitAttempted);
    Axis.removeEventListener("exit:canceled", this.onExitCanceled);
    this.wakeUp?.stop();
    this.death?.stop();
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
