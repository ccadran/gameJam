import EventEmitter from "../../Utils/EventEmitter";
import SenseCover from "./SenseCover";

export default class Mouth extends EventEmitter<{ gasp: void }> {
  public readonly cover = new SenseCover(12, 5);
  public calmLevel = 0.25;
  public panicLevel = 1;
  public riseSpeed = 0.5;
  public fallSpeed = 0.2;
  public gaspDuration = 1.5;

  public breathing = 0;
  public gasping = false;

  private breathingEnabled = true;
  private intensity = 0;
  private gaspTime = 0;

  constructor() {
    super();
    this.reset();
  }

  public get enabled(): boolean {
    return this.breathingEnabled;
  }

  public set enabled(value: boolean) {
    if (this.breathingEnabled === value) return;
    this.breathingEnabled = value;
    this.reset();
  }

  public update(value: number, nannyNear: boolean, delta: number): void {
    if (!this.breathingEnabled) return;
    if (this.cover.update(value, delta)) {
      this.gasping = true;
      this.gaspTime = 0;
      this.trigger("gasp");
    }

    const target = nannyNear ? this.panicLevel : this.calmLevel;
    const speed = target > this.intensity ? this.riseSpeed : this.fallSpeed;
    const step = speed * delta;
    const diff = target - this.intensity;
    this.intensity += Math.max(-step, Math.min(step, diff));

    if (this.gasping) {
      this.gaspTime += delta;
      if (this.gaspTime >= this.gaspDuration) this.gasping = false;
    }

    if (this.gasping) this.breathing = 1;
    else this.breathing = this.cover.covered ? 0 : this.intensity;
  }

  public reset(): void {
    this.cover.reset();
    this.intensity = this.calmLevel;
    this.breathing = this.breathingEnabled ? this.calmLevel : 0;
    this.gasping = false;
    this.gaspTime = 0;
  }
}
