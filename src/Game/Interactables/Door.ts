import * as THREE from "three";
import gsap from "gsap";
import EventEmitter from "../../Utils/EventEmitter";

const VERTICAL = new THREE.Vector3(0, 1, 0);
const OPEN_ANGLE = Math.PI / 2;

export type DoorUseResult = "opened" | "closed" | "unlocked" | "locked";

export type DoorSettings = { swingDuration: number };

export default class Door extends EventEmitter<{
  opened: void;
  closed: void;
  unlocked: void;
  locked: void;
}> {
  id: string;
  instance: THREE.Object3D;
  collider: THREE.Object3D | null = null;
  aimPoint = new THREE.Vector3();
  lockedBy: string | null;
  isLocked: boolean;
  isOpen: boolean;
  holdOpen = false;

  private settings: DoorSettings;

  private hingeOffset: number;
  private closedQuaternion = new THREE.Quaternion();
  private closedPosition = new THREE.Vector3();
  private swingQuaternion = new THREE.Quaternion();
  private openDirection = new THREE.Vector3();
  private pivot = new THREE.Vector3();
  private leafCenter = new THREE.Vector3();
  private closedCenter = new THREE.Vector3();
  private positiveSwingSide = new THREE.Vector3();
  private doorwayNormal = new THREE.Vector3();
  private swing = { amount: 0 };
  private tween: gsap.core.Tween | null = null;
  private initiallyOpen: boolean;

  constructor(instance: THREE.Object3D, id: string, settings: DoorSettings) {
    super();
    this.id = id;
    this.instance = instance;
    this.settings = settings;
    this.lockedBy =
      typeof instance.userData.lockedBy === "string"
        ? instance.userData.lockedBy
        : null;
    this.isLocked = this.lockedBy !== null;
    this.hingeOffset =
      typeof instance.userData.hingeOffset === "number"
        ? instance.userData.hingeOffset
        : 0;
    // Unlocked doors are exported open (see build_test_world.py)
    this.initiallyOpen = !this.isLocked;
    this.isOpen = this.initiallyOpen;

    this.setCollider();
    this.setClosedRotation();
    this.setLeafCenter();
    this.setOpenDirection();
    this.setSwingSide();
    this.applySwing(this.initiallyOpen ? 1 : 0);
  }

  private setCollider(): void {
    this.instance.traverse((child) => {
      if (child.name.startsWith("COL_door_")) this.collider = child;
    });
  }

  // Unlocked doors are exported open on the positive side
  private setClosedRotation(): void {
    this.closedPosition.copy(this.instance.position);
    this.closedQuaternion.copy(this.instance.quaternion);
    if (this.initiallyOpen) {
      this.closedQuaternion.premultiply(
        new THREE.Quaternion().setFromAxisAngle(VERTICAL, -OPEN_ANGLE)
      );
    }
  }

  // The origin is on the hinge, so aiming needs the middle of the leaf
  private setLeafCenter(): void {
    this.instance.updateWorldMatrix(true, true);
    new THREE.Box3().setFromObject(this.instance).getCenter(this.leafCenter);
    this.instance.worldToLocal(this.leafCenter);
  }

  // Where the leaf points once opened with a positive swing, in the parent's space
  private setOpenDirection(): void {
    this.openDirection
      .copy(this.leafCenter)
      .applyQuaternion(this.closedQuaternion)
      .applyAxisAngle(VERTICAL, OPEN_ANGLE)
      .setY(0)
      .normalize();
  }

  // Which way the leaf moves when it opens with a positive swing, to open away from whoever opens it
  private setSwingSide(): void {
    this.applySwing(0);
    this.closedCenter.copy(this.aimPoint);
    this.applySwing(1);
    this.positiveSwingSide.subVectors(this.aimPoint, this.closedCenter);
    this.positiveSwingSide.y = 0;

    // positiveSwingSide also leans towards the hinge: keep only its part across the doorway
    const along = this.closedCenter
      .clone()
      .sub(this.instance.getWorldPosition(new THREE.Vector3()))
      .setY(0)
      .normalize();
    this.doorwayNormal
      .copy(this.positiveSwingSide)
      .addScaledVector(along, -this.positiveSwingSide.dot(along))
      .normalize();
  }

  // amount: 0 closed, 1 or -1 open on either side
  private applySwing(amount: number = this.swing.amount): void {
    this.swing.amount = amount;
    this.swingQuaternion.setFromAxisAngle(VERTICAL, amount * OPEN_ANGLE);
    this.instance.quaternion
      .copy(this.closedQuaternion)
      .premultiply(this.swingQuaternion);
    // The leaf pivots on the frame face of the side it opens to (hingeOffset away from the
    // hinge), so it never cuts through the frame, whichever way it swings.
    this.pivot
      .copy(this.openDirection)
      .multiplyScalar(this.hingeOffset * Math.sign(amount))
      .add(this.closedPosition);
    this.instance.position
      .copy(this.closedPosition)
      .sub(this.pivot)
      .applyQuaternion(this.swingQuaternion)
      .add(this.pivot);
    this.instance.updateMatrixWorld();
    this.aimPoint.copy(this.leafCenter).applyMatrix4(this.instance.matrixWorld);
  }

  private swingTo(amount: number, duration: number): void {
    this.tween?.kill();
    this.tween = gsap.to(this.swing, {
      amount,
      duration,
      ease: "power2.inOut",
      onUpdate: () => this.applySwing(),
    });
  }

  public get acousticOpening(): number {
    return Math.abs(this.swing.amount);
  }

  public getDoorwayCenter(target: THREE.Vector3): void {
    target.copy(this.closedCenter);
  }

  public open(
    from: THREE.Vector3 | null = null,
    duration = this.settings.swingDuration
  ): void {
    const wasOpen = this.isOpen;
    const swing = this.swingAwayFrom(from);
    this.isOpen = true;
    this.swingTo(swing, duration);
    if (!wasOpen) this.trigger("opened");
  }

  private swingAwayFrom(from: THREE.Vector3 | null): number {
    if (this.isOpen && this.swing.amount !== 0) {
      return Math.sign(this.swing.amount);
    }
    if (!from) return 1;

    return this.sideOf(from) > 0 ? -1 : 1;
  }

  // Whether a straight walk from a to b goes through the doorway, whatever the leaf is doing
  public isCrossedBy(a: THREE.Vector3, b: THREE.Vector3): boolean {
    return this.sideOf(a) * this.sideOf(b) < 0;
  }

  // Like isCrossedBy, but only when the segment goes through the doorway plane within `radius` of
  // the doorway's middle: the plane runs along the whole wall
  public isCrossedNear(
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number
  ): boolean {
    const sideA = this.sideOf(a);
    const sideB = this.sideOf(b);
    if (sideA * sideB >= 0) return false;

    const t = sideA / (sideA - sideB);
    const x = a.x + (b.x - a.x) * t - this.closedCenter.x;
    const z = a.z + (b.z - a.z) * t - this.closedCenter.z;
    return x * x + z * z <= radius * radius;
  }

  private sideOf(point: THREE.Vector3): number {
    return (
      (point.x - this.closedCenter.x) * this.doorwayNormal.x +
      (point.z - this.closedCenter.z) * this.doorwayNormal.z
    );
  }

  public close(duration = this.settings.swingDuration): void {
    if (this.holdOpen) return;
    const wasOpen = this.isOpen;
    this.isOpen = false;
    this.swingTo(0, duration);
    if (wasOpen) this.trigger("closed");
  }

  public use(
    itemId: string | null,
    from: THREE.Vector3 | null = null
  ): DoorUseResult {
    if (this.isLocked) {
      if (itemId === null || itemId !== this.lockedBy) {
        this.trigger("locked");
        return "locked";
      }

      this.isLocked = false;
      this.trigger("unlocked");
      this.open(from);
      return "unlocked";
    }

    if (this.isOpen) {
      this.close();
      return "closed";
    }

    this.open(from);
    return "opened";
  }

  public reset(): void {
    this.tween?.kill();
    this.tween = null;
    this.isLocked = this.lockedBy !== null;
    this.isOpen = this.initiallyOpen;
    this.applySwing(this.initiallyOpen ? 1 : 0);
  }

  public destroy(): void {
    this.tween?.kill();
  }
}
