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
import LightsEditor from "../Lighting/LightsEditor";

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
  private lightsEditor?: LightsEditor;
  private unsubscribeLightsReady?: () => void;

  constructor(canvas?: HTMLCanvasElement, lightsMode = false) {
    if (instance) {
      return instance;
    }
    instance = this;

    this.canvas = canvas!;
    //SETUP
    this.debug = new Debug(lightsMode);
    this.sizes = lightsMode
      ? new Sizes(this.canvas.parentElement, 2)
      : new Sizes();
    this.time = new Time();
    this.input = new InputManager();
    this.scene = new THREE.Scene();
    this.camera = new Camera();
    // The KTX2 loader picks its GPU format from the renderer, so it comes first
    this.renderer = new Renderer();
    this.resources = new Resources(
      lightsMode
        ? sources.filter(
            (source) => source.name === "house" || source.name === "nanny"
          )
        : sources,
      lightsMode ? [] : sounds,
      this.renderer.instance
    );
    if (!lightsMode) this.audio = new AudioManager(sounds);
    if (lightsMode) {
      this.unsubscribeLightsReady = this.resources.on("ready", () => {
        this.lightsEditor = new LightsEditor(this);
        document.getElementById("lights-loading")?.setAttribute("hidden", "");
      });
    } else {
      this.game = new Game();
    }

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
    this.game?.update();
    this.lightsEditor?.update();
    this.camera.update();
    this.renderer.update();
  }

  destroy() {
    this.input.destroy();
    this.game?.destroy();
    this.unsubscribeLightsReady?.();
    this.lightsEditor?.destroy();
    this.camera.destroy();
    this.audio?.destroy();
    this.debug.destroy();
    this.sizes.destroy();
  }
}
