import Experience from "../../Experience/Experience";
import * as THREE from "three";
import Environment from "./Environment";
import House from "./House";
import HouseLights from "./HouseLights";
import Collisions from "./Collisions";
import Player from "../Player/Player";
import Senses from "../Senses/Senses";
import Nanny from "../Nanny/Nanny";
import Doors from "../Interactables/Doors";
import ExitZone from "../Interactables/ExitZone";
import GameAudio from "../Audio/GameAudio";
import SensesOverlay from "../../UI/SensesOverlay";
import type Resources from "../../Utils/Resources";
import type { FolderApi } from "tweakpane";

export default class World {
  experience: Experience;
  scene: THREE.Scene;
  resources: Resources;
  environment: Environment;
  house: House;
  houseLights: HouseLights;
  collisions: Collisions;
  doors: Doors;
  exitZone: ExitZone;
  player: Player;
  senses: Senses;
  nanny: Nanny;
  gameAudio: GameAudio;
  sensesOverlay: SensesOverlay;
  private difficultyFolder: FolderApi | null = null;
  private unsubscribeUsed: () => void;
  private unsubscribeMadness: () => void;
  private unsubscribeFainted: () => void;

  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;
    this.resources = this.experience.resources;
    this.environment = new Environment();
    this.house = new House();
    this.houseLights = new HouseLights(
      this.house,
      this.environment.lights.ambientLight
    );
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
    this.gameAudio.setNanny(this.nanny);

    this.unsubscribeUsed = this.connectDoors();
    this.unsubscribeMadness = this.senses.on("madness", () =>
      this.experience.game.kill("madness")
    );
    // Haunted by a screamer for too long without covering the eyes: the doll faints, as if
    // the nanny caught it
    this.unsubscribeFainted = this.senses.eyes.on("fainted", () =>
      this.experience.game.kill("caught")
    );
    this.setDebug();
  }

  // First folder of the panel: switches to make solo playtests easier
  private setDebug(): void {
    const ui = this.experience.debug.ui;
    if (!ui) return;

    this.difficultyFolder = ui.addFolder({
      title: "Difficulty",
      expanded: true,
      index: 0,
    });
    const abilities = this.nanny.abilities;
    for (const ability of Object.keys(
      abilities
    ) as (keyof typeof abilities)[]) {
      this.difficultyFolder.addBinding(abilities, ability);
    }
    this.difficultyFolder.addBinding(this.senses.eyes, "enabled", {
      label: "nightTerror",
    });

    const doors = { openAll: this.experience.debug.active };
    this.doors.setOpenAll(doors.openAll);
    this.difficultyFolder
      .addBinding(doors, "openAll", { label: "openAllDoors" })
      .on("change", ({ value }) => this.doors.setOpenAll(value));
  }

  private connectDoors(): () => void {
    for (const door of this.doors.doors) this.player.registerUsable(door);

    return this.player.on("used", ({ targetId, itemId }) => {
      if (
        this.doors.use(targetId, itemId, this.player.position) === "unlocked"
      ) {
        this.player.consumeHeldItem();
      }
    });
  }

  public reset(): void {
    this.doors.reset();
    this.player.reset();
    this.nanny.reset();
    this.senses.reset();
    this.experience.renderer.dollVision.clearTrails();
    this.gameAudio.reset();
    this.sensesOverlay.reset();
  }

  public update(): void {
    this.collisions.update();
    this.houseLights.update();
    this.player.update();
    this.nanny.update();
    this.senses.update();
    this.experience.renderer.dollVision.trailLevel = this.senses.eyes.haunt;
    this.player.hauntLevel = this.senses.eyes.haunt;
    this.gameAudio.update();
    this.sensesOverlay.update();

    if (this.exitZone.contains(this.player.position)) {
      this.experience.game.win();
    }
  }

  public destroy(): void {
    this.difficultyFolder?.dispose();
    this.unsubscribeUsed();
    this.unsubscribeMadness();
    this.unsubscribeFainted();
    this.doors.destroy();
    this.player.destroy();
    this.nanny.destroy();
    this.gameAudio.destroy();
    this.sensesOverlay.destroy();
    this.senses.destroy();
    this.houseLights.destroy();
    this.house.destroy();
    this.environment.destroy();
  }
}
