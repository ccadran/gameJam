import type * as THREE from "three";

const LEVEL_EPSILON = 0.005;
const RATE_EPSILON = 0.01;
const LOOP_END_EPSILON = 0.005;

export default class SoundLoop {
  public readonly instance: THREE.Audio<AudioNode>;

  private baseVolume: number;
  private level = 0;
  private rate = 1;
  private loopEnd = 0;

  constructor(instance: THREE.Audio<AudioNode>, baseVolume: number) {
    this.instance = instance;
    this.baseVolume = baseVolume;
    this.instance.gain.gain.value = 0;
  }

  public setLevel(level: number, fade = 0.05): void {
    if (Math.abs(level - this.level) < LEVEL_EPSILON) return;

    this.level = level;
    this.instance.gain.gain.setTargetAtTime(
      level * this.baseVolume,
      this.instance.context.currentTime,
      Math.max(fade / 3, 0.001)
    );
  }

  public setRate(rate: number): void {
    if (Math.abs(rate - this.rate) < RATE_EPSILON) return;

    this.rate = rate;
    this.instance.setPlaybackRate(rate);
  }

  // Loops only the start of the buffer, up to `seconds` (0: the whole buffer). Applied to the
  // playing source too, so a rhythm can speed up without the pitch rising
  public setLoopEnd(seconds: number): void {
    if (Math.abs(seconds - this.loopEnd) < LOOP_END_EPSILON) return;

    this.loopEnd = seconds;
    this.instance.setLoopEnd(seconds);
    const source = this.instance.source as AudioBufferSourceNode | null;
    if (source) source.loopEnd = seconds;
  }

  public destroy(): void {
    if (this.instance.isPlaying) this.instance.stop();
    this.instance.removeFromParent();
    this.instance.gain.disconnect();
  }
}
