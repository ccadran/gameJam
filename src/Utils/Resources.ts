import * as THREE from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import EventEmitter from "./EventEmitter";
import type sources from "../sources";
import type { SoundDefinition, SoundName } from "../Audio/sounds";

type SourceType = "gltfModel" | "texture" | "cubeTexture";

export interface Source {
  name: string;
  type: SourceType;
  path: string | string[];
}

type SourceName<T extends SourceType> = Extract<
  (typeof sources)[number],
  { type: T }
>["name"];

interface Loaders {
  dracoLoader: DRACOLoader;
  ktx2Loader: KTX2Loader;
  gltfLoader: GLTFLoader;
  textureLoader: THREE.TextureLoader;
  cubeTextureLoader: THREE.CubeTextureLoader;
  audioLoader: THREE.AudioLoader;
}

// progress: the share of files loaded, 0–1
export default class Resources extends EventEmitter<{
  progress: number;
  ready: void;
}> {
  private sources: readonly Source[];
  private sounds: readonly SoundDefinition[];
  private loaders!: Loaders;
  private gltfs = new Map<string, GLTF>();
  private textures = new Map<string, THREE.Texture>();
  private cubeTextures = new Map<string, THREE.CubeTexture>();
  private audioBuffers = new Map<string, AudioBuffer[]>();
  private toLoad: number;
  private loaded: number = 0;

  constructor(
    sources: readonly Source[],
    sounds: readonly SoundDefinition[],
    renderer: THREE.WebGLRenderer
  ) {
    super();
    this.sources = sources;
    this.sounds = sounds;
    this.toLoad =
      this.sources.length +
      sounds.reduce((total, sound) => total + sound.files.length, 0);

    this.setLoaders(renderer);
    this.startLoading();
  }

  private setLoaders(renderer: THREE.WebGLRenderer): void {
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);

    const ktx2Loader = new KTX2Loader();
    ktx2Loader.setTranscoderPath(`${import.meta.env.BASE_URL}basis/`);
    ktx2Loader.detectSupport(renderer);

    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);
    gltfLoader.setKTX2Loader(ktx2Loader);

    this.loaders = {
      dracoLoader,
      ktx2Loader,
      gltfLoader,
      textureLoader: new THREE.TextureLoader(),
      cubeTextureLoader: new THREE.CubeTextureLoader(),
      audioLoader: new THREE.AudioLoader(),
    };
  }

  private startLoading(): void {
    // Deferred so listeners registered right after construction still receive "ready"
    if (this.toLoad === 0) {
      setTimeout(() => this.trigger("ready"));
      return;
    }

    for (const source of this.sources) {
      switch (source.type) {
        case "gltfModel":
          this.loaders.gltfLoader.load(source.path as string, (file) => {
            this.gltfs.set(source.name, file);
            this.sourceLoaded();
          });
          break;

        case "texture":
          this.loaders.textureLoader.load(source.path as string, (file) => {
            this.textures.set(source.name, file);
            this.sourceLoaded();
          });
          break;

        case "cubeTexture":
          this.loaders.cubeTextureLoader.load(
            source.path as string[],
            (file) => {
              this.cubeTextures.set(source.name, file);
              this.sourceLoaded();
            }
          );
          break;
      }
    }

    this.loadSounds();
  }

  // A missing or broken sound only warns, so a file being swapped never blocks the game
  private loadSounds(): void {
    for (const sound of this.sounds) {
      const buffers: AudioBuffer[] = [];
      this.audioBuffers.set(sound.name, buffers);

      for (const file of sound.files) {
        this.loaders.audioLoader.load(
          file,
          (buffer) => {
            buffers.push(buffer);
            this.sourceLoaded();
          },
          undefined,
          () => {
            console.warn(`Sound "${sound.name}": could not load ${file}`);
            this.sourceLoaded();
          }
        );
      }
    }
  }

  private sourceLoaded(): void {
    this.loaded++;
    this.trigger("progress", this.loaded / this.toLoad);

    if (this.loaded === this.toLoad) {
      // Everything is loaded up front, so the decoder and transcoder workers are no longer needed
      this.loaders.dracoLoader.dispose();
      this.loaders.ktx2Loader.dispose();
      this.trigger("ready");
    }
  }

  getGLTF(name: SourceName<"gltfModel">): GLTF {
    return this.getFrom(this.gltfs, name);
  }

  getTexture(name: SourceName<"texture">): THREE.Texture {
    return this.getFrom(this.textures, name);
  }

  getCubeTexture(name: SourceName<"cubeTexture">): THREE.CubeTexture {
    return this.getFrom(this.cubeTextures, name);
  }

  getAudio(name: SoundName): readonly AudioBuffer[] {
    return this.audioBuffers.get(name) ?? [];
  }

  private getFrom<T>(items: Map<string, T>, name: string): T {
    const item = items.get(name);
    if (!item) throw new Error(`Resource "${name}" is not loaded`);

    return item;
  }
}
