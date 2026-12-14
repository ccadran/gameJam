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
import AcousticOcclusion from "../Audio/AcousticOcclusion";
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
  acoustics: AcousticOcclusion;
  doors: Doors;
  exitZone: ExitZone;
  player: Player;
  senses: Senses;
  nanny: Nanny;
  gameAudio: GameAudio;
  sensesOverlay: SensesOverlay;
  private difficultyFolder: FolderApi | null = null;
  private acousticsFolder: FolderApi | null = null;
  private unsubscribeUsed: () => void;
  private unsubscribeMadness: () => void;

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
    this.acoustics = new AcousticOcclusion(
      this.collisions,
      this.house,
      this.doors
    );
    this.exitZone = new ExitZone(this.house);
    this.player = new Player(this.collisions, this.house);
    this.senses = new Senses();
    this.nanny = new Nanny(
      this.house,
      this.collisions,
      this.doors,
      this.player,
      this.senses,
      this.acoustics
    );
    this.sensesOverlay = new SensesOverlay(this.senses);
    this.gameAudio = new GameAudio(
      this.player,
      this.senses,
      this.sensesOverlay,
      this.doors,
      this.house,
      this.acoustics
    );
    this.gameAudio.setNanny(this.nanny);

    this.unsubscribeUsed = this.connectDoors();
    this.unsubscribeMadness = this.senses.on("madness", () =>
      this.experience.game.kill("madness")
    );
    this.setDebug();
  }

  // First folder of the panel: switches to make solo playtests easier
  private setDebug(): void {
    const { acousticsUi, ui } = this.experience.debug;
    const playNannyStep = () => this.nanny.playFootstepSound();
    if (acousticsUi) {
      this.nanny.abilities.hearsSteps = false;
      this.nanny.abilities.hearsBreathing = false;
      this.nanny.abilities.screams = false;
      this.nanny.abilities.listenKills = false;
      this.nanny.abilities.contactKills = false;
      this.senses.eyes.enabled = false;
      this.acoustics.setDebug(acousticsUi, playNannyStep);
      acousticsUi.addBinding(this.senses.mouth, "enabled", {
        label: "Doll breathing",
        index: 2,
      });
      acousticsUi
        .addButton({ title: "Play scream", index: 6 })
        .on("click", () => this.gameAudio.playScream());
      this.nanny.setPlacementDebug(acousticsUi);
      return;
    }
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
    const openAll = this.difficultyFolder
      .addBinding(doors, "openAll", { label: "openAllDoors" })
      .on("change", ({ value }) => this.doors.setOpenAll(value));
    this.acousticsFolder = ui.addFolder({
      title: "Acoustics",
      expanded: false,
    });
    this.acoustics.setDebug(this.acousticsFolder, playNannyStep, () => {
      if (!doors.openAll) return;
      doors.openAll = false;
      this.doors.setOpenAll(false);
      openAll.refresh();
    });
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
    this.acoustics.reset();
    this.gameAudio.reset();
    this.sensesOverlay.reset();
  }

  public update(): void {
    this.collisions.update();
    this.acoustics.update(
      this.experience.time.delta,
      this.player.position,
      this.player.settings.eyeHeight,
      this.nanny.position,
      1.5
    );
    this.houseLights.update();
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
    this.difficultyFolder?.dispose();
    this.acousticsFolder?.dispose();
    this.unsubscribeUsed();
    this.unsubscribeMadness();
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
