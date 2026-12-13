import * as THREE from "three";
import gsap from "gsap";
import Experience from "../../Experience/Experience";
import type Screens from "../../UI/Screens";

export default class DeathSequence {
  public readonly settings = {
    duration: 1.5,
    drop: 0.3,
    pitch: -25,
    roll: 15,
    fadeOut: 0.9,
  };

  private camera: THREE.PerspectiveCamera;
  private screens: Screens;
  private timeline: gsap.core.Timeline | null = null;

  constructor(screens: Screens) {
    this.camera = new Experience().camera.instance;
    this.screens = screens;
  }

  // hold: minimum time before onComplete, spent on the black screen once the fade is done
  public play(onComplete: () => void, hold = 0): void {
    const s = this.settings;
    const { position, rotation } = this.camera;

    this.timeline?.kill();
    this.timeline = gsap
      .timeline({ onComplete })
      .to(
        position,
        { y: position.y - s.drop, duration: s.duration, ease: "power2.in" },
        0
      )
      .to(
        rotation,
        {
          x: rotation.x + s.pitch * THREE.MathUtils.DEG2RAD,
          z: rotation.z + s.roll * THREE.MathUtils.DEG2RAD,
          duration: s.duration,
          ease: "power2.in",
        },
        0
      )
      .add(
        this.screens.fade(1, s.fadeOut),
        Math.max(0, s.duration - s.fadeOut)
      );

    if (hold > this.timeline.duration()) this.timeline.set({}, {}, hold);
  }

  public stop(): void {
    this.timeline?.kill();
    this.timeline = null;
  }
}
