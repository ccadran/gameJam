import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import * as THREE from "three";
import Environment from "./Environment";
import House from "./House";
import HouseLights from "./HouseLights";
import FloorVisibility from "./FloorVisibility";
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
import BalancingDebug from "./BalancingDebug";

export default class World {
  experience: Experience;
  scene: THREE.Scene;
  resources: Resources;
  environment: Environment;
  house: House;
  houseLights: HouseLights;
  floorVisibility: FloorVisibility;
  collisions: Collisions;
  acoustics: AcousticOcclusion;
  doors: Doors;
  exitZone: ExitZone;
  player: Player;
  senses: Senses;
  nanny: Nanny;
  gameAudio: GameAudio;
  sensesOverlay: SensesOverlay;
  private balancingDebug: BalancingDebug;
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
    this.floorVisibility = new FloorVisibility(this.house);
    this.houseLights.setVisibility(
      (y) => this.floorVisibility.isVisibleAt(y),
      (y) => this.floorVisibility.floorAt(y)
    );
    this.collisions = new Collisions(this.house);
    // Collisions are 2D: a lamp on another floor would look visible through the ceiling
    this.houseLights.setOcclusion(
      (from, to) =>
        this.floorVisibility.floorAt(from.y) ===
          this.floorVisibility.floorAt(to.y) &&
        this.collisions.isSegmentClear(
          from,
          to,
          0,
          Math.min(from.y, to.y),
          Math.max(from.y, to.y)
        )
    );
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
    this.setDynamicCasters();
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
    this.balancingDebug = new BalancingDebug(
      this.experience,
      this.player,
      this.nanny,
      this.senses,
      this.doors
    );
    this.setAcousticsDebug();
  }

  private setAcousticsDebug(): void {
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

    if (this.senses.eyesDebugFolder) {
      this.player.addSwayDebug(this.senses.eyesDebugFolder);
    }

    this.acousticsFolder = ui.addFolder({
      title: "Acoustics",
      expanded: false,
    });
    this.acoustics.setDebug(this.acousticsFolder, playNannyStep, () =>
      this.balancingDebug.disableOpenAllDoors()
    );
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
    this.acoustics.reset();
    this.gameAudio.reset();
    this.sensesOverlay.reset();
  }

  private setDynamicCasters(): void {
    this.houseLights.addDynamicCaster(this.nanny.object, true);
    for (const door of this.doors.doors) {
      this.houseLights.addDynamicCaster(door.instance);
    }
    for (const key of this.house.findByPrefix("KEY_")) {
      this.houseLights.addDynamicCaster(key);
    }
  }

  // Runs in every phase: the title, wake-up and death views need the right floors and lights too
  public updateView(): void {
    this.floorVisibility.update();
    this.houseLights.updateView();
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
    this.experience.renderer.dollVision.trailLevel = this.senses.eyes.madness;
    this.player.madnessLevel = this.senses.eyes.madness;
    this.gameAudio.update();
    this.sensesOverlay.update();

    if (this.exitZone.contains(this.player.position)) {
      this.experience.game.win();
    }
  }

  public destroy(): void {
    this.balancingDebug.destroy();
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
    this.floorVisibility.destroy();
    this.house.destroy();
    this.environment.destroy();
  }
}
