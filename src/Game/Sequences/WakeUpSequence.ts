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
    blur: 10,
    blurDuration: 4,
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
  private lids = { openness: 0, blur: 0 };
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
    this.lids.openness = 0;
    this.lids.blur = s.blur;
    this.eyelids.set(0);
    this.eyelids.setBlur(s.blur);
    this.screens.setVeil(0);

    this.timeline?.kill();
    this.timeline = gsap.timeline({ onComplete });
    this.addBlinks(this.timeline, s.eyesClosed);
    this.timeline.to(
      this.lids,
      {
        blur: 0,
        duration: s.blurDuration,
        ease: "power1.in",
        onUpdate: this.applyBlur,
      },
      s.eyesClosed
    );

    const eyesOpenAt = s.eyesClosed + s.eyesDuration;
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

  // Heavy eyelids: two failed attempts to open them, then a full opening
  private addBlinks(timeline: gsap.core.Timeline, start: number): void {
    const keyframes = [
      { openness: 0.25, weight: 0.18, ease: "sine.out" },
      { openness: 0.05, weight: 0.1, ease: "sine.in" },
      { openness: 0.5, weight: 0.22, ease: "sine.out" },
      { openness: 0, weight: 0.08, ease: "power2.in" },
      { openness: 0, weight: 0.07, ease: "none" },
      { openness: 1, weight: 0.35, ease: "power2.inOut" },
    ];
    let time = start;
    for (const { openness, weight, ease } of keyframes) {
      const duration = weight * this.settings.eyesDuration;
      timeline.to(
        this.lids,
        { openness, duration, ease, onUpdate: this.applyLids },
        time
      );
      time += duration;
    }
  }

  private applyLids = (): void => {
    this.eyelids.set(this.lids.openness);
  };

  private applyBlur = (): void => {
    this.eyelids.setBlur(this.lids.blur);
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
    this.eyelids.set(1);
    this.eyelids.setBlur(0);
  }
}
