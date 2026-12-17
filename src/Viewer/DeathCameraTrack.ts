import * as THREE from "three";

export type Vec3 = [number, number, number];

// Offsets are in her frame: x right, y up, z forward. `position` moves the
// camera from the middle of her hands, `look` moves the aimed point from her head.
export interface CameraKey {
  time: number;
  position: Vec3;
  look: Vec3;
}

const STORAGE_KEY = "hush-death-camera-track";

export default class DeathCameraTrack {
  public keys: CameraKey[] = DeathCameraTrack.defaults();

  public static defaults(): CameraKey[] {
    // Found with the playground's analysis: no hand in view once she holds the
    // doll, no roll, and no sudden turn of the gaze. During the wind-up (hands
    // overhead) the doll looks up and past her, instead of at the back of her
    // head, which the hands pass over.
    return [
      { time: 0.2, position: [0, 0, 0], look: [0, 0.15, 0] },
      { time: 0.7, position: [0, 0.2, 0.3], look: [0, 1.2, 1] },
      { time: 1.35, position: [0, 0.2, 0.3], look: [0, 1.2, 1] },
      { time: 1.8, position: [0, 0, 0], look: [0, 0.15, 0] },
      { time: 4.63, position: [0, 0, 0], look: [0, 0.15, 0] },
    ];
  }

  public evaluate(
    time: number,
    position: THREE.Vector3,
    look: THREE.Vector3
  ): void {
    const keys = this.keys;
    const first = keys[0];
    const last = keys[keys.length - 1];
    if (time <= first.time) return this.set(first, first, 0, position, look);
    if (time >= last.time) return this.set(last, last, 0, position, look);

    let i = 0;
    while (keys[i + 1].time < time) i++;
    const a = keys[i];
    const b = keys[i + 1];
    const u = THREE.MathUtils.smoothstep(time, a.time, b.time);
    this.set(a, b, u, position, look);
  }

  public add(time: number): CameraKey {
    const position = new THREE.Vector3();
    const look = new THREE.Vector3();
    this.evaluate(time, position, look);
    const key: CameraKey = {
      time,
      position: position.toArray() as Vec3,
      look: look.toArray() as Vec3,
    };
    this.keys.push(key);
    this.sort();
    return key;
  }

  public remove(key: CameraKey): void {
    if (this.keys.length <= 1) return;
    this.keys = this.keys.filter((k) => k !== key);
  }

  public sort(): void {
    this.keys.sort((a, b) => a.time - b.time);
  }

  public reset(): void {
    this.keys = DeathCameraTrack.defaults();
  }

  public toJSON(): string {
    return JSON.stringify(this.keys, null, 1);
  }

  // Returns false and keeps the current keys when the text isn't a valid track
  public fromJSON(text: string): boolean {
    try {
      const data: unknown = JSON.parse(text);
      if (!Array.isArray(data) || data.length === 0) return false;
      const valid = data.every(
        (k) =>
          typeof k?.time === "number" &&
          Array.isArray(k.position) &&
          k.position.length === 3 &&
          Array.isArray(k.look) &&
          k.look.length === 3
      );
      if (!valid) return false;
      this.keys = data as CameraKey[];
      this.sort();
      return true;
    } catch {
      return false;
    }
  }

  public save(): void {
    localStorage.setItem(STORAGE_KEY, this.toJSON());
  }

  public load(): void {
    const text = localStorage.getItem(STORAGE_KEY);
    if (text) this.fromJSON(text);
  }

  private set(
    a: CameraKey,
    b: CameraKey,
    u: number,
    position: THREE.Vector3,
    look: THREE.Vector3
  ): void {
    position.set(
      THREE.MathUtils.lerp(a.position[0], b.position[0], u),
      THREE.MathUtils.lerp(a.position[1], b.position[1], u),
      THREE.MathUtils.lerp(a.position[2], b.position[2], u)
    );
    look.set(
      THREE.MathUtils.lerp(a.look[0], b.look[0], u),
      THREE.MathUtils.lerp(a.look[1], b.look[1], u),
      THREE.MathUtils.lerp(a.look[2], b.look[2], u)
    );
  }
}
