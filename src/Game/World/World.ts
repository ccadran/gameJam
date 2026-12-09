import Experience from "../../Experience/Experience";
import * as THREE from "three";
import Environment from "./Environment";
import House from "./House";
import Collisions from "./Collisions";
import Player from "../Player/Player";
import Senses from "../Senses/Senses";
import Doors from "../Interactables/Doors";
import type Resources from "../../Utils/Resources";

export default class World {
  experience: Experience;
  scene: THREE.Scene;
  resources: Resources;
  environment: Environment;
  house: House;
  collisions: Collisions;
  doors: Doors;
  player: Player;
  senses: Senses;
  private unsubscribeUsed: () => void;

  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;
    this.resources = this.experience.resources;
    this.environment = new Environment();
    this.house = new House();
    this.collisions = new Collisions(this.house);
    this.doors = new Doors(this.house);
    this.player = new Player(this.collisions, this.house);
    this.senses = new Senses();

    this.unsubscribeUsed = this.connectDoors();
  }

  private connectDoors(): () => void {
    for (const door of this.doors.doors) this.player.registerUsable(door);

    return this.player.on("used", ({ targetId, itemId }) => {
      if (this.doors.use(targetId, itemId) === "unlocked") {
        this.player.consumeHeldItem();
      }
    });
  }

  public reset(): void {
    this.doors.reset();
    this.player.reset();
    this.senses.reset();
  }

  public update(): void {
    this.collisions.update();
    this.player.update();
    this.senses.update();
  }

  public destroy(): void {
    this.unsubscribeUsed();
    this.doors.destroy();
    this.player.destroy();
    this.senses.destroy();
    this.house.destroy();
    this.environment.destroy();
  }
}
