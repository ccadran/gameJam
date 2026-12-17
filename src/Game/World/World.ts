import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import * as THREE from "three";
import Environment from "./Environment";
import House from "./House";
import HouseLights from "./HouseLights";
import LightRooms from "./LightRooms";
import FloorVisibility from "./FloorVisibility";
import TvScreen from "./TvScreen";
import Collisions from "./Collisions";
import Player from "../Player/Player";
import Senses from "../Senses/Senses";
import Nanny from "../Nanny/Nanny";
import Doors from "../Interactables/Doors";
import AcousticOcclusion from "../Audio/AcousticOcclusion";
import GameAudio from "../Audio/GameAudio";
import SensesOverlay from "../../UI/SensesOverlay";
import type Resources from "../../Utils/Resources";
import BalancingDebug from "./BalancingDebug";
import MadnessDebug from "./MadnessDebug";
import ExitCorridor from "./ExitCorridor";

// Title backdrop until house.glb has a TITLE_camera marker (prepare_final_house.py adds it on
// the next export): the living room at the doll's eye level, from beside the armchair by the
// arch towards the sofa and the far corner, the TV and its glow just out of the frame
const TITLE_FALLBACK_POSITION = new THREE.Vector3(-1.6, 1.05, 1.15);
const TITLE_FALLBACK_TARGET = new THREE.Vector3(-5.0, 1.0, 4.35);

export default class World {
  experience: Experience;
  scene: THREE.Scene;
  resources: Resources;
  environment: Environment;
  house: House;
  houseLights: HouseLights;
  floorVisibility: FloorVisibility;
  lightRooms: LightRooms;
  private tvScreen: TvScreen;
  collisions: Collisions;
  acoustics: AcousticOcclusion;
  doors: Doors;
  player: Player;
  senses: Senses;
  nanny: Nanny;
  gameAudio: GameAudio;
  sensesOverlay: SensesOverlay;
  exitCorridor: ExitCorridor;
  private balancingDebug: BalancingDebug;
  private madnessDebug: MadnessDebug;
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
    this.tvScreen = new TvScreen(this.house);
    this.collisions = new Collisions(this.house);
    this.lightRooms = new LightRooms(this.house, this.collisions);
    this.doors = new Doors(this.house);
    this.acoustics = new AcousticOcclusion(
      this.collisions,
      this.house,
      this.doors
    );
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
    this.exitCorridor = new ExitCorridor(
      this.house,
      this.doors,
      this.houseLights,
      this.player,
      this.nanny,
      this.senses,
      this.gameAudio
    );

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
    this.setEndingDebug();
    this.madnessDebug = new MadnessDebug(this.experience, this);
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

  private setEndingDebug(): void {
    const { ui, acousticsUi } = this.experience.debug;
    if (!ui || acousticsUi) return;

    ui.addFolder({ title: "Ending", expanded: false })
      .addButton({ title: "Go to the exit door" })
      .on("click", () => {
        this.balancingDebug.disableOpenAllDoors();
        this.exitCorridor.stageAtDoor();
      });
  }

  private connectDoors(): () => void {
    for (const door of this.doors.doors) this.player.registerUsable(door);

    return this.player.on("used", ({ targetId, itemId }) => {
      const result = this.doors.use(targetId, itemId, this.player.position);
      if (result === "unlocked") this.player.consumeHeldItem();
      this.exitCorridor.onDoorUsed(targetId, result);
    });
  }

  // Title backdrop: the empty living room. The nanny goes back to her spawn, out of the shot;
  // the run's reset puts the rest back before the wake-up
  public stageTitle(): void {
    this.player.enabled = false;
    this.nanny.reset();
    // The title is the live scene, but trailLevel only follows the madness in play: the last run's
    // trails would linger behind the menu
    this.experience.renderer.dollVision.clearTrails();
    const camera = this.experience.camera.instance;
    const view = this.house.instance.getObjectByName("TITLE_camera");
    if (view) {
      view.getWorldPosition(camera.position);
      view.getWorldQuaternion(camera.quaternion);
    } else {
      camera.position.copy(TITLE_FALLBACK_POSITION);
      camera.lookAt(TITLE_FALLBACK_TARGET);
    }
  }

  public reset(): void {
    this.exitCorridor.reset();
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
    const brightnessStep = this.experience.input.state.brightnessStep;
    if (brightnessStep !== 0) this.houseLights.stepAmbient(brightnessStep);
    this.player.update();
    this.nanny.update();
    this.senses.update();
    this.experience.renderer.dollVision.trailLevel = this.senses.eyes.madness;
    this.player.madnessLevel = this.senses.eyes.madness;
    this.gameAudio.update();
    this.sensesOverlay.update();

    this.exitCorridor.update();
  }

  public destroy(): void {
    this.madnessDebug.destroy();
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
    this.tvScreen.destroy();
    this.houseLights.destroy();
    this.floorVisibility.destroy();
    this.lightRooms.destroy();
    this.house.destroy();
    this.environment.destroy();
  }
}
