import Experience from "../../Experience/Experience";
import * as THREE from "three";
import Environment from "./Environment";
import House from "./House";
import Collisions from "./Collisions";
import Player from "../Player/Player";
import Senses from "../Senses/Senses";
import Nanny from "../Nanny/Nanny";
import Doors from "../Interactables/Doors";
import ExitZone from "../Interactables/ExitZone";
import GameAudio from "../Audio/GameAudio";
import SensesOverlay from "../../UI/SensesOverlay";
import type Resources from "../../Utils/Resources";

export default class World {
  experience: Experience;
  scene: THREE.Scene;
  resources: Resources;
  environment: Environment;
  house: House;
  collisions: Collisions;
  doors: Doors;
  exitZone: ExitZone;
  player: Player;
  senses: Senses;
  nanny: Nanny;
  gameAudio: GameAudio;
  sensesOverlay: SensesOverlay;
  private unsubscribeUsed: () => void;
  private unsubscribeMadness: () => void;

  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;
    this.resources = this.experience.resources;
    this.environment = new Environment();
    this.house = new House();
    this.collisions = new Collisions(this.house);
    this.doors = new Doors(this.house);
    this.exitZone = new ExitZone(this.house);
    this.player = new Player(this.collisions, this.house);
    this.senses = new Senses();
    this.nanny = new Nanny(
      this.house,
      this.collisions,
      this.doors,
      this.player,
      this.senses
    );
    this.sensesOverlay = new SensesOverlay(this.senses);
    this.gameAudio = new GameAudio(
      this.player,
      this.senses,
      this.sensesOverlay,
      this.doors,
      this.house
    );
    this.gameAudio.setNanny({
      position: this.nanny.position,
      voice: this.nanny.voice,
      object: this.nanny.object,
      settings: this.nanny.settings,
    });

    this.unsubscribeUsed = this.connectDoors();
    // Madness: the doll freezes in its fit and the nanny runs in for the kill
    this.unsubscribeMadness = this.senses.on("madness", () => {
      this.player.enabled = false;
      this.nanny.hunt();
    });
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
    this.nanny.reset();
    this.senses.reset();
    this.gameAudio.reset();
    this.sensesOverlay.reset();
  }

  public update(): void {
    this.collisions.update();
    this.player.update();
    this.nanny.update();
    this.senses.update();
    this.gameAudio.update();
    this.sensesOverlay.update();

    if (this.exitZone.contains(this.player.position)) {
      this.experience.game.win();
    }
  }

  public destroy(): void {
    this.unsubscribeUsed();
    this.unsubscribeMadness();
    this.doors.destroy();
    this.player.destroy();
    this.nanny.destroy();
    this.gameAudio.destroy();
    this.sensesOverlay.destroy();
    this.senses.destroy();
    this.house.destroy();
    this.environment.destroy();
  }
}
