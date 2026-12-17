import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type House from "./House";
import { FLOOR_LAYERS, type Floor } from "./House";

// Between the ground floor's highest lamps (2.3 m) and the upper floor (3.1 m), and between the
// cellar's ceiling (-0.3 m) and the ground floor
export const UPPER_MIN = 2.9;
export const CELLAR_MAX = -0.25;

// Only the floor the camera is on is drawn (and casts shadows), plus the floor reached by the
// stairs or the cellar ladder when the camera is close enough to see through the opening
export default class FloorVisibility {
  private experience: Experience;
  private stairs: [THREE.Vector3, THREE.Vector3] | null = null;
  private ladder: [THREE.Vector3, THREE.Vector3] | null = null;
  private readonly position = new THREE.Vector3();
  private readonly closest = new THREE.Vector3();
  private readonly segment = new THREE.Line3();
  private mask = -1;
  private debugFolder?: FolderApi;
  public settings = { enabled: true, stairsRadius: 6.5, ladderRadius: 3.5 };
  public readonly visible: Record<Floor, boolean> = {
    ground: true,
    upper: true,
    cellar: true,
  };

  constructor(house: House) {
    this.experience = new Experience();
    this.stairs = this.markerPair(
      house,
      "ACOUSTIC_stairsLower",
      "ACOUSTIC_stairsUpper"
    );
    this.ladder = this.markerPair(
      house,
      "LADDER_cellarTop",
      "LADDER_cellarLowerRung"
    );
    this.setDebug();
  }

  private markerPair(
    house: House,
    a: string,
    b: string
  ): [THREE.Vector3, THREE.Vector3] | null {
    const [first] = house.findByPrefix(a);
    const [second] = house.findByPrefix(b);
    if (!first || !second) return null;
    return [
      first.getWorldPosition(new THREE.Vector3()),
      second.getWorldPosition(new THREE.Vector3()),
    ];
  }

  private near(
    pair: [THREE.Vector3, THREE.Vector3] | null,
    radius: number
  ): boolean {
    if (!pair) return false;
    this.segment.set(pair[0], pair[1]);
    this.segment.closestPointToPoint(this.position, true, this.closest);
    const dx = this.closest.x - this.position.x;
    const dz = this.closest.z - this.position.z;
    return dx * dx + dz * dz < radius * radius;
  }

  public floorAt(y: number): Floor {
    if (y >= UPPER_MIN) return "upper";
    if (y < CELLAR_MAX) return "cellar";
    return "ground";
  }

  public isVisibleAt(y: number): boolean {
    return this.visible[this.floorAt(y)];
  }

  public update(): void {
    const camera = this.experience.camera.instance;
    camera.getWorldPosition(this.position);
    const v = this.visible;
    if (!this.settings.enabled) {
      v.ground = v.upper = v.cellar = true;
    } else {
      const floor = this.floorAt(this.position.y);
      v.ground = floor === "ground";
      v.upper = floor === "upper";
      v.cellar = floor === "cellar";
      if (
        floor !== "cellar" &&
        this.near(this.stairs, this.settings.stairsRadius)
      ) {
        v.ground = v.upper = true;
      }
      if (
        floor !== "upper" &&
        this.near(this.ladder, this.settings.ladderRadius)
      ) {
        v.ground = v.cellar = true;
      }
    }

    let mask = 1;
    for (const floor of Object.keys(FLOOR_LAYERS) as Floor[]) {
      if (v[floor]) mask |= 1 << FLOOR_LAYERS[floor];
    }
    if (mask === this.mask) return;
    this.mask = mask;
    camera.layers.mask = mask;
  }

  private setDebug(): void {
    const ui = this.experience.debug.ui;
    if (!ui) return;
    this.debugFolder = ui.addFolder({
      title: "Floor culling",
      expanded: false,
    });
    this.debugFolder.addBinding(this.settings, "enabled");
    this.debugFolder.addBinding(this.settings, "stairsRadius", {
      min: 0,
      max: 12,
    });
    this.debugFolder.addBinding(this.settings, "ladderRadius", {
      min: 0,
      max: 12,
    });
    for (const floor of Object.keys(this.visible) as Floor[]) {
      this.debugFolder.addBinding(this.visible, floor, { readonly: true });
    }
  }

  public destroy(): void {
    this.debugFolder?.dispose();
  }
}
