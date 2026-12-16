import type * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type House from "../World/House";
import Door, { type DoorSettings, type DoorUseResult } from "./Door";

const PREFIX = "DOOR_";

export default class Doors {
  doors: Door[] = [];
  settings: DoorSettings = { swingDuration: 0.27 };
  openAll = false;

  private byId = new Map<string, Door>();
  private debugFolder: FolderApi | null = null;

  constructor(house: House) {
    this.setDoors(house);
    this.setDebug();
  }

  private setDoors(house: House): void {
    for (const instance of house.findByPrefix(PREFIX)) {
      const door = new Door(
        instance,
        instance.name.slice(PREFIX.length),
        this.settings
      );
      this.doors.push(door);
      this.byId.set(door.id, door);
    }
  }

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui) return;

    this.debugFolder = ui.addFolder({ title: "Doors", expanded: false });
    this.debugFolder.addBinding(this.settings, "swingDuration", {
      label: "swing (s)",
      min: 0.1,
      max: 4,
    });
    for (const door of this.doors) {
      this.debugFolder
        .addButton({ title: `use ${door.id}` })
        .on("click", () => door.use(null));
      if (door.lockedBy) {
        this.debugFolder
          .addButton({ title: `use ${door.id} with key ${door.lockedBy}` })
          .on("click", () => door.use(door.lockedBy));
      }
    }
    this.debugFolder
      .addButton({ title: "reset doors" })
      .on("click", () => this.reset());
  }

  public get(id: string): Door {
    const door = this.byId.get(id);
    if (!door) throw new Error(`Door "${id}" not found`);

    return door;
  }

  public use(
    targetId: string,
    itemId: string | null,
    from: THREE.Vector3 | null = null
  ): DoorUseResult | null {
    return this.byId.get(targetId)?.use(itemId, from) ?? null;
  }

  public reset(): void {
    for (const door of this.doors) door.reset();
    if (this.openAll) this.setOpenAll(true);
  }

  // Debug only: every door unlocked, open and kept open, to test without the keys
  public setOpenAll(openAll: boolean): void {
    this.openAll = openAll;
    for (const door of this.doors) door.holdOpen = openAll;
    if (!openAll) {
      this.reset();
      return;
    }

    for (const door of this.doors) {
      door.isLocked = false;
      door.open();
    }
  }

  public destroy(): void {
    for (const door of this.doors) door.destroy();
    this.debugFolder?.dispose();
  }
}
