import Resources from "../Utils/Resources";
import Sizes from "../Utils/Sizes";
import Time from "../Utils/Time";
import * as THREE from "three";
import Camera from "./Camera";
import Renderer from "./Renderer";
import sources from "../sources";
import sounds from "../Audio/sounds";
import AudioManager from "../Audio/AudioManager";
import Game from "../Game/Game";
import Debug from "../Utils/Debug";
import InputManager from "../Input/InputManager";

let instance = null as any;

export default class Experience {
  debug!: Debug;
  sizes!: Sizes;
  time!: Time;
  input!: InputManager;
  resources!: Resources;
  scene!: THREE.Scene;
  canvas!: HTMLCanvasElement;
  camera!: Camera;
  audio!: AudioManager;
  renderer!: Renderer;
  game!: Game;
  constructor(canvas?: HTMLCanvasElement) {
    if (instance) {
      return instance;
    }
    instance = this;

    this.canvas = canvas!;
    //SETUP
    this.debug = new Debug();
    this.sizes = new Sizes();
    this.time = new Time();
    this.input = new InputManager();
    this.resources = new Resources(sources, sounds);
    this.scene = new THREE.Scene();
    this.camera = new Camera();
    this.audio = new AudioManager(sounds);
    this.renderer = new Renderer();
    this.game = new Game();

    // window.experience = this;
    this.update();

    this.sizes.on("resize", () => {
      this.resize();
    });

    this.time.on("tick", () => {
      this.update();
    });
  }

  resize() {
    this.camera.resize();
    this.renderer.resize();
  }

  update() {
    this.input.update();
    this.game.update();
    this.camera.update();
    this.renderer.update();
  }

  destroy() {
    this.input.destroy();
    this.game.destroy();
    this.camera.destroy();
    this.audio.destroy();
    this.debug.destroy();
  }
}
