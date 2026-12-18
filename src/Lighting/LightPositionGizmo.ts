import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import type Experience from "../Experience/Experience";
import type { LampPosition } from "./lightProfile";

export default class LightPositionGizmo {
  private readonly anchor = new THREE.Object3D();
  private readonly controls: TransformControls;

  constructor(
    experience: Experience,
    onMove: (position: LampPosition) => void,
    onFinish: () => void
  ) {
    this.controls = new TransformControls(
      experience.camera.instance,
      experience.canvas
    );
    this.controls.setSize(0.55);
    this.controls.getHelper().renderOrder = 10;
    experience.scene.add(this.anchor, this.controls.getHelper());
    this.controls.addEventListener("objectChange", () => {
      onMove(this.anchor.position.toArray());
    });
    this.controls.addEventListener("mouseUp", onFinish);
  }

  public get dragging(): boolean {
    return this.controls.dragging;
  }

  public select(position: LampPosition | null, vertical = true): void {
    this.controls.showY = vertical;
    if (position) {
      this.anchor.position.fromArray(position);
      this.controls.attach(this.anchor);
    } else {
      this.controls.detach();
    }
  }

  public setPosition(position: LampPosition): void {
    this.anchor.position.fromArray(position);
  }

  public destroy(): void {
    this.controls.detach();
    this.controls.getHelper().removeFromParent();
    this.anchor.removeFromParent();
    this.controls.dispose();
  }
}
