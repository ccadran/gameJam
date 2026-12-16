import * as THREE from "three";
import type { Axis2D } from "../../Input/InputState";
import type House from "../World/House";

const CLIMB_SPEED = 1.45;
const STICK_THRESHOLD = 0.15;
const ENTRY_DEPTH = 0.38;
const ENTRY_HALF_WIDTH = 0.5;
const ENTRY_HEIGHT_TOLERANCE = 0.15;
const SAFE_DEPTH = 1.2;

type Entry = {
  landing: THREE.Vector3;
  firstRung: THREE.Vector3;
  lastRung: THREE.Vector3;
  exit: THREE.Vector3;
  headingX: number;
  headingZ: number;
  climbLength: number;
  exitLength: number;
};

export default class CellarLadder {
  private readonly top: Entry;
  private readonly bottom: Entry;
  private readonly entryPosition = new THREE.Vector3();
  private entry: Entry | null = null;
  private distance = 0;
  private entryLength = 0;
  private stickX = 0;
  private stickY = 0;
  private waitForRelease = false;

  public static fromHouse(house: House): CellarLadder | null {
    if (house.findByPrefix("LADDER_cellarTop").length === 0) return null;
    return new CellarLadder(house);
  }

  private constructor(house: House) {
    const point = (name: string) =>
      house
        .getMarker(`LADDER_cellar${name}`)
        .getWorldPosition(new THREE.Vector3());

    const top = point("Top");
    const upperRung = point("UpperRung");
    const lowerRung = point("LowerRung");
    const bottom = point("Bottom");
    this.top = this.makeEntry(top, upperRung, lowerRung, bottom);
    this.bottom = this.makeEntry(bottom, lowerRung, upperRung, top);
  }

  private makeEntry(
    landing: THREE.Vector3,
    firstRung: THREE.Vector3,
    lastRung: THREE.Vector3,
    exit: THREE.Vector3
  ): Entry {
    const dx = firstRung.x - landing.x;
    const dz = firstRung.z - landing.z;
    const length = Math.hypot(dx, dz);
    return {
      landing,
      firstRung,
      lastRung,
      exit,
      headingX: dx / length,
      headingZ: dz / length,
      climbLength: firstRung.distanceTo(lastRung),
      exitLength: lastRung.distanceTo(exit),
    };
  }

  public containsHeight(y: number): boolean {
    return y <= this.top.landing.y - SAFE_DEPTH;
  }

  private isAtEntry(position: THREE.Vector3, entry: Entry): boolean {
    const dx = position.x - entry.landing.x;
    const dz = position.z - entry.landing.z;
    return (
      Math.abs(position.y - entry.landing.y) <= ENTRY_HEIGHT_TOLERANCE &&
      Math.abs(dx * entry.headingX + dz * entry.headingZ) <= ENTRY_DEPTH &&
      Math.abs(dx * entry.headingZ - dz * entry.headingX) <= ENTRY_HALF_WIDTH
    );
  }

  private tryEnter(position: THREE.Vector3, move: Axis2D, yaw: number): void {
    const magnitude = Math.hypot(move.x, move.y);
    if (magnitude <= STICK_THRESHOLD) {
      this.waitForRelease = false;
      return;
    }
    const entry = this.containsHeight(position.y) ? this.bottom : this.top;
    if (!this.isAtEntry(position, entry)) {
      this.waitForRelease = false;
      return;
    }
    if (this.waitForRelease) return;

    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const dx = cos * move.x - sin * move.y;
    const dz = -sin * move.x - cos * move.y;
    if (dx * entry.headingX + dz * entry.headingZ < magnitude * 0.55) return;

    // Keep the stick direction that entered the ladder even if the player looks around.
    this.stickX = move.x / magnitude;
    this.stickY = move.y / magnitude;
    this.entry = entry;
    this.entryPosition.copy(position);
    this.entryLength = position.distanceTo(entry.firstRung);
    this.distance = 0;
  }

  public update(
    position: THREE.Vector3,
    move: Axis2D,
    yaw: number,
    delta: number
  ): boolean {
    if (!this.entry) this.tryEnter(position, move, yaw);
    const entry = this.entry;
    if (!entry) return false;

    const push = THREE.MathUtils.clamp(
      move.x * this.stickX + move.y * this.stickY,
      -1,
      1
    );
    if (Math.abs(push) <= STICK_THRESHOLD) return true;

    const middle = this.entryLength + entry.climbLength;
    const length = middle + entry.exitLength;
    this.distance = THREE.MathUtils.clamp(
      this.distance + push * CLIMB_SPEED * delta,
      0,
      length
    );
    if (this.distance < this.entryLength) {
      position.lerpVectors(
        this.entryPosition,
        entry.firstRung,
        this.distance / this.entryLength
      );
    } else if (this.distance < middle) {
      position.lerpVectors(
        entry.firstRung,
        entry.lastRung,
        (this.distance - this.entryLength) / entry.climbLength
      );
    } else {
      position.lerpVectors(
        entry.lastRung,
        entry.exit,
        (this.distance - middle) / entry.exitLength
      );
    }

    if (this.distance === 0 || this.distance === length) {
      this.entry = null;
      this.waitForRelease = true;
    }
    return true;
  }

  public reset(): void {
    this.entry = null;
    this.waitForRelease = false;
  }
}
