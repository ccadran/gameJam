import type * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type AudioManager from "../../Audio/AudioManager";
import SoundEmitter from "../../Audio/SoundEmitter";
import type { AudioBus, SoundName } from "../../Audio/sounds";
import type SoundLoop from "../../Audio/SoundLoop";
import type Time from "../../Utils/Time";
import type { GamePhase } from "../Game";
import type { NannyState } from "../Nanny/Nanny";
import type Doors from "../Interactables/Doors";
import type Player from "../Player/Player";
import type Senses from "../Senses/Senses";
import type House from "../World/House";
import type SensesOverlay from "../../UI/SensesOverlay";

const MARKER_PREFIX = "AUDIO_";
// The ui bus carries the ringing itself and the game's own sounds (death, victory): never dulled
const WORLD_BUSES: readonly AudioBus[] = ["ambience", "sfx", "nanny", "scream"];
const DUCKED_BUSES: readonly AudioBus[] = ["ambience", "sfx", "nanny"];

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

// An AUDIO_ marker with intervalMin / intervalMax: played once, then again after a random pause
interface MarkerRinger {
  emitter: SoundEmitter;
  sound: SoundName;
  volume: number;
  intervalMin: number;
  intervalMax: number;
  nextIn: number;
}

export default class GameAudio {
  public readonly settings = {
    ambienceFade: 1.5,
    cellarBelow: -1.2,
    heartbeatNear: 2,
    heartbeatFar: 10,
    heartbeatMaxRate: 1.8,
    heartbeatResponse: 1.5,
    tinnitusFadeIn: 1,
    tinnitusMuffle: 250,
    tinnitusVolume: 0.45,
    thoughtsCoverFade: 0.5,
    // While haunted the thoughts loop, from this share of their volume up to the full volume as
    // eyes.haunt rises, along haunt^curve (quiet for a long while, swelling towards the faint);
    // covering the eyes brings them down to 0 together with the haunt
    thoughtsStartVolume: 0.05,
    thoughtsCurve: 2.5,
    earsCoverMuffle: 600,
    deathSilenceFade: 0.15,
    screamAmbienceFade: 1.5,
    approachFadeOut: 1,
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
  private crying: SoundLoop;
  // Own voice instead of the shared pool, so it can be cut, looped and faded on its own
  private thoughts: THREE.Audio;
  private approach: THREE.Audio;
  private song: SoundLoop | null = null;
  // Own emitter: on her shared voice, her footsteps would cut the scream short
  private screamVoice: SoundEmitter | null = null;
  private markerLoops: MarkerLoop[] = [];
  private markerRingers: MarkerRinger[] = [];

  public heartbeatLevel = 0;
  private inCellar = false;
  private eyesCovered = false;
  private thoughtsHaunted = false;
  private thoughtsLevel = 0;
  private thoughtsCoverLevel = 0;
  private thoughtsCoverHaunt = 1;
  private earsCovered = false;
  private tinnitusActive = false;
  private running = false;
  private screamDucking = false;
  private nannyNear = false;
  private unsubscribers: (() => void)[] = [];
  private debugFolder: FolderApi | null = null;

  constructor(
    player: Player,
    senses: Senses,
    overlay: SensesOverlay,
    doors: Doors,
    house: House
  ) {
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
    this.crying = this.audio.createLoop("crying");
    this.thoughts = this.audio.createVoice();
    this.approach = this.audio.createVoice();

    this.setScreamTiming();
    this.setMarkerLoops(house);
    this.listenToPlayer();
    this.listenToSenses();
    this.listenToOverlay(overlay);
    this.listenToDoors(doors);
    this.listenToGame();
    this.setDebug();
  }

  // The scream starts when the cue has finished, and the ears are at risk for as long as it is heard
  private setScreamTiming(): void {
    const ears = this.senses.ears;
    ears.cueDuration = this.audio.getDuration("screamCue") ?? ears.cueDuration;
    ears.screamDuration =
      this.audio.getDuration("nannyScream") ?? ears.screamDuration;
  }

  private setMarkerLoops(house: House): void {
    for (const marker of house.findByPrefix(MARKER_PREFIX)) {
      const { sound, volume } = marker.userData;
      if (typeof sound !== "string" || !this.audio.has(sound)) {
        console.warn(`${marker.name}: unknown sound "${sound}"`);
        continue;
      }

      const level = typeof volume === "number" ? volume : 1;
      const { intervalMin, intervalMax } = marker.userData;
      if (typeof intervalMin === "number" && typeof intervalMax === "number") {
        const ringer: MarkerRinger = {
          emitter: new SoundEmitter(marker, 1),
          sound,
          volume: level,
          intervalMin,
          intervalMax,
          nextIn: 0,
        };
        this.rollRinger(ringer);
        this.markerRingers.push(ringer);
        continue;
      }

      this.markerLoops.push({
        loop: this.audio.createLoop(sound, marker),
        volume: level,
      });
    }
  }

  private rollRinger(ringer: MarkerRinger): void {
    const { intervalMin, intervalMax } = ringer;
    ringer.nextIn = intervalMin + Math.random() * (intervalMax - intervalMin);
  }

  private updateRingers(): void {
    if (this.screamDucking) return;

    for (const ringer of this.markerRingers) {
      ringer.nextIn -= this.time.delta;
      if (ringer.nextIn > 0) continue;

      ringer.emitter.play(ringer.sound, ringer.volume);
      this.rollRinger(ringer);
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
      ears.on("cue", () => {
        this.audio.play("screamCue");
        this.setScreamDucking(true);
      }),
      ears.on("screamStart", () => this.playScream()),
      ears.on("screamEnd", () => this.setScreamDucking(false)),
      ears.on("tinnitus", () => this.setTinnitus(true)),
      mouth.on("gasp", () => this.audio.play("gasp")),
      eyes.on("screamer", ({ intensity }) =>
        // Haunted: start at the level updateThoughts() holds (quiet on the first screamer, the
        // current one on a later screamer), not at the screamer's
        this.audio.playOn(
          this.thoughts,
          "anxiousThoughts",
          eyes.haunted
            ? Math.max(this.thoughtsLevel, this.settings.thoughtsStartVolume)
            : intensity
        )
      ),
      this.senses.on("madness", () => this.crying.setLevel(1, 0.3))
    );
  }

  private listenToOverlay(overlay: SensesOverlay): void {
    this.unsubscribers.push(
      // While haunted the thoughts outlast the screamer: updateThoughts() owns them
      overlay.on("screamerEnd", () => {
        if (!this.senses.eyes.haunted) this.audio.stopVoice(this.thoughts);
      })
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
        if (cause !== "caught") return;

        this.audio.stopOneShots();
        this.audio.play("capture");
      })
    );
  }

  private onPhase(from: GamePhase, to: GamePhase): void {
    if (from === "paused") this.audio.resume();
    this.running = to === "playing" || to === "paused";
    // Out of a run (death, title, victory) nothing reads the ears and the scream never ends: nothing may stick
    if (!this.running) {
      this.earsCovered = false;
      if (this.screamDucking) this.setScreamDucking(false);
    }
    this.applyMuffle();
    this.applyBusLevels(0.1);

    switch (to) {
      case "title":
        this.setAmbience("title");
        this.silenceBody();
        break;
      case "wakeUp":
        this.setAmbience("game");
        break;
      case "dying":
        this.silenceAll();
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
    this.debugFolder
      .addBinding(s, "tinnitusMuffle", { min: 100, max: 4000 })
      .on("change", () => this.applyMuffle());
    this.debugFolder
      .addBinding(s, "tinnitusVolume", { min: 0, max: 1 })
      .on("change", () => this.applyBusLevels(0.1));
    this.debugFolder.addBinding(s, "thoughtsCoverFade", { min: 0, max: 5 });
    this.debugFolder.addBinding(s, "thoughtsStartVolume", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "thoughtsCurve", { min: 1, max: 5 });
    this.debugFolder
      .addBinding(s, "earsCoverMuffle", { min: 100, max: 4000 })
      .on("change", () => this.applyMuffle());
    this.debugFolder.addBinding(s, "deathSilenceFade", { min: 0, max: 2 });
    this.debugFolder.addBinding(s, "screamAmbienceFade", { min: 0, max: 5 });
    this.debugFolder.addBinding(s, "approachFadeOut", { min: 0, max: 5 });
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
    this.screamVoice?.destroy();
    this.screamVoice = nanny ? new SoundEmitter(nanny.object, 1) : null;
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
    if (this.screamVoice) this.screamVoice.play("nannyScream");
    else this.audio.play("nannyScream");
  }

  private setAmbience(
    mode: "title" | "game",
    fade = this.settings.ambienceFade
  ): void {
    const game = mode === "game" ? 1 : 0;
    const world = this.screamDucking ? 0 : game;

    this.title.setLevel(1 - game, fade);
    this.house.setLevel(this.inCellar ? 0 : world, fade);
    this.cellar.setLevel(this.inCellar ? world : 0, fade);
    for (const { loop, volume } of this.markerLoops) {
      loop.setLevel(world * volume, fade);
    }
  }

  // Ambience and AUDIO_ sounds step aside from the cue to the end of the scream
  private setScreamDucking(ducking: boolean): void {
    const fade = this.settings.screamAmbienceFade;
    this.screamDucking = ducking;
    this.setAmbience("game", fade);
    this.applyBusLevels(fade);
    if (ducking) {
      for (const { emitter } of this.markerRingers) emitter.fadeOut(fade);
    }
  }

  private silenceBody(): void {
    this.breathing.setLevel(0, 0.3);
    this.heartbeat.setLevel(0, 0.3);
    this.song?.setLevel(0, 0.3);
    this.crying.setLevel(0, 0.3);
    this.audio.stopVoice(this.thoughts);
    this.audio.stopVoice(this.approach, 0.3);
    // A win while it rings would leave it ringing over the title
    this.tinnitus.setLevel(0, 0.3);
  }

  // Death is heard alone: the wake-up brings the ambience back and the next run the rest
  private silenceAll(): void {
    const fade = this.settings.deathSilenceFade;
    this.audio.stopVoice(this.thoughts);
    this.audio.stopVoice(this.approach, fade);
    this.breathing.setLevel(0, fade);
    this.heartbeat.setLevel(0, fade);
    this.song?.setLevel(0, fade);
    this.house.setLevel(0, fade);
    this.cellar.setLevel(0, fade);
    this.tinnitus.setLevel(0, fade);
    this.crying.setLevel(0, fade);
    for (const { loop } of this.markerLoops) loop.setLevel(0, fade);
    for (const { emitter } of this.markerRingers) emitter.stop();
    this.nanny?.voice.stop();
    this.screamVoice?.stop();
  }

  private setTinnitus(active: boolean): void {
    const s = this.settings;
    this.tinnitusActive = active;
    this.tinnitus.setLevel(active ? 1 : 0, active ? s.tinnitusFadeIn : 0);
    this.applyBusLevels(active ? 0.5 : 0);
    this.applyMuffle();
  }

  // The scream sweeps the world aside until it ends; the tinnitus mutes the nanny and pushes the rest away
  private applyBusLevels(fade: number): void {
    const ringing = this.tinnitusActive && this.running;
    for (const bus of WORLD_BUSES) {
      let level = ringing ? this.settings.tinnitusVolume : 1;
      if (bus === "nanny" && this.tinnitusActive) level = 0;
      if (this.screamDucking && DUCKED_BUSES.includes(bus)) level = 0;
      this.audio.setBusLevel(bus, level, fade);
    }
  }

  // Covered ears dull the world buses, so does the tinnitus during a run: the stronger muffle wins
  private applyMuffle(): void {
    const s = this.settings;
    const covered = this.earsCovered ? s.earsCoverMuffle : null;
    // The ringing is inside the head: covering the ears must not dull it
    this.audio.setBusMuffle("ui", null);

    // The ringing dulls the whole world, only during a run so the title stays clean
    let world = covered;
    if (this.tinnitusActive && this.running) {
      world = Math.min(world ?? s.tinnitusMuffle, s.tinnitusMuffle);
    }
    for (const bus of WORLD_BUSES) this.audio.setBusMuffle(bus, world);
  }

  // Haunted: the thoughts loop and swell with eyes.haunt while the eyes stay open; once covered
  // they fade with the haunt, reaching 0 when it does (eyes.calmDuration), then stop
  private updateThoughts(): void {
    const eyes = this.senses.eyes;
    if (!eyes.haunted) {
      if (this.thoughtsHaunted) {
        this.thoughtsHaunted = false;
        this.thoughtsLevel = 0;
        this.audio.stopVoice(this.thoughts);
      }
      return;
    }

    const s = this.settings;
    if (!this.thoughtsHaunted) {
      this.thoughtsHaunted = true;
      this.thoughtsLevel = s.thoughtsStartVolume;
    }
    if (!this.thoughts.isPlaying) return;
    if (!this.thoughts.getLoop()) this.thoughts.setLoop(true);

    const target = this.eyesCovered
      ? (this.thoughtsCoverLevel * eyes.haunt) / this.thoughtsCoverHaunt
      : s.thoughtsStartVolume +
        (1 - s.thoughtsStartVolume) * Math.pow(eyes.haunt, s.thoughtsCurve);
    this.thoughtsLevel +=
      (target - this.thoughtsLevel) * Math.min(1, this.time.delta * 6);
    this.thoughts.setVolume(
      this.audio.getVolume("anxiousThoughts") * this.thoughtsLevel
    );
  }

  // Starts on entering her kill radius (the red ring in debug), fades out on leaving it
  private updateApproach(): void {
    const near = this.senses.nannyNear;
    if (near === this.nannyNear) return;

    this.nannyNear = near;
    if (near) {
      this.audio.playOn(this.approach, "nannyApproach");
      // Longer stays than the file: keep it going until she moves away
      this.approach.setLoop(true);
    } else this.audio.stopVoice(this.approach, this.settings.approachFadeOut);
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
    // A kill happens mid-frame (nanny, madness): this update must not bring back what dying just silenced
    if (!this.running) return;

    this.breathing.setLevel(
      this.senses.mouth.breathing * this.settings.breathingVolume,
      0.15
    );

    const eyes = this.senses.eyes;
    const eyesCovered = eyes.cover.covered;
    if (eyesCovered && !this.eyesCovered) {
      if (eyes.haunted) {
        this.thoughtsCoverLevel = this.thoughtsLevel;
        this.thoughtsCoverHaunt = Math.max(eyes.haunt, 0.001);
      } else this.audio.stopVoice(this.thoughts, s.thoughtsCoverFade);
    }
    this.eyesCovered = eyesCovered;
    this.updateThoughts();

    const earsCovered = this.senses.ears.cover.covered;
    if (earsCovered !== this.earsCovered) {
      this.earsCovered = earsCovered;
      this.applyMuffle();
    }

    const inCellar = this.player.position.y < s.cellarBelow;
    if (inCellar !== this.inCellar) {
      this.inCellar = inCellar;
      this.setAmbience("game");
    }

    const target = this.nannyProximity();
    const step = Math.min(1, s.heartbeatResponse * this.time.delta);
    this.heartbeatLevel += (target - this.heartbeatLevel) * step;
    this.heartbeat.setLevel(this.heartbeatLevel, 0.1);
    this.updateApproach();
    this.updateRingers();
    this.heartbeat.setRate(1 + (s.heartbeatMaxRate - 1) * this.heartbeatLevel);

    this.updateSong();
  }

  public reset(): void {
    this.screamVoice?.stop();
    this.audio.stopVoice(this.thoughts);
    this.audio.stopVoice(this.approach);
    this.crying.setLevel(0, 0);
    this.nannyNear = false;
    this.earsCovered = false;
    this.screamDucking = false;
    this.setTinnitus(false);
    this.heartbeatLevel = 0;
    this.inCellar = false;
    this.eyesCovered = false;
    this.thoughtsHaunted = false;
    this.thoughtsLevel = 0;
    for (const ringer of this.markerRingers) {
      ringer.emitter.stop();
      this.rollRinger(ringer);
    }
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
      this.crying,
      ...this.markerLoops.map(({ loop }) => loop),
      ...(this.song ? [this.song] : []),
    ];
    for (const loop of loops) this.audio.releaseLoop(loop);
    this.audio.releaseVoice(this.thoughts);
    this.audio.releaseVoice(this.approach);
    for (const { emitter } of this.markerRingers) emitter.destroy();
    this.screamVoice?.destroy();
    this.debugFolder?.dispose();
  }
}
