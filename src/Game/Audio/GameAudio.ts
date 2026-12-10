import type * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type AudioManager from "../../Audio/AudioManager";
import type SoundEmitter from "../../Audio/SoundEmitter";
import type SoundLoop from "../../Audio/SoundLoop";
import type Time from "../../Utils/Time";
import type { GamePhase } from "../Game";
import type { NannyState } from "../Nanny/Nanny";
import type Doors from "../Interactables/Doors";
import type Player from "../Player/Player";
import type Senses from "../Senses/Senses";
import type House from "../World/House";

const MARKER_PREFIX = "AUDIO_";

export interface NannyAudio {
  position: THREE.Vector3;
  voice: SoundEmitter;
  object: THREE.Object3D;
  readonly state: NannyState;
}

interface MarkerLoop {
  loop: SoundLoop;
  volume: number;
}

export default class GameAudio {
  public readonly settings = {
    ambienceFade: 1.5,
    cellarBelow: -1.2,
    heartbeatNear: 2,
    heartbeatFar: 10,
    heartbeatMaxRate: 1.8,
    heartbeatResponse: 1.5,
    tinnitusFadeIn: 3,
    tinnitusMuffle: 500,
    songStopFade: 0.15,
    breathingVolume: 1,
    songResumeFade: 2,
  };

  private experience: Experience;
  private audio: AudioManager;
  private time: Time;
  private player: Player;
  private senses: Senses;
  private nanny: NannyAudio | null = null;

  private title: SoundLoop;
  private house: SoundLoop;
  private cellar: SoundLoop;
  private breathing: SoundLoop;
  private heartbeat: SoundLoop;
  private tinnitus: SoundLoop;
  private song: SoundLoop | null = null;
  private markerLoops: MarkerLoop[] = [];

  public heartbeatLevel = 0;
  private inCellar = false;
  private unsubscribers: (() => void)[] = [];
  private debugFolder: FolderApi | null = null;

  constructor(player: Player, senses: Senses, doors: Doors, house: House) {
    this.experience = new Experience();
    this.audio = this.experience.audio;
    this.time = this.experience.time;
    this.player = player;
    this.senses = senses;

    this.title = this.audio.createLoop("titleAmbience");
    this.house = this.audio.createLoop("houseAmbience");
    this.cellar = this.audio.createLoop("cellarAmbience");
    this.breathing = this.audio.createLoop("breathing");
    this.heartbeat = this.audio.createLoop("heartbeat");
    this.tinnitus = this.audio.createLoop("tinnitusLoop");

    this.setMarkerLoops(house);
    this.listenToPlayer();
    this.listenToSenses();
    this.listenToDoors(doors);
    this.listenToGame();
    this.setDebug();
  }

  private setMarkerLoops(house: House): void {
    for (const marker of house.findByPrefix(MARKER_PREFIX)) {
      const { sound, volume } = marker.userData;
      if (typeof sound !== "string" || !this.audio.has(sound)) {
        console.warn(`${marker.name}: unknown sound "${sound}"`);
        continue;
      }

      this.markerLoops.push({
        loop: this.audio.createLoop(sound, marker),
        volume: typeof volume === "number" ? volume : 1,
      });
    }
  }

  private listenToPlayer(): void {
    this.unsubscribers.push(
      this.player.on("footstep", () =>
        this.audio.play("dollStep", this.player.stepLoudness)
      ),
      this.player.on("grabbed", () => this.audio.play("keyPickup"))
    );
  }

  private listenToSenses(): void {
    const { ears, mouth, eyes } = this.senses;
    this.unsubscribers.push(
      ears.on("cue", () => this.audio.play("screamCue")),
      ears.on("screamStart", () => this.playScream()),
      ears.on("tinnitus", () => {
        this.audio.play("tinnitusOnset");
        this.setTinnitus(true);
      }),
      mouth.on("gasp", () => this.audio.play("gasp")),
      eyes.on("screamer", ({ intensity }) =>
        this.audio.play("anxiousThoughts", intensity)
      ),
      eyes.on("madness", () => this.audio.play("madnessScream"))
    );
  }

  private listenToDoors(doors: Doors): void {
    for (const door of doors.doors) {
      this.unsubscribers.push(
        door.on("opened", () => this.audio.playAt("doorOpen", door.aimPoint)),
        door.on("closed", () => this.audio.playAt("doorClose", door.aimPoint)),
        door.on("unlocked", () =>
          this.audio.playAt("doorUnlock", door.aimPoint)
        ),
        door.on("locked", () => this.audio.playAt("doorLocked", door.aimPoint))
      );
    }
  }

  private listenToGame(): void {
    const game = this.experience.game;
    this.unsubscribers.push(
      game.on("phase", ({ from, to }) => this.onPhase(from, to)),
      game.on("death", ({ cause }) => {
        if (cause === "caught") this.audio.play("capture");
      })
    );
  }

  private onPhase(from: GamePhase, to: GamePhase): void {
    if (from === "paused") this.audio.resume();

    switch (to) {
      case "title":
        this.setAmbience("title");
        this.silenceBody();
        break;
      case "wakeUp":
        this.audio.play("wakeUp");
        this.setAmbience("game");
        break;
      case "dying":
        this.silenceBody();
        break;
      case "victory":
        this.audio.play("victory");
        this.setAmbience("title");
        this.silenceBody();
        break;
      case "paused":
        this.audio.pause();
        break;
    }
  }

  private setDebug(): void {
    const parent = this.audio.debugFolder;
    if (!parent) return;

    this.debugFolder = parent.addFolder({ title: "Game audio" });
    const s = this.settings;
    this.debugFolder.addBinding(s, "ambienceFade", { min: 0, max: 5 });
    this.debugFolder.addBinding(s, "cellarBelow", { min: -3, max: 0 });
    this.debugFolder.addBinding(s, "heartbeatNear", { min: 0, max: 10 });
    this.debugFolder.addBinding(s, "heartbeatFar", { min: 1, max: 30 });
    this.debugFolder.addBinding(s, "heartbeatMaxRate", { min: 1, max: 3 });
    this.debugFolder.addBinding(s, "heartbeatResponse", { min: 0.1, max: 5 });
    this.debugFolder.addBinding(s, "tinnitusFadeIn", { min: 0, max: 10 });
    this.debugFolder.addBinding(s, "tinnitusMuffle", { min: 100, max: 4000 });
    this.debugFolder.addBinding(s, "breathingVolume", { min: 0, max: 2 });
    this.debugFolder.addBinding(s, "songStopFade", { min: 0, max: 2 });
    this.debugFolder.addBinding(s, "songResumeFade", { min: 0, max: 5 });
    this.debugFolder.addBinding(this, "heartbeatLevel", {
      readonly: true,
      view: "graph",
      min: 0,
      max: 1,
    });
  }

  public setNanny(nanny: NannyAudio | null): void {
    if (this.song) this.audio.releaseLoop(this.song);
    this.nanny = nanny;
    this.song = nanny ? this.audio.createLoop("nannySing", nanny.object) : null;
  }

  // She sings while she patrols and falls silent the moment she hears something
  private updateSong(): void {
    if (!this.song || !this.nanny) return;

    const singing = this.nanny.state === "patrol";
    const s = this.settings;
    this.song.setLevel(
      singing ? 1 : 0,
      singing ? s.songResumeFade : s.songStopFade
    );
  }

  private playScream(): void {
    if (this.nanny) this.nanny.voice.play("nannyScream");
    else this.audio.play("nannyScream");
  }

  private setAmbience(mode: "title" | "game"): void {
    const fade = this.settings.ambienceFade;
    const game = mode === "game" ? 1 : 0;

    this.title.setLevel(1 - game, fade);
    this.house.setLevel(this.inCellar ? 0 : game, fade);
    this.cellar.setLevel(this.inCellar ? game : 0, fade);
    for (const { loop, volume } of this.markerLoops) {
      loop.setLevel(game * volume, fade);
    }
  }

  private silenceBody(): void {
    this.breathing.setLevel(0, 0.3);
    this.heartbeat.setLevel(0, 0.3);
    this.song?.setLevel(0, 0.3);
  }

  private setTinnitus(active: boolean): void {
    const s = this.settings;
    this.tinnitus.setLevel(active ? 1 : 0, active ? s.tinnitusFadeIn : 0);
    this.audio.setBusLevel("nanny", active ? 0 : 1, active ? 0.5 : 0);
    this.audio.setBusMuffle("scream", active ? s.tinnitusMuffle : null);
  }

  private nannyProximity(): number {
    if (!this.nanny) return this.senses.nannyNear ? 1 : 0;

    const { heartbeatNear, heartbeatFar } = this.settings;
    const distance = this.nanny.position.distanceTo(this.player.position);
    const t = (distance - heartbeatNear) / (heartbeatFar - heartbeatNear);
    return 1 - Math.min(1, Math.max(0, t));
  }

  public update(): void {
    const s = this.settings;
    this.audio.update();

    this.breathing.setLevel(
      this.senses.mouth.breathing * this.settings.breathingVolume,
      0.15
    );

    const inCellar = this.player.position.y < s.cellarBelow;
    if (inCellar !== this.inCellar) {
      this.inCellar = inCellar;
      this.setAmbience("game");
    }

    const target = this.nannyProximity();
    const step = Math.min(1, s.heartbeatResponse * this.time.delta);
    this.heartbeatLevel += (target - this.heartbeatLevel) * step;
    this.heartbeat.setLevel(this.heartbeatLevel, 0.1);
    this.heartbeat.setRate(1 + (s.heartbeatMaxRate - 1) * this.heartbeatLevel);

    this.updateSong();
  }

  public reset(): void {
    this.setTinnitus(false);
    this.heartbeatLevel = 0;
    this.inCellar = false;
  }

  public destroy(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    const loops = [
      this.title,
      this.house,
      this.cellar,
      this.breathing,
      this.heartbeat,
      this.tinnitus,
      ...this.markerLoops.map(({ loop }) => loop),
      ...(this.song ? [this.song] : []),
    ];
    for (const loop of loops) this.audio.releaseLoop(loop);
    this.debugFolder?.dispose();
  }
}
