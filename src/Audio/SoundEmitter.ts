import * as THREE from "three";
import Experience from "../Experience/Experience";
import type AudioManager from "./AudioManager";
import type { SoundName } from "./sounds";

const OPEN_FREQUENCY = 20000;
const FREQUENCY_EPSILON = 50;

export default class SoundEmitter {
  private audio: AudioManager;
  private object: THREE.Object3D;
  private voices: THREE.PositionalAudio[] = [];
  private filters: BiquadFilterNode[] = [];
  private cutoffs: number[] = [];
  private nextVoice = 0;
  private frequency = OPEN_FREQUENCY;
  private worldPosition = new THREE.Vector3();
  private offset = new THREE.Vector3();
  private toEmitter = new THREE.Vector3();

  constructor(object: THREE.Object3D, voiceCount = 3) {
    this.audio = new Experience().audio;
    this.object = object;

    this.setVoices(voiceCount);
    this.audio.addEmitter(this);
  }

  private setVoices(count: number): void {
    for (let i = 0; i < count; i++) {
      const voice = this.audio.createSpatialVoice();
      const filter = this.audio.context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = OPEN_FREQUENCY;
      voice.setFilter(filter);
      this.object.add(voice);
      this.voices.push(voice);
      this.filters.push(filter);
      this.cutoffs.push(OPEN_FREQUENCY);
    }
  }

  public play(
    name: SoundName,
    volume = 1,
    cutoff = OPEN_FREQUENCY,
    offset?: THREE.Vector3
  ): void {
    const index = this.nextVoice;
    const voice = this.voices[index];
    this.nextVoice = (index + 1) % this.voices.length;
    if (offset) this.offset.copy(offset);
    else this.offset.set(0, 0, 0);
    voice.position.copy(this.offset);
    if (this.cutoffs[index] !== cutoff) {
      this.cutoffs[index] = cutoff;
      const frequency = this.filters[index].frequency;
      const now = this.audio.context.currentTime;
      frequency.cancelScheduledValues(now);
      frequency.setValueAtTime(Math.min(cutoff, this.frequency), now);
    }
    this.audio.playOn(voice, name, volume);
  }

  public stop(): void {
    for (const voice of this.voices) if (voice.isPlaying) voice.stop();
  }

  public fadeOut(fade: number): void {
    for (const voice of this.voices) this.audio.stopVoice(voice, fade);
  }

  // Speakers can't render front/back, so sounds behind the listener are dulled instead
  public update(
    listenerPosition: THREE.Vector3,
    forward: THREE.Vector3,
    rearFrequency: number | null
  ): void {
    let frequency = OPEN_FREQUENCY;

    if (rearFrequency !== null) {
      this.object.localToWorld(this.worldPosition.copy(this.offset));
      this.toEmitter.subVectors(this.worldPosition, listenerPosition);
      const length = this.toEmitter.length();
      const behind =
        length > 0 ? Math.max(0, -this.toEmitter.dot(forward) / length) : 0;
      frequency = OPEN_FREQUENCY * (rearFrequency / OPEN_FREQUENCY) ** behind;
    }

    if (Math.abs(frequency - this.frequency) < FREQUENCY_EPSILON) return;

    this.frequency = frequency;
    const now = this.audio.context.currentTime;
    for (let index = 0; index < this.filters.length; index++) {
      this.filters[index].frequency.setTargetAtTime(
        Math.min(this.cutoffs[index], frequency),
        now,
        0.05
      );
    }
  }

  public destroy(): void {
    this.stop();
    for (const voice of this.voices) {
      this.object.remove(voice);
      this.audio.releaseSpatialVoice(voice);
    }
    this.audio.removeEmitter(this);
  }
}
