import * as THREE from "three";
import gsap from "gsap";
import Experience from "../../Experience/Experience";
import type Screens from "../../UI/Screens";
import type Door from "../Interactables/Door";
import type House from "../World/House";

export default class WakeUpSequence {
  public readonly settings = {
    headHeight: 0.25,
    fadeIn: 0.6,
    doorDelay: 0.4,
    doorDuration: 1.2,
    getUpDuration: 1.2,
  };

  private camera: THREE.PerspectiveCamera;
  private screens: Screens;
  private door: Door;
  private bedPosition = new THREE.Vector3();
  private bedQuaternion = new THREE.Quaternion();
  private standPosition = new THREE.Vector3();
  private standQuaternion = new THREE.Quaternion();
  private getUp = { progress: 0 };
  private timeline: gsap.core.Timeline | null = null;

  constructor(house: House, door: Door, screens: Screens) {
    this.camera = new Experience().camera.instance;
    this.screens = screens;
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

    const getUpAt = s.doorDelay + s.doorDuration;
    this.timeline?.kill();
    this.timeline = gsap
      .timeline({ onComplete })
      .add(this.screens.fade(0, s.fadeIn), 0)
      .call(() => this.door.close(s.doorDuration), undefined, s.doorDelay)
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
  }
}
