import * as THREE from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import EventEmitter from "./EventEmitter";
import type sources from "../sources";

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
  gltfLoader: GLTFLoader;
  textureLoader: THREE.TextureLoader;
  cubeTextureLoader: THREE.CubeTextureLoader;
}

export default class Resources extends EventEmitter<{ ready: void }> {
  private sources: readonly Source[];
  private loaders!: Loaders;
  private gltfs = new Map<string, GLTF>();
  private textures = new Map<string, THREE.Texture>();
  private cubeTextures = new Map<string, THREE.CubeTexture>();
  private toLoad: number;
  private loaded: number = 0;

  constructor(sources: readonly Source[]) {
    super();
    this.sources = sources;
    this.toLoad = this.sources.length;

    this.setLoaders();
    this.startLoading();
  }

  private setLoaders(): void {
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);

    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);

    this.loaders = {
      dracoLoader,
      gltfLoader,
      textureLoader: new THREE.TextureLoader(),
      cubeTextureLoader: new THREE.CubeTextureLoader(),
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
  }

  private sourceLoaded(): void {
    this.loaded++;

    if (this.loaded === this.toLoad) {
      // Everything is loaded up front, so the decoder workers are no longer needed
      this.loaders.dracoLoader.dispose();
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

  private getFrom<T>(items: Map<string, T>, name: string): T {
    const item = items.get(name);
    if (!item) throw new Error(`Resource "${name}" is not loaded`);

    return item;
  }
}
