import * as THREE from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import EventEmitter from "./EventEmitter";

type SourceType = "gltfModel" | "texture" | "cubeTexture";

export interface Source {
  name: string;
  type: SourceType;
  path: string | string[];
}

interface Loaders {
  gltfLoader: GLTFLoader;
  textureLoader: THREE.TextureLoader;
  cubeTextureLoader: THREE.CubeTextureLoader;
}

interface Items {
  [key: string]: GLTF | THREE.Texture | THREE.CubeTexture;
}

export default class Resources extends EventEmitter {
  private sources: Source[];
  private loaders!: Loaders;
  private items: Items = {};
  private toLoad: number;
  private loaded: number = 0;

  constructor(sources: Source[]) {
    super();
    this.sources = sources;
    this.toLoad = this.sources.length;

    this.setLoaders();
    this.startLoading();
  }

  private setLoaders(): void {
    this.loaders = {
      gltfLoader: new GLTFLoader(),
      textureLoader: new THREE.TextureLoader(),
      cubeTextureLoader: new THREE.CubeTextureLoader(),
    };
  }

  private startLoading(): void {
    // Aucune source : on déclenche "ready" quand même (en différé, pour laisser le temps aux listeners de s'abonner)
    if (this.toLoad === 0) {
      setTimeout(() => this.trigger("ready"));
      return;
    }

    for (const source of this.sources) {
      switch (source.type) {
        case "gltfModel":
          this.loaders.gltfLoader.load(source.path as string, (file) => {
            this.sourceLoaded(source, file);
          });
          break;

        case "texture":
          this.loaders.textureLoader.load(source.path as string, (file) => {
            this.sourceLoaded(source, file);
          });
          break;

        case "cubeTexture":
          this.loaders.cubeTextureLoader.load(
            source.path as string[],
            (file) => {
              this.sourceLoaded(source, file);
            }
          );
          break;
      }
    }
  }

  private sourceLoaded(
    source: Source,
    file: GLTF | THREE.Texture | THREE.CubeTexture
  ): void {
    this.items[source.name] = file;
    this.loaded++;

    if (this.loaded === this.toLoad) {
      this.trigger("ready");
    }
  }

  /**
   * Récupère une ressource déjà chargée par son nom.
   */
  getItem(name: string): GLTF | THREE.Texture | THREE.CubeTexture | undefined {
    if (!this.items[name]) console.log("No ressources with this name");

    return this.items[name];
  }
}
