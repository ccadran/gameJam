import * as THREE from "three";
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
import type AcousticOcclusion from "./AcousticOcclusion";
import type SensesOverlay from "../../UI/SensesOverlay";

const MARKER_PREFIX = "AUDIO_";
// Sounds placed in code until house.glb has their AUDIO_ markers (prepare_final_house.py adds
// them on the next export), each at the centre of its object
const FALLBACK_MARKERS: readonly {
  name: string;
  sound: SoundName;
  position: THREE.Vector3;
}[] = [
  // The radio on the upstairs bedroom wardrobe
  {
    name: "AUDIO_radio",
    sound: "radio",
    position: new THREE.Vector3(-5.1, 5.22, -0.49),
  },
  // The wall clock on the ground floor (horlogeMural)
  {
    name: "AUDIO_clock",
    sound: "clock",
    position: new THREE.Vector3(-5.34, 1.85, 4.43),
  },
  // The living room TV (tele_decor)
  {
    name: "AUDIO_tv",
    sound: "tv",
    position: new THREE.Vector3(-1.36, 1.17, 2.0),
  },
];
const OPEN_CUTOFF = 20000;
const SONG_REAR_CUTOFF = 3600;
const SONG_REAR_LEVEL = 0.5;
const SCREAM_FAR_CUTOFF = 3800;
const SCREAM_WALL_CUTOFF = 2800;
const SCREAM_WALL_GAIN = 0.8;
// The ui bus carries the ringing itself and the game's own sounds (death): never dulled
// Heard through the ears: muffled when they are covered or damaged
const WORLD_BUSES: readonly AudioBus[] = ["ambience", "sfx", "nanny", "scream"];
// Level only: the doll's body follows the world's volume but is never muffled
const LEVEL_BUSES: readonly AudioBus[] = [...WORLD_BUSES, "body"];
// The scream sweeps these aside; the ambience keeps playing under it
const DUCKED_BUSES: readonly AudioBus[] = ["sfx", "body", "nanny"];

export interface NannyAudio {
  position: THREE.Vector3;
  voice: SoundEmitter;
  object: THREE.Object3D;
  readonly state: NannyState;
  readonly playerOnDifferentFloor: boolean;
  readonly silenced: boolean;
  getVoicePose(position: THREE.Vector3, forward: THREE.Vector3): void;
  readonly settings: { readonly hearingRadius: number };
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
    // The heartbeat loops its first beat only (heartbeat.ogg: two beats 1.3 s apart), cutting the
    // silence after it as she comes closer: far 1.3 s (~46 bpm) → near 0.56 s (just after the
    // second thump), played up to heartbeatMaxRate (~150 bpm), so it races without turning shrill
    heartbeatPeriodFar: 1.3,
    heartbeatPeriodNear: 0.56,
    heartbeatMaxRate: 1.4,
    heartbeatResponse: 1.5,
    // From this madness the heart races more and more, up to as if the nanny were this close at 1
    // (the stronger of the madness and her distance wins)
    madHeartFrom: 0.5,
    // The ringing rises, holds, then fades out (5 s in all); the ears stay damaged (world muffled)
    // until the run ends
    tinnitusFadeIn: 0.8,
    tinnitusHold: 1.2,
    tinnitusFadeOut: 3,
    tinnitusMuffle: 90,
    tinnitusVolume: 0.45,
    thoughtsCoverFade: 0.25,
    // From this madness the doll cries in a loop, until the madness drops back under it (eyes
    // covered) or kills
    cryFrom: 0.9,
    cryFade: 0.5,
    // While haunted the thoughts loop, from this share of their volume up to the full volume as
    // eyes.haunt rises, along haunt^curve (quiet at first, swelling towards the penalty); they
    // fade out over thoughtsCoverFade when the haunt ends (eyes covered or time up)
    thoughtsStartVolume: 0.05,
    thoughtsCurve: 2.5,
    earsCoverMuffle: 600,
    deathSilenceFade: 0.15,
    screamAmbienceFade: 1.5,
    approachFadeOut: 1,
    songStopFade: 0.15,
    // The exit corridor's radio: muffled down to this cutoff from corridorRadioFarDistance, fully
    // clear within corridorRadioNearDistance (log scale in between, eased by corridorRadioCurve:
    // above 1 it stays muffled longer and opens up near the radio)
    corridorRadioFarCutoff: 150,
    corridorRadioFarDistance: 16,
    corridorRadioNearDistance: 1.5,
    corridorRadioCurve: 2,
    // While the radio plays the anxious thoughts swell from silence to corridorThoughtsVolume at
    // the end, along progress^corridorThoughtsCurve (high: barely there for most of it)
    corridorThoughtsVolume: 1,
    corridorThoughtsCurve: 3,
    // In the exit corridor the breathing stays at the mouth's calm level, this quiet, whatever
    // the nanny (behind the door) or the apnea do: no proximity, no panic
    corridorBreathingVolume: 0.04,
    // Near the nanny the breathing follows the heart's proximity curve (sounds.ts sets their
    // balance); away from her it stays at the mouth's calm level, this quiet
    breathingCalmVolume: 0.04,
    // Panic breathing: after the apnea runs out (gasp) and while inside the nanny's kill radius,
    // then this long before the normal breathing comes back
    panicDuration: 5,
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
  private corridor: SoundLoop;
  private breathing: SoundLoop;
  private readonly acoustics: AcousticOcclusion;
  private panicBreathing: SoundLoop;
  private panicIn = 0;
  private heartbeat: SoundLoop;
  private songFilter: BiquadFilterNode | null = null;
  private songCutoff = OPEN_CUTOFF;
  private songTransmission: GainNode | null = null;
  private songTransmissionLevel = 1;
  private songOffset = new THREE.Vector3();
  private songSmoothed = new THREE.Vector3();
  private songPanned = new THREE.Vector3();
  private mouthPosition = new THREE.Vector3();
  private headForward = new THREE.Vector3();
  private songAim = new THREE.Vector3();
  private tinnitus: SoundLoop;
  private crying: SoundLoop;
  // Its own voice, played only while the corridor's radio does: a loop would run all game long
  private corridorThoughts: THREE.Audio;
  private corridorThoughtsLevel = 0;
  private madCrying = false;
  // Own voice instead of the shared pool, so it can be cut, looped and faded on its own
  private thoughts: THREE.Audio;
  private approach: THREE.Audio;
  // Own voice so the corridor and death can cut the cue without stopping every pooled one-shot
  private cue: THREE.Audio;
  private song: SoundLoop | null = null;
  // Own emitter: on her shared voice, her footsteps would cut the scream short
  private screamVoice: SoundEmitter | null = null;
  private markerLoops: MarkerLoop[] = [];
  private corridorRadio: THREE.PositionalAudio;
  private corridorRadioFilter: BiquadFilterNode;
  private corridorRadioCutoff = OPEN_CUTOFF;
  private corridorRadioPosition = new THREE.Vector3();
  private markerRingers: MarkerRinger[] = [];

  public heartbeatLevel = 0;
  private inCellar = false;
  private inCorridor = false;
  private eyesCovered = false;
  private thoughtsHaunted = false;
  private thoughtsLevel = 0;
  private earsCovered = false;
  private mouthCovered = false;
  private tinnitusActive = false;
  private tinnitusRinging = false;
  // Ears caught uncovered during the scream: the ringing waits for the scream to end
  private tinnitusPending = false;
  private tinnitusTime = 0;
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
    house: House,
    acoustics: AcousticOcclusion
  ) {
    this.experience = new Experience();
    this.audio = this.experience.audio;
    this.time = this.experience.time;
    this.player = player;
    this.senses = senses;
    this.acoustics = acoustics;

    this.title = this.audio.createLoop("titleAmbience");
    this.house = this.audio.createLoop("houseAmbience");
    this.cellar = this.audio.createLoop("cellarAmbience");
    this.corridor = this.audio.createLoop("corridorAmbience");
    this.breathing = this.audio.createLoop("breathing");
    this.panicBreathing = this.audio.createLoop("panicBreathing");
    this.heartbeat = this.audio.createLoop("heartbeat");
    this.heartbeat.setLoopEnd(this.settings.heartbeatPeriodFar);
    this.tinnitus = this.audio.createLoop("tinnitusLoop");
    this.crying = this.audio.createLoop("crying");
    this.corridorThoughts = this.audio.createVoice();
    this.thoughts = this.audio.createVoice();
    this.approach = this.audio.createVoice();
    this.cue = this.audio.createVoice();
    this.corridorRadio = this.audio.createSpatialVoice();
    this.corridorRadioFilter = this.audio.context.createBiquadFilter();
    this.setCorridorRadio(house);

    this.setScreamTiming();
    this.setMarkerLoops(house);
    this.listenToPlayer();
    this.listenToSenses();
    this.listenToOverlay(overlay);
    this.listenToDoors(doors);
    this.listenToGame();
    this.setDebug();
  }

  private setCorridorRadio(house: House): void {
    this.corridorRadioFilter.type = "lowpass";
    this.corridorRadioFilter.frequency.value = OPEN_CUTOFF;
    this.corridorRadio.setFilter(this.corridorRadioFilter);
    const marker = house.instance.getObjectByName("ENDING_radio");
    if (marker) marker.getWorldPosition(this.corridorRadioPosition);
    else console.warn('GameAudio: no "ENDING_radio" marker in the house');
    house.instance.add(this.corridorRadio);
    house.instance.worldToLocal(
      this.corridorRadio.position.copy(this.corridorRadioPosition)
    );
    this.corridorRadio.updateMatrixWorld();
  }

  // The corridor is quiet but for its radio: a scream under way and the thoughts are cut
  public enterCorridor(): void {
    this.inCorridor = true;
    // Nothing from the house reaches the corridor: ambience, AUDIO_ sounds, the nanny
    this.setAmbience("game");
    for (const { emitter } of this.markerRingers) emitter.fadeOut(0.5);
    this.silenceNanny(this.settings.ambienceFade);
    // Damaged ears heal: the world comes back clear
    this.tinnitusPending = false;
    if (this.tinnitusActive) {
      this.tinnitusActive = false;
      this.tinnitusRinging = false;
      this.tinnitus.setLevel(0, 1);
      this.applyBusLevels(1);
      this.applyMuffle();
    }
    this.audio.stopVoice(this.cue, 0.1);
    this.screamVoice?.fadeOut(0.3);
    this.audio.stopVoice(this.thoughts, this.settings.thoughtsCoverFade);
  }

  public playLampCrackle(position: THREE.Vector3): void {
    this.audio.playAt("lampCrackle", position);
  }

  // Returns how long it plays: the run ends with it
  public startCorridorRadio(): number {
    this.corridorRadioCutoff = OPEN_CUTOFF;
    this.updateCorridorRadio();
    this.audio.playOn(this.corridorRadio, "corridorRadio");
    this.audio.playOn(this.corridorThoughts, "anxiousThoughts", 0);
    this.corridorThoughts.setLoop(true);
    // No random pitch here: a swelling dread, not one more thought
    this.corridorThoughts.setPlaybackRate(1);
    this.corridorThoughtsLevel = 0;
    return this.audio.getDuration("corridorRadio") ?? 0;
  }

  private updateCorridorRadio(): void {
    const s = this.settings;
    const distance = this.player.position.distanceTo(
      this.corridorRadioPosition
    );
    const t =
      THREE.MathUtils.clamp(
        (s.corridorRadioFarDistance - distance) /
          (s.corridorRadioFarDistance - s.corridorRadioNearDistance),
        0,
        1
      ) ** s.corridorRadioCurve;
    const cutoff =
      s.corridorRadioFarCutoff * (OPEN_CUTOFF / s.corridorRadioFarCutoff) ** t;
    if (Math.abs(cutoff - this.corridorRadioCutoff) < 10) return;

    this.corridorRadioCutoff = cutoff;
    this.corridorRadioFilter.frequency.setTargetAtTime(
      cutoff,
      this.audio.context.currentTime,
      0.05
    );
  }

  // progress: 0 when the radio starts, 1 when it ends (and the run with it)
  public setCorridorDread(progress: number): void {
    if (!this.corridorThoughts.isPlaying) return;

    const s = this.settings;
    const level =
      s.corridorThoughtsVolume * progress ** s.corridorThoughtsCurve;
    // It creeps up slowly: no need to reschedule the gain every frame
    if (Math.abs(level - this.corridorThoughtsLevel) < 0.005) return;

    this.corridorThoughtsLevel = level;
    this.corridorThoughts.setVolume(
      this.audio.getVolume("anxiousThoughts") * level
    );
  }

  // Opening the exit door: she stays behind and is never heard again this run
  public silenceNanny(fade = 1): void {
    this.audio.stopVoice(this.approach, fade);
    this.applyBusLevels(fade);
  }

  // The scream starts when the cue has finished, and the ears are at risk for as long as it is heard
  private setScreamTiming(): void {
    const ears = this.senses.ears;
    ears.cueDuration = this.audio.getDuration("screamCue") ?? ears.cueDuration;
    ears.screamDuration =
      this.audio.getDuration("nannyScream") ?? ears.screamDuration;
  }

  private setMarkerLoops(house: House): void {
    const markers = house.findByPrefix(MARKER_PREFIX);
    for (const fallback of FALLBACK_MARKERS) {
      if (!markers.some((marker) => marker.name.startsWith(fallback.name))) {
        markers.push(this.createFallbackMarker(house, fallback));
      }
    }

    for (const marker of markers) {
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

  private createFallbackMarker(
    house: House,
    fallback: (typeof FALLBACK_MARKERS)[number]
  ): THREE.Object3D {
    const marker = new THREE.Object3D();
    marker.name = fallback.name;
    marker.position.copy(fallback.position);
    marker.userData = { sound: fallback.sound, volume: 1 };
    house.instance.add(marker);
    return marker;
  }

  private rollRinger(ringer: MarkerRinger): void {
    const { intervalMin, intervalMax } = ringer;
    ringer.nextIn = intervalMin + Math.random() * (intervalMax - intervalMin);
  }

  private updateRingers(): void {
    if (this.inCorridor) return;
    for (const ringer of this.markerRingers) {
      ringer.nextIn -= this.time.delta;
      if (ringer.nextIn > 0) continue;

      ringer.emitter.play(ringer.sound, ringer.volume);
      this.rollRinger(ringer);
    }
  }

  private stepSound(): SoundName {
    if (this.player.stepSurface === "stairs") return "dollStepStairs";
    return this.player.position.y < this.settings.cellarBelow
      ? "dollStepCellar"
      : "dollStep";
  }

  private listenToPlayer(): void {
    this.unsubscribers.push(
      this.player.on("footstep", () =>
        this.audio.play(this.stepSound(), this.player.stepLoudness)
      ),
      this.player.on("rungStep", () => this.audio.play("dollStepStairs")),
      this.player.on("grabbed", () => this.audio.play("keyPickup")),
      this.player.on("missed", () => this.audio.play("clickUi"))
    );
  }

  private listenToSenses(): void {
    const { ears, mouth, eyes } = this.senses;
    this.unsubscribers.push(
      ears.on("cue", () => {
        this.audio.playOn(this.cue, "screamCue");
        this.setScreamDucking(true);
      }),
      ears.on("screamStart", () => this.playScream()),
      ears.on("screamEnd", () => {
        this.setScreamDucking(false);
        if (!this.tinnitusPending) return;
        this.tinnitusPending = false;
        this.setTinnitus(true);
      }),
      ears.on("tinnitus", () => {
        if (ears.phase === "scream") this.tinnitusPending = true;
        else this.setTinnitus(true);
      }),
      // Apnea run out: the panic breathing is the gasp
      mouth.on("gasp", () => {
        this.panicIn = this.settings.panicDuration;
      }),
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
      this.senses.on("madness", () => {
        this.madCrying = true;
      })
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
      game.on("death", () => {
        this.audio.stopOneShots();
        this.audio.play("capture");
      })
    );
  }

  private onPhase(from: GamePhase, to: GamePhase): void {
    if (from === "paused") this.audio.resume();
    this.running = to === "playing" || to === "paused";
    // Out of a run (death, title) nothing reads the ears and the scream never ends: nothing may stick
    if (!this.running) {
      this.earsCovered = false;
      this.tinnitusPending = false;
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
    this.debugFolder.addBinding(s, "heartbeatPeriodFar", {
      min: 0.6,
      max: 2.5,
    });
    this.debugFolder.addBinding(s, "heartbeatPeriodNear", {
      min: 0.56,
      max: 2.5,
    });
    this.debugFolder.addBinding(s, "heartbeatMaxRate", { min: 1, max: 3 });
    this.debugFolder.addBinding(s, "heartbeatResponse", { min: 0.1, max: 5 });
    this.debugFolder.addBinding(s, "madHeartFrom", { min: 0, max: 0.99 });
    this.debugFolder.addBinding(s, "tinnitusFadeIn", { min: 0, max: 10 });
    this.debugFolder.addBinding(s, "tinnitusHold", { min: 0, max: 10 });
    this.debugFolder.addBinding(s, "tinnitusFadeOut", { min: 0, max: 10 });
    this.debugFolder
      .addBinding(s, "tinnitusMuffle", { min: 40, max: 4000 })
      .on("change", () => this.applyMuffle());
    this.debugFolder
      .addBinding(s, "tinnitusVolume", { min: 0, max: 1 })
      .on("change", () => this.applyBusLevels(0.1));
    this.debugFolder.addBinding(s, "thoughtsCoverFade", { min: 0, max: 5 });
    this.debugFolder.addBinding(s, "cryFrom", { min: 0, max: 0.99 });
    this.debugFolder.addBinding(s, "cryFade", { min: 0, max: 3 });
    this.debugFolder.addBinding(s, "thoughtsStartVolume", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "thoughtsCurve", { min: 1, max: 5 });
    this.debugFolder
      .addBinding(s, "earsCoverMuffle", { min: 100, max: 4000 })
      .on("change", () => this.applyMuffle());
    this.debugFolder.addBinding(s, "deathSilenceFade", { min: 0, max: 2 });
    this.debugFolder.addBinding(s, "screamAmbienceFade", { min: 0, max: 5 });
    this.debugFolder.addBinding(s, "approachFadeOut", { min: 0, max: 5 });
    this.debugFolder.addBinding(s, "breathingCalmVolume", { min: 0, max: 1 });
    this.debugFolder.addBinding(s, "panicDuration", { min: 0, max: 15 });
    this.debugFolder.addBinding(s, "songStopFade", { min: 0, max: 2 });
    this.debugFolder.addBinding(s, "corridorRadioFarCutoff", {
      min: 50,
      max: 5000,
    });
    this.debugFolder.addBinding(s, "corridorRadioFarDistance", {
      min: 2,
      max: 30,
    });
    this.debugFolder.addBinding(s, "corridorRadioNearDistance", {
      min: 0,
      max: 10,
    });
    this.debugFolder.addBinding(s, "corridorRadioCurve", { min: 0.2, max: 5 });
    this.debugFolder.addBinding(s, "corridorThoughtsVolume", {
      min: 0,
      max: 2,
    });
    this.debugFolder.addBinding(s, "corridorThoughtsCurve", {
      min: 0.5,
      max: 8,
    });
    this.debugFolder.addBinding(s, "corridorBreathingVolume", {
      min: 0,
      max: 1,
    });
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
    this.songFilter = this.song
      ? this.audio.context.createBiquadFilter()
      : null;
    this.songTransmission = this.song ? this.audio.context.createGain() : null;
    this.songCutoff = OPEN_CUTOFF;
    this.songTransmissionLevel = 1;
    if (this.song && this.songFilter && this.songTransmission) {
      this.songFilter.type = "lowpass";
      this.songFilter.frequency.value = this.songCutoff;
      this.song.instance.setFilters([this.songFilter, this.songTransmission]);
    }
    this.screamVoice?.destroy();
    this.screamVoice = nanny ? new SoundEmitter(nanny.object, 1) : null;
  }

  // She sings while she patrols and falls silent the moment she hears something
  private updateSong(): void {
    if (!this.song || !this.nanny) return;

    const singing = this.nanny.state === "patrol";
    const s = this.settings;
    const { audible } = this.acoustics;
    this.nanny.getVoicePose(this.mouthPosition, this.headForward);
    this.acoustics.getSongAim(
      this.experience.camera.instance.position,
      this.songAim
    );
    this.songAim.sub(this.mouthPosition);
    const facing =
      this.songAim.lengthSq() > 0
        ? THREE.MathUtils.clamp(
            this.headForward.dot(this.songAim.normalize()),
            -1,
            1
          )
        : 1;
    const rear = (1 - facing) * 0.5;
    const cutoff = Math.min(
      audible.cutoff,
      OPEN_CUTOFF * (SONG_REAR_CUTOFF / OPEN_CUTOFF) ** rear
    );
    const transmission =
      audible.songGain * THREE.MathUtils.lerp(1, SONG_REAR_LEVEL, rear);
    const now = this.audio.context.currentTime;
    if (this.songFilter && Math.abs(cutoff - this.songCutoff) >= 50) {
      this.songCutoff = cutoff;
      this.songFilter.frequency.setTargetAtTime(cutoff, now, 0.06);
    }
    if (
      this.songTransmission &&
      Math.abs(transmission - this.songTransmissionLevel) >= 0.0005
    ) {
      this.songTransmissionLevel = transmission;
      this.songTransmission.gain.setTargetAtTime(transmission, now, 0.09);
    }

    this.acoustics.getLocalPanningOffset(this.nanny.object, this.songOffset);
    this.songOffset.add(this.nanny.object.worldToLocal(this.mouthPosition));
    this.songSmoothed.lerp(this.songOffset, Math.min(1, this.time.delta * 12));
    const nanny = this.nanny.object;
    const position = nanny.localToWorld(
      this.songPanned.copy(this.songSmoothed)
    );
    this.audio.widenPan(position, this.audio.getPanWidth("nannySing"));
    this.song.instance.position.copy(nanny.worldToLocal(position));
    this.song.setLevel(
      singing ? 1 : 0,
      singing ? s.songResumeFade : s.songStopFade
    );
  }

  public playScream(): void {
    if (!this.screamVoice || !this.nanny) {
      this.audio.play("nannyScream");
      return;
    }

    this.nanny.getVoicePose(this.mouthPosition, this.headForward);
    const distance = this.experience.camera.instance.position.distanceTo(
      this.mouthPosition
    );
    const distanceCutoff =
      OPEN_CUTOFF *
      (SCREAM_FAR_CUTOFF / OPEN_CUTOFF) **
        THREE.MathUtils.smoothstep(distance, 1, 20);
    const { audible, result, settings } = this.acoustics;
    const cutoff = settings.mix
      ? Math.min(
          distanceCutoff,
          Math.max(SCREAM_WALL_CUTOFF, audible.screamCutoff)
        )
      : distanceCutoff;
    const volume = settings.mix
      ? THREE.MathUtils.lerp(SCREAM_WALL_GAIN, 1, result.volume)
      : 1;
    this.screamVoice.play(
      "nannyScream",
      volume,
      cutoff,
      this.nanny.object.worldToLocal(this.mouthPosition)
    );
  }

  private setAmbience(
    mode: "title" | "game",
    fade = this.settings.ambienceFade
  ): void {
    const game = mode === "game" ? 1 : 0;

    this.title.setLevel(1 - game, fade);
    this.house.setLevel(this.inCellar || this.inCorridor ? 0 : game, fade);
    this.cellar.setLevel(this.inCellar && !this.inCorridor ? game : 0, fade);
    this.corridor.setLevel(this.inCorridor ? game : 0, fade);
    for (const { loop, volume } of this.markerLoops) {
      loop.setLevel(this.inCorridor ? 0 : game * volume, fade);
    }
  }

  // Ambience and AUDIO_ sounds step aside from the cue to the end of the scream
  private setScreamDucking(ducking: boolean): void {
    const fade = this.settings.screamAmbienceFade;
    this.screamDucking = ducking;
    this.applyBusLevels(fade);
  }

  private silenceBody(): void {
    this.breathing.setLevel(0, 0.3);
    this.panicBreathing.setLevel(0, 0.3);
    this.heartbeat.setLevel(0, 0.3);
    this.song?.setLevel(0, 0.3);
    this.crying.setLevel(0, 0.3);
    this.audio.stopVoice(this.corridorThoughts, 0.3);
    this.audio.stopVoice(this.thoughts);
    this.audio.stopVoice(this.approach, 0.3);
    this.audio.stopVoice(this.cue, 0.3);
    this.audio.stopVoice(this.corridorRadio, 0.3);
    this.tinnitus.setLevel(0, 0.3);
  }

  // Death is heard alone: the wake-up brings the ambience back and the next run the rest
  private silenceAll(): void {
    const fade = this.settings.deathSilenceFade;
    this.audio.stopVoice(this.thoughts);
    this.audio.stopVoice(this.approach, fade);
    this.audio.stopVoice(this.cue, fade);
    this.audio.stopVoice(this.corridorRadio, fade);
    this.breathing.setLevel(0, fade);
    this.panicBreathing.setLevel(0, fade);
    this.heartbeat.setLevel(0, fade);
    this.song?.setLevel(0, fade);
    this.house.setLevel(0, fade);
    this.cellar.setLevel(0, fade);
    this.corridor.setLevel(0, fade);
    this.tinnitus.setLevel(0, fade);
    this.crying.setLevel(0, fade);
    this.audio.stopVoice(this.corridorThoughts, fade);
    for (const { loop } of this.markerLoops) loop.setLevel(0, fade);
    for (const { emitter } of this.markerRingers) emitter.stop();
    this.nanny?.voice.stop();
    this.screamVoice?.stop();
  }

  private setTinnitus(active: boolean): void {
    const s = this.settings;
    this.tinnitusActive = active;
    this.tinnitusRinging = active;
    this.tinnitusTime = 0;
    this.tinnitus.setLevel(active ? 1 : 0, active ? s.tinnitusFadeIn : 0);
    this.applyBusLevels(active ? 0.5 : 0);
    this.applyMuffle();
  }

  // Once the ringing starts to fade the world comes back at full volume, still muffled
  private updateTinnitus(): void {
    if (!this.tinnitusRinging) return;

    const s = this.settings;
    this.tinnitusTime += this.time.delta;
    if (this.tinnitusTime < s.tinnitusFadeIn + s.tinnitusHold) return;

    this.tinnitusRinging = false;
    this.tinnitus.setLevel(0, s.tinnitusFadeOut);
    this.applyBusLevels(s.tinnitusFadeOut);
  }

  // The scream sweeps the world aside until it ends; while it rings the tinnitus mutes the nanny
  // and pushes the rest away
  private applyBusLevels(fade: number): void {
    const ringing = this.tinnitusRinging && this.running;
    for (const bus of LEVEL_BUSES) {
      let level = ringing ? this.settings.tinnitusVolume : 1;
      if (bus === "nanny" && (this.tinnitusRinging || this.nanny?.silenced))
        level = 0;
      if (this.screamDucking && DUCKED_BUSES.includes(bus)) level = 0;
      this.audio.setBusLevel(bus, level, fade);
    }
  }

  // Covered ears dull the world buses, so does the tinnitus during a run: the stronger muffle wins
  private applyMuffle(): void {
    const s = this.settings;
    const covered = this.earsCovered ? s.earsCoverMuffle : null;
    // The ringing and the body are inside the head: covering or damaged ears must not dull them
    this.audio.setBusMuffle("ui", null);
    this.audio.setBusMuffle("body", null);

    // The ringing dulls the whole world, only during a run so the title stays clean
    let world = covered;
    if (this.tinnitusActive && this.running) {
      world = Math.min(world ?? s.tinnitusMuffle, s.tinnitusMuffle);
    }
    for (const bus of WORLD_BUSES) this.audio.setBusMuffle(bus, world);
  }

  // Panic breathing takes over from the normal one; a covered mouth silences both
  private updateBreathing(): void {
    const mouth = this.senses.mouth;
    if (this.senses.nannyNear) this.panicIn = this.settings.panicDuration;
    else this.panicIn = Math.max(0, this.panicIn - this.time.delta);

    const panicking = this.panicIn > 0 && !this.inCorridor;
    const open = mouth.cover.covered ? 0 : 1;
    this.panicBreathing.setLevel(panicking ? open : 0, 0.3);
    const s = this.settings;
    if (this.inCorridor) {
      this.breathing.setLevel(
        mouth.calmLevel * s.corridorBreathingVolume * open,
        1
      );
      return;
    }
    const proximity =
      mouth.enabled && !this.experience.debug.acousticsUi
        ? this.nannyProximity()
        : 0;
    const level = Math.max(mouth.breathing * s.breathingCalmVolume, proximity);
    this.breathing.setLevel(panicking ? 0 : level * open, 0.3);
  }

  // From cryFrom the doll cries; once the madness is full it cries until death
  private updateCrying(): void {
    const s = this.settings;
    const crying = this.madCrying || this.senses.eyes.madness >= s.cryFrom;
    this.crying.setLevel(crying ? 1 : 0, s.cryFade);
  }

  private madnessHeartbeat(): number {
    const from = this.settings.madHeartFrom;
    return Math.max(0, (this.senses.eyes.madness - from) / (1 - from));
  }

  // Haunted: the thoughts loop and swell with eyes.haunt; when the haunt ends they fade out
  private updateThoughts(): void {
    const eyes = this.senses.eyes;
    const s = this.settings;
    if (!eyes.haunted) {
      if (this.thoughtsHaunted) {
        this.thoughtsHaunted = false;
        this.thoughtsLevel = 0;
        this.audio.stopVoice(this.thoughts, s.thoughtsCoverFade);
      }
      return;
    }

    if (!this.thoughtsHaunted) {
      this.thoughtsHaunted = true;
      this.thoughtsLevel = s.thoughtsStartVolume;
    }
    if (!this.thoughts.isPlaying) return;
    if (!this.thoughts.getLoop()) this.thoughts.setLoop(true);

    const target =
      s.thoughtsStartVolume +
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
    if (this.nanny.playerOnDifferentFloor) return 0;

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

    this.updateBreathing();

    const eyesCovered = this.senses.eyes.cover.covered;
    if (eyesCovered && !this.eyesCovered) {
      this.audio.play("coverWhoosh");
      this.audio.stopVoice(this.thoughts, s.thoughtsCoverFade);
    }
    this.eyesCovered = eyesCovered;
    this.updateCrying();
    this.updateTinnitus();
    this.updateThoughts();

    const earsCovered = this.senses.ears.cover.covered;
    if (earsCovered !== this.earsCovered) {
      this.earsCovered = earsCovered;
      if (earsCovered) this.audio.play("coverWhoosh");
      this.applyMuffle();
    }

    const mouthCovered = this.senses.mouth.cover.covered;
    if (mouthCovered && !this.mouthCovered) this.audio.play("coverWhoosh");
    this.mouthCovered = mouthCovered;

    const inCellar = this.player.position.y < s.cellarBelow;
    if (inCellar !== this.inCellar) {
      this.inCellar = inCellar;
      this.setAmbience("game");
    }

    if (!this.experience.debug.acousticsUi) {
      const target = Math.max(this.nannyProximity(), this.madnessHeartbeat());
      const step = Math.min(1, s.heartbeatResponse * this.time.delta);
      this.heartbeatLevel += (target - this.heartbeatLevel) * step;
      this.heartbeat.setLevel(this.heartbeatLevel, 0.1);
      this.heartbeat.setRate(
        1 + (s.heartbeatMaxRate - 1) * this.heartbeatLevel
      );
      this.heartbeat.setLoopEnd(
        s.heartbeatPeriodFar +
          (s.heartbeatPeriodNear - s.heartbeatPeriodFar) * this.heartbeatLevel
      );
      this.updateApproach();
    }
    this.updateRingers();

    this.updateSong();
    if (this.corridorRadio.isPlaying) this.updateCorridorRadio();
  }

  public reset(): void {
    this.screamVoice?.stop();
    this.audio.stopVoice(this.cue);
    this.audio.stopVoice(this.corridorRadio);
    this.audio.stopVoice(this.thoughts);
    this.audio.stopVoice(this.approach);
    this.crying.setLevel(0, 0);
    this.audio.stopVoice(this.corridorThoughts);
    this.madCrying = false;
    this.panicBreathing.setLevel(0, 0);
    this.panicIn = 0;
    this.nannyNear = false;
    this.earsCovered = false;
    this.screamDucking = false;
    this.tinnitusPending = false;
    this.setTinnitus(false);
    this.heartbeatLevel = 0;
    this.inCellar = false;
    this.inCorridor = false;
    this.eyesCovered = false;
    this.mouthCovered = false;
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
      this.corridor,
      this.breathing,
      this.panicBreathing,
      this.heartbeat,
      this.tinnitus,
      this.crying,
      ...this.markerLoops.map(({ loop }) => loop),
      ...(this.song ? [this.song] : []),
    ];
    for (const loop of loops) this.audio.releaseLoop(loop);
    this.audio.releaseVoice(this.thoughts);
    this.audio.releaseVoice(this.corridorThoughts);
    this.audio.releaseVoice(this.approach);
    this.audio.releaseVoice(this.cue);
    this.corridorRadio.parent?.remove(this.corridorRadio);
    this.audio.releaseSpatialVoice(this.corridorRadio);
    for (const { emitter } of this.markerRingers) emitter.destroy();
    this.screamVoice?.destroy();
    this.debugFolder?.dispose();
  }
}
