import * as THREE from "three";
import type House from "../World/House";
import type Usable from "./Usable";

const CLIMB_SPEED = 1.45;
const ENTRY_RADIUS = 0.9;
const ENTRY_HEIGHT_TOLERANCE = 0.15;

export default class CellarLadder {
  public readonly entries: readonly Usable[];
  private readonly route: readonly THREE.Vector3[];
  private next = -1;
  private direction = 1;

  public static fromHouse(house: House): CellarLadder | null {
    if (house.findByPrefix("LADDER_cellarTop").length === 0) return null;
    return new CellarLadder(house);
  }

  private constructor(house: House) {
    const point = (name: string) =>
      house
        .getMarker(`LADDER_cellar${name}`)
        .getWorldPosition(new THREE.Vector3());

    this.entries = [
      { id: "cellarDescend", aimPoint: point("TopAim") },
      { id: "cellarAscend", aimPoint: point("BottomAim") },
    ];
    this.route = [
      point("Top"),
      point("UpperRung"),
      point("LowerRung"),
      point("Bottom"),
    ];
  }

  public get active(): boolean {
    return this.next !== -1;
  }

  public containsHeight(y: number): boolean {
    return y <= this.route[0].y - 1.2;
  }

  public start(id: string, position: THREE.Vector3): boolean {
    const descending = id === this.entries[0].id;
    if (!descending && id !== this.entries[1].id) return false;

    const entry = descending ? 0 : this.route.length - 1;
    const start = this.route[entry];
    if (
      Math.abs(position.y - start.y) > ENTRY_HEIGHT_TOLERANCE ||
      position.distanceToSquared(start) > ENTRY_RADIUS * ENTRY_RADIUS
    ) {
      return false;
    }

    this.next = entry;
    this.direction = descending ? 1 : -1;
    return true;
  }

  public update(position: THREE.Vector3, delta: number): void {
    let remaining = CLIMB_SPEED * delta;
    while (this.active && remaining > 0) {
      const target = this.route[this.next];
      const distance = position.distanceTo(target);
      if (distance > remaining) {
        position.lerp(target, remaining / distance);
        return;
      }

      position.copy(target);
      remaining -= distance;
      this.next += this.direction;
      if (this.next === this.route.length) this.reset();
    }
  }

  public reset(): void {
    this.next = -1;
  }
}
