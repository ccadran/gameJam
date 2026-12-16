import * as THREE from "three";
import type { ButtonApi, FolderApi } from "tweakpane";
import Experience from "../Experience/Experience";
import type Resources from "../Utils/Resources";
import type SoundEmitter from "./SoundEmitter";
import SoundLoop from "./SoundLoop";
import type { AudioBus, SoundDefinition, SoundName } from "./sounds";

const BUSES: readonly AudioBus[] = [
  "ambience",
  "sfx",
  "body",
  "nanny",
  "scream",
  "ui",
];
const OPEN_FREQUENCY = 20000;
const VOICE_COUNT = 12;
const SPATIAL_VOICE_COUNT = 8;
const HALF_PI = Math.PI / 2;
const UNLOCK_EVENTS = ["keydown", "pointerdown", "touchstart"] as const;

interface Bus {
  gain: GainNode;
  filter: BiquadFilterNode;
  mix: number;
  level: number;
}

export default class AudioManager {
  public readonly settings = {
    masterVolume: 1,
    panningModel: "equalpower" as PanningModelType,
    rearMuffle: true,
    rearFrequency: 1500,
  };
  // Sounds with a panWidth, by name, tunable in debug
  public readonly panWidths: Record<string, number> = {};
  public readonly listener = new THREE.AudioListener();
  public readonly context: AudioContext;
  public debugFolder: FolderApi | null = null;

  private resources: Resources;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private definitions = new Map<string, SoundDefinition>();
  private buses = {} as Record<AudioBus, Bus>;
  private voices: THREE.Audio[] = [];
  private spatialVoices: THREE.PositionalAudio[] = [];
  private nextVoice = 0;
  private nextSpatialVoice = 0;
  private positional = new Set<THREE.PositionalAudio>();
  private loops: SoundLoop[] = [];
  private pendingLoops: THREE.Audio<AudioNode>[] = [];
  private emitters = new Set<SoundEmitter>();
  private unlocked = false;
  private paused = false;
  private muted = false;
  private muteButton: ButtonApi | null = null;
  private listenerPosition = new THREE.Vector3();
  private forward = new THREE.Vector3();
  private listenerInverse = new THREE.Matrix4();

  constructor(sounds: readonly SoundDefinition[]) {
    const experience = new Experience();
    this.resources = experience.resources;
    this.scene = experience.scene;
    this.camera = experience.camera.instance;
    this.context = this.listener.context;
    this.camera.add(this.listener);

    for (const sound of sounds) {
      this.definitions.set(sound.name, sound);
      if (sound.panWidth) this.panWidths[sound.name] = sound.panWidth;
    }

    this.setBuses();
    this.setVoices();
    this.setUnlock();
    this.setDebug();
  }

  private setBuses(): void {
    for (const name of BUSES) {
      const gain = this.context.createGain();
      const filter = this.context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = OPEN_FREQUENCY;
      gain.connect(filter);
      filter.connect(this.listener.getInput());
      this.buses[name] = { gain, filter, mix: 1, level: 1 };
    }
  }

  private setVoices(): void {
    for (let i = 0; i < VOICE_COUNT; i++) {
      this.voices.push(new THREE.Audio(this.listener));
    }
    for (let i = 0; i < SPATIAL_VOICE_COUNT; i++) {
      const voice = this.createSpatialVoice();
      this.scene.add(voice);
      this.spatialVoices.push(voice);
    }
  }

  // Browsers keep the context suspended until a user gesture
  private setUnlock(): void {
    this.unlocked = this.context.state === "running";
    for (const event of UNLOCK_EVENTS) {
      window.addEventListener(event, this.unlock);
    }
  }

  private unlock = (): void => {
    this.unlocked = true;
    if (!this.paused && this.context.state === "suspended") {
      void this.context.resume();
    }
    for (const audio of this.pendingLoops) audio.play();
    this.pendingLoops.length = 0;
  };

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui) return;

    const muteButton = ui.addButton({ title: "Mute", index: 0 });
    this.muteButton = muteButton;
    muteButton.on("click", () => {
      this.muted = !this.muted;
      muteButton.title = this.muted ? "Unmute" : "Mute";
      this.applyMasterVolume();
    });

    const context = this.context;
    const status = {
      get state() {
        return context.state;
      },
    };

    this.debugFolder = ui.addFolder({ title: "Audio", expanded: false });
    this.debugFolder.addBinding(status, "state", { readonly: true });
    this.debugFolder
      .addBinding(this.settings, "masterVolume", { min: 0, max: 1 })
      .on("change", () => this.applyMasterVolume());
    this.debugFolder
      .addBinding(this.settings, "panningModel", {
        options: { equalpower: "equalpower", HRTF: "HRTF" },
      })
      .on("change", () => this.applyPanningModel());
    this.debugFolder.addBinding(this.settings, "rearMuffle");
    this.debugFolder.addBinding(this.settings, "rearFrequency", {
      min: 200,
      max: 8000,
    });

    const widths = this.debugFolder.addFolder({ title: "Pan width" });
    for (const name of Object.keys(this.panWidths)) {
      widths.addBinding(this.panWidths, name, { min: 1, max: 3 });
    }

    const buses = this.debugFolder.addFolder({ title: "Buses" });
    for (const name of BUSES) {
      buses
        .addBinding(this.buses[name], "mix", { label: name, min: 0, max: 1 })
        .on("change", () => this.applyBusGain(name, 0.05));
    }

    const test = this.debugFolder.addFolder({
      title: "Test sounds",
      expanded: false,
    });
    for (const name of this.definitions.keys()) {
      test
        .addButton({ title: name })
        .on("click", () => this.play(name as SoundName));
    }
  }

  private applyMasterVolume(): void {
    this.listener.setMasterVolume(this.muted ? 0 : this.settings.masterVolume);
  }

  public has(name: string): name is SoundName {
    return this.definitions.has(name);
  }

  public createSpatialVoice(): THREE.PositionalAudio {
    const voice = new THREE.PositionalAudio(this.listener);
    voice.panner.panningModel = this.settings.panningModel;
    this.positional.add(voice);
    return voice;
  }

  public releaseSpatialVoice(voice: THREE.PositionalAudio): void {
    this.positional.delete(voice);
    voice.disconnect();
    voice.gain.disconnect();
  }

  // Pooled one-shots only: loops and dedicated voices are left to their owners
  public stopOneShots(): void {
    for (const voice of this.voices) if (voice.isPlaying) voice.stop();
    for (const voice of this.spatialVoices) if (voice.isPlaying) voice.stop();
  }

  public createVoice(): THREE.Audio {
    return new THREE.Audio(this.listener);
  }

  public releaseVoice(voice: THREE.Audio): void {
    if (voice.isPlaying) voice.stop();
    voice.disconnect();
    voice.gain.disconnect();
  }

  // Cutting a waveform mid-cycle clicks: a few milliseconds of fade still sounds like a hard stop
  public stopVoice(voice: THREE.Audio<AudioNode>, fade = 0.03): void {
    if (!voice.isPlaying) return;

    // Time constant of fade / 5: the gain is under 1% when the source stops
    voice.gain.gain.setTargetAtTime(0, this.context.currentTime, fade / 5);
    voice.stop(fade);
  }

  public addEmitter(emitter: SoundEmitter): void {
    this.emitters.add(emitter);
  }

  public removeEmitter(emitter: SoundEmitter): void {
    this.emitters.delete(emitter);
  }

  public getPanWidth(name: SoundName): number {
    return this.panWidths[name] ?? 1;
  }

  // Moves a world position around the listener (same distance and height) so the panner hears its
  // azimuth multiplied by width
  public widenPan(position: THREE.Vector3, width: number): void {
    if (width === 1) return;
    const listener = this.listener.matrixWorld;
    position.applyMatrix4(this.listenerInverse.copy(listener).invert());
    const horizontal = Math.hypot(position.x, position.z);
    if (horizontal > 1e-4) {
      const azimuth = Math.atan2(position.x, -position.z);
      const behind = Math.abs(azimuth) > HALF_PI;
      // The panner mirrors rear sources to the front: widen the angle from the side axis
      const lateral = behind ? Math.PI - Math.abs(azimuth) : Math.abs(azimuth);
      const widened = Math.min(HALF_PI, lateral * width);
      const angle = Math.sign(azimuth) * (behind ? Math.PI - widened : widened);
      position.x = Math.sin(angle) * horizontal;
      position.z = -Math.cos(angle) * horizontal;
    }
    position.applyMatrix4(listener);
  }

  private applyPanningModel(): void {
    for (const voice of this.positional) {
      voice.panner.panningModel = this.settings.panningModel;
    }
  }

  private canPlay(): boolean {
    return this.unlocked && !this.paused;
  }

  // The definition's volume, for owners that drive a voice's volume themselves
  public getVolume(name: SoundName): number {
    return this.definitions.get(name)?.volume ?? 1;
  }

  // Longest variant, in seconds, at the normal playback rate; null if the sound failed to load
  public getDuration(name: SoundName): number | null {
    const buffers = this.resources.getAudio(name);
    if (buffers.length === 0) return null;

    let duration = 0;
    for (const buffer of buffers)
      duration = Math.max(duration, buffer.duration);
    return duration;
  }

  private pickBuffer(name: SoundName): AudioBuffer | null {
    const buffers = this.resources.getAudio(name);
    if (buffers.length === 0) return null;

    return buffers[Math.floor(Math.random() * buffers.length)];
  }

  private route(audio: THREE.Audio<AudioNode>, bus: AudioBus): void {
    audio.gain.disconnect();
    audio.gain.connect(this.buses[bus].gain);
  }

  private setDistance(
    voice: THREE.PositionalAudio,
    definition: SoundDefinition
  ): void {
    voice.setRefDistance(definition.refDistance ?? 1);

    // Pooled voices are shared between sounds, so every field is set each time
    if (definition.maxDistance !== undefined) {
      voice.setDistanceModel("linear");
      voice.setMaxDistance(definition.maxDistance);
      voice.setRolloffFactor(1);
    } else {
      voice.setDistanceModel("inverse");
      voice.setRolloffFactor(definition.rolloff ?? 1);
    }
  }

  public playOn(
    voice: THREE.Audio<AudioNode>,
    name: SoundName,
    volume = 1
  ): void {
    if (!this.canPlay()) return;

    const definition = this.definitions.get(name);
    const buffer = this.pickBuffer(name);
    if (!definition || !buffer) return;

    if (voice.isPlaying) voice.stop();
    // A source faded out by stopVoice keeps running until its scheduled stop: cut it before the gain comes back up
    else (voice.source as AudioScheduledSourceNode | null)?.stop();
    voice.setBuffer(buffer);
    voice.setLoop(false);
    this.route(voice, definition.bus);
    if (voice instanceof THREE.PositionalAudio) {
      this.setDistance(voice, definition);
    }

    const variation = definition.pitchVariation ?? 0;
    voice.setPlaybackRate(1 + (Math.random() * 2 - 1) * variation);
    voice.setVolume(definition.volume * volume);
    voice.play();
  }

  public play(name: SoundName, volume = 1): void {
    const voice = this.voices[this.nextVoice];
    this.nextVoice = (this.nextVoice + 1) % this.voices.length;
    this.playOn(voice, name, volume);
  }

  public playAt(name: SoundName, position: THREE.Vector3, volume = 1): void {
    const voice = this.spatialVoices[this.nextSpatialVoice];
    this.nextSpatialVoice =
      (this.nextSpatialVoice + 1) % this.spatialVoices.length;
    voice.position.copy(position);
    this.playOn(voice, name, volume);
    voice.updateMatrixWorld();
  }

  // Loops start once and are only faded afterwards, so they never restart out of sync
  public createLoop(name: SoundName, parent?: THREE.Object3D): SoundLoop {
    const definition = this.definitions.get(name)!;
    const audio = parent
      ? this.createSpatialVoice()
      : new THREE.Audio(this.listener);
    const loop = new SoundLoop(audio, definition.volume);

    this.route(audio, definition.bus);
    if (audio instanceof THREE.PositionalAudio) {
      this.setDistance(audio, definition);
      parent?.add(audio);
    }

    const buffer = this.pickBuffer(name);
    if (buffer) {
      audio.setBuffer(buffer);
      audio.setLoop(true);
      if (this.unlocked) audio.play();
      else this.pendingLoops.push(audio);
    }

    this.loops.push(loop);
    return loop;
  }

  public releaseLoop(loop: SoundLoop): void {
    loop.destroy();
    const pending = this.pendingLoops.indexOf(loop.instance);
    if (pending !== -1) this.pendingLoops.splice(pending, 1);
    if (loop.instance instanceof THREE.PositionalAudio) {
      this.positional.delete(loop.instance);
    }
    this.loops.splice(this.loops.indexOf(loop), 1);
  }

  public setBusLevel(bus: AudioBus, level: number, fade = 0.1): void {
    this.buses[bus].level = level;
    this.applyBusGain(bus, fade);
  }

  public setBusMuffle(
    bus: AudioBus,
    frequency: number | null,
    fade = 0.1
  ): void {
    this.buses[bus].filter.frequency.setTargetAtTime(
      frequency ?? OPEN_FREQUENCY,
      this.context.currentTime,
      Math.max(fade / 3, 0.001)
    );
  }

  private applyBusGain(name: AudioBus, fade: number): void {
    const bus = this.buses[name];
    bus.gain.gain.setTargetAtTime(
      bus.mix * bus.level,
      this.context.currentTime,
      Math.max(fade / 3, 0.001)
    );
  }

  public pause(): void {
    this.paused = true;
    void this.context.suspend();
  }

  public resume(): void {
    this.paused = false;
    if (this.unlocked) void this.context.resume();
  }

  public update(): void {
    const rearFrequency = this.settings.rearMuffle
      ? this.settings.rearFrequency
      : null;
    this.camera.getWorldPosition(this.listenerPosition);
    this.camera.getWorldDirection(this.forward);

    for (const emitter of this.emitters) {
      emitter.update(this.listenerPosition, this.forward, rearFrequency);
    }
  }

  public destroy(): void {
    this.muteButton?.dispose();
    for (const event of UNLOCK_EVENTS) {
      window.removeEventListener(event, this.unlock);
    }
    for (const voice of this.voices) if (voice.isPlaying) voice.stop();
    for (const voice of this.spatialVoices) {
      if (voice.isPlaying) voice.stop();
      this.scene.remove(voice);
    }
    for (const loop of [...this.loops]) this.releaseLoop(loop);
    this.camera.remove(this.listener);
    this.debugFolder?.dispose();
  }
}
