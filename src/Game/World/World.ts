import Experience from "../../Experience/Experience";
import * as THREE from "three";
import Environment from "./Environment";
import House from "./House";
import Senses from "../Senses/Senses";
import type Resources from "../../Utils/Resources";

const DOLL_EYE_HEIGHT = 1.1;

export default class World {
  experience: Experience;
  scene: THREE.Scene;
  resources: Resources;
  environment: Environment;
  house: House;
  senses: Senses;

  constructor() {
    this.experience = new Experience();
    this.scene = this.experience.scene;
    this.resources = this.experience.resources;
    this.environment = new Environment();
    this.house = new House();
    this.senses = new Senses();

    this.placeCameraAtSpawn();
  }

  // Temporary: the camera stays at the spawn until a Player class drives it
  private placeCameraAtSpawn(): void {
    const spawn = this.house.getMarker("SPAWN_player");
    const camera = this.experience.camera.instance;

    spawn.getWorldPosition(camera.position);
    camera.position.y += DOLL_EYE_HEIGHT;
    spawn.getWorldQuaternion(camera.quaternion);
  }

  public reset(): void {
    this.senses.reset();
  }

  public update(): void {
    this.senses.update();
  }

  public destroy(): void {
    this.house.destroy();
    this.environment.destroy();
    this.senses.destroy();
  }
}
