import * as THREE from "three";
import gsap from "gsap";
import Experience from "../../Experience/Experience";
import type Eyelids from "../../UI/Eyelids";
import type Screens from "../../UI/Screens";
import type Door from "../Interactables/Door";
import type House from "../World/House";

export default class WakeUpSequence {
  public readonly settings = {
    headHeight: 0.25,
    eyesClosed: 0.8,
    eyesDuration: 3,
    eyeLag: 0.15,
    doorDelay: 1.2,
    doorDuration: 1.2,
    getUpDuration: 1.2,
  };

  private camera: THREE.PerspectiveCamera;
  private screens: Screens;
  private eyelids: Eyelids;
  private door: Door;
  private bedPosition = new THREE.Vector3();
  private bedQuaternion = new THREE.Quaternion();
  private standPosition = new THREE.Vector3();
  private standQuaternion = new THREE.Quaternion();
  private getUp = { progress: 0 };
  private lids = { left: 0, right: 0 };
  private timeline: gsap.core.Timeline | null = null;

  constructor(house: House, door: Door, screens: Screens, eyelids: Eyelids) {
    this.camera = new Experience().camera.instance;
    this.screens = screens;
    this.eyelids = eyelids;
    this.door = door;

    const bed = house.getMarker("SPAWN_wakeup");
    bed.getWorldPosition(this.bedPosition);
    bed.getWorldQuaternion(this.bedQuaternion);
  }

  // Must run after the player's reset, which puts the camera at the standing pose
  public play(onComplete: () => void): void {
    const s = this.settings;
    this.standPosition.copy(this.camera.position);
    this.standQuaternion.copy(this.camera.quaternion);
    this.camera.position.copy(this.bedPosition);
    this.camera.position.y += s.headHeight;
    this.camera.quaternion.copy(this.bedQuaternion);
    this.getUp.progress = 0;
    this.lids.left = 0;
    this.lids.right = 0;
    this.eyelids.set(0, 0);
    this.screens.setVeil(0);

    this.timeline?.kill();
    this.timeline = gsap.timeline({ onComplete });
    this.addBlinks(this.timeline, s.eyesClosed);

    const eyesOpenAt = s.eyesClosed + s.eyesDuration + s.eyeLag;
    const doorAt = s.eyesClosed + s.doorDelay;
    const getUpAt = Math.max(eyesOpenAt, doorAt + s.doorDuration);
    this.timeline
      .call(() => this.door.close(s.doorDuration), undefined, doorAt)
      .to(
        this.getUp,
        {
          progress: 1,
          duration: s.getUpDuration,
          ease: "power2.inOut",
          onUpdate: this.applyGetUp,
        },
        getUpAt
      );
  }

  // Heavy eyelids: two failed attempts to open them, then a full opening.
  // The right eye lags and opens less, so the two eyes never look mirrored.
  private addBlinks(timeline: gsap.core.Timeline, start: number): void {
    const keyframes = [
      { left: 0.25, right: 0.12, weight: 0.18, ease: "sine.out" },
      { left: 0.05, right: 0, weight: 0.1, ease: "sine.in" },
      { left: 0.5, right: 0.35, weight: 0.22, ease: "sine.out" },
      { left: 0, right: 0, weight: 0.08, ease: "power2.in" },
      { left: 0, right: 0, weight: 0.07, ease: "none" },
      { left: 1, right: 1, weight: 0.35, ease: "power2.inOut" },
    ];
    const { eyesDuration, eyeLag } = this.settings;
    let time = start;
    for (const { left, right, weight, ease } of keyframes) {
      const duration = weight * eyesDuration;
      timeline
        .to(this.lids, { left, duration, ease, onUpdate: this.applyLids }, time)
        .to(
          this.lids,
          { right, duration, ease, onUpdate: this.applyLids },
          time + eyeLag
        );
      time += duration;
    }
  }

  private applyLids = (): void => {
    this.eyelids.set(this.lids.left, this.lids.right);
  };

  private applyGetUp = (): void => {
    const t = this.getUp.progress;
    this.camera.position.lerpVectors(this.bedPosition, this.standPosition, t);
    this.camera.position.y += this.settings.headHeight * (1 - t);
    this.camera.quaternion.slerpQuaternions(
      this.bedQuaternion,
      this.standQuaternion,
      t
    );
  };

  public stop(): void {
    this.timeline?.kill();
    this.timeline = null;
    this.eyelids.set(1, 1);
  }
}
