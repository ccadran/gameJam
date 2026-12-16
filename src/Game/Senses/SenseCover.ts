export default class SenseCover {
  public threshold = 0.5;
  public maxDuration: number;
  public rechargeDuration: number;
  public unlockReserve = 0.3;

  public reserve = 1;
  public exhausted = false;
  public covered = false;

  constructor(maxDuration: number, rechargeDuration: number) {
    this.maxDuration = maxDuration;
    this.rechargeDuration = rechargeDuration;
  }

  public update(value: number, delta: number): boolean {
    const wantsCover = value >= this.threshold;
    let justExhausted = false;

    if (this.exhausted && this.reserve >= this.unlockReserve) {
      this.exhausted = false;
    }

    this.covered = wantsCover && !this.exhausted;

    if (this.covered) {
      this.reserve -= delta / this.maxDuration;
      if (this.reserve <= 0) {
        this.reserve = 0;
        this.exhausted = true;
        this.covered = false;
        justExhausted = true;
      }
    } else {
      this.reserve = Math.min(1, this.reserve + delta / this.rechargeDuration);
    }

    return justExhausted;
  }

  public reset(): void {
    this.reserve = 1;
    this.exhausted = false;
    this.covered = false;
  }
}
