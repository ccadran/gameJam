import * as THREE from "three";
import Experience from "../../Experience/Experience";
import ExitZone from "../Interactables/ExitZone";
import type Door from "../Interactables/Door";
import type { DoorUseResult } from "../Interactables/Door";
import type Doors from "../Interactables/Doors";
import type GameAudio from "../Audio/GameAudio";
import type Nanny from "../Nanny/Nanny";
import type Player from "../Player/Player";
import type Senses from "../Senses/Senses";
import type House from "./House";
import type HouseLights from "./HouseLights";
import type { HouseLight } from "./HouseLights";

const EXIT_DOOR = "exit";
// The radio starts this far (m) past the exit door's hinge; the corridor runs along +x
const RADIO_START_DISTANCE = 2;
// Without the radio file the run still ends, after this long (s)
const FALLBACK_RADIO_DURATION = 30;
// The lamp by the radio crackles while it plays (a sound on each outage) and goes out just before
// the end
const LAMP = "ending_chevalet001";
const LAMP_STRESS = 0.15;
const LAMP_OUT_BEFORE_END = 0.5;
// The exit door slams shut behind the player when the radio starts
const DOOR_SLAM_DURATION = 0.18;
// Debug: the player is put this far (m) before the exit door, facing the corridor (+x)
const DEBUG_DOOR_DISTANCE = 1;

// The way out is a dead end: past the exit door everything falls quiet, a few steps further the
// radio at the far end starts, and when it ends so does the run
export default class ExitCorridor {
  private experience: Experience;
  private player: Player;
  private nanny: Nanny;
  private senses: Senses;
  private gameAudio: GameAudio;
  private zone: ExitZone;
  private door: Door;
  private doorPosition = new THREE.Vector3();
  private stagePosition = new THREE.Vector3();
  private lamp: HouseLight | undefined;
  private lampPosition = new THREE.Vector3();
  private lampOutages = 0;
  private entered = false;
  // Time left on the radio once it has started, -1 before
  private remaining = -1;

  constructor(
    house: House,
    doors: Doors,
    houseLights: HouseLights,
    player: Player,
    nanny: Nanny,
    senses: Senses,
    gameAudio: GameAudio
  ) {
    this.experience = new Experience();
    this.player = player;
    this.nanny = nanny;
    this.senses = senses;
    this.gameAudio = gameAudio;
    this.zone = new ExitZone(house);
    this.door = doors.get(EXIT_DOOR);
    this.door.instance.getWorldPosition(this.doorPosition);
    this.lamp = houseLights.getLight(LAMP);
    this.lamp?.instance.getWorldPosition(this.lampPosition);
  }

  // Only the players' own opening: openAllDoors (debug) must not silence her
  public onDoorUsed(targetId: string, result: DoorUseResult | null): void {
    if (targetId !== EXIT_DOOR || this.nanny.silenced) return;
    if (result !== "unlocked" && result !== "opened") return;

    this.silenceNanny();
  }

  private silenceNanny(): void {
    this.nanny.silenced = true;
    this.gameAudio.silenceNanny();
  }

  public update(): void {
    if (!this.entered) {
      if (this.zone.contains(this.player.position)) this.enter();
      return;
    }

    if (this.remaining < 0) {
      const past = this.player.position.x - this.doorPosition.x;
      if (past >= RADIO_START_DISTANCE) this.startRadio();
      return;
    }

    this.remaining -= this.experience.time.delta;
    this.updateLamp();
    if (this.remaining <= 0) this.experience.game.kill("corridor");
  }

  private enter(): void {
    this.entered = true;
    // Also when openAllDoors (debug) let the player through without opening the door
    this.nanny.silenced = true;
    this.senses.eyes.calm = true;
    this.senses.ears.calm = true;
    this.senses.ears.tinnitus = false;
    this.gameAudio.enterCorridor();
  }

  private startRadio(): void {
    const duration = this.gameAudio.startCorridorRadio();
    this.remaining = duration > 0 ? duration : FALLBACK_RADIO_DURATION;
    // No way back: the door shuts and locks again (the key was spent on it)
    this.door.close(DOOR_SLAM_DURATION);
    this.door.isLocked = true;
    if (this.lamp) {
      this.lamp.stress = LAMP_STRESS;
      this.lampOutages = this.lamp.outages;
    }
  }

  private updateLamp(): void {
    const lamp = this.lamp;
    if (!lamp || lamp.stress >= 1) return;

    if (this.remaining <= LAMP_OUT_BEFORE_END) lamp.stress = 1;
    else if (lamp.outages === this.lampOutages) return;
    this.lampOutages = lamp.outages;
    this.gameAudio.playLampCrackle(this.lampPosition);
  }

  // Debug only: puts the player in front of the closed, unlocked exit door, so that opening it
  // plays the ending as in a real run
  public stageAtDoor(): void {
    this.reset();
    this.nanny.silenced = false;
    this.door.isLocked = false;
    this.door.close(0);
    this.door.getDoorwayCenter(this.stagePosition);
    this.stagePosition.set(
      this.stagePosition.x - DEBUG_DOOR_DISTANCE,
      this.doorPosition.y,
      this.stagePosition.z
    );
    this.player.setPose(this.stagePosition, -Math.PI / 2);
  }

  public reset(): void {
    this.entered = false;
    this.remaining = -1;
    if (this.lamp) this.lamp.stress = 0;
  }
}
