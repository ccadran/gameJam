import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Pane } from "tweakpane";

const SPACING = 1.7;
const VARIANTS = [
  { label: "original", path: "/models/nanny.glb" },
  { label: "95 %", path: "/models/nanny-lod/nanny_95.glb" },
  { label: "90 %", path: "/models/nanny-lod/nanny_90.glb" },
  { label: "85 %", path: "/models/nanny-lod/nanny_85.glb" },
  { label: "80 %", path: "/models/nanny-lod/nanny_80.glb" },
  { label: "75 %", path: "/models/nanny-lod/nanny_75.glb" },
  { label: "50 %", path: "/models/nanny-lod/nanny_50.glb" },
  { label: "35 %", path: "/models/nanny-lod/nanny_35.glb" },
  { label: "25 %", path: "/models/nanny-lod/nanny_25.glb" },
  { label: "15 %", path: "/models/nanny-lod/nanny_15.glb" },
] as const;

interface Entry {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  clips: THREE.AnimationClip[];
  materials: THREE.MeshStandardMaterial[];
  label: HTMLDivElement;
  triangles: number;
}

// Standalone page (nanny-lod.html) to compare the nanny at several decimation levels, side by side
export default class NannyLodViewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
  private controls: OrbitControls;
  private clock = new THREE.Timer();
  private pane = new Pane({ title: "Nanny LOD" });
  private entries: Entry[] = [];
  private head = new THREE.Vector3();

  public readonly params = {
    clip: "idle",
    timeScale: 1,
    wireframe: false,
    texture: true,
    view: "all",
  };

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene.background = new THREE.Color("#1b1b1f");
    const key = new THREE.DirectionalLight("#ffffff", 2.5);
    key.position.set(2, 4, -3);
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#30303a", 1.2), key);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;

    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.load().then(() => this.setDebug());
    this.renderer.setAnimationLoop(() => this.update());
  }

  private async load(): Promise<void> {
    const draco = new DRACOLoader().setDecoderPath(
      `${import.meta.env.BASE_URL}draco/`
    );
    const loader = new GLTFLoader().setDRACOLoader(draco);
    const offset = ((VARIANTS.length - 1) * SPACING) / 2;
    const gltfs = await Promise.all(
      VARIANTS.map((v) => loader.loadAsync(v.path))
    );

    gltfs.forEach((gltf, index) => {
      let triangles = 0;
      const materials: THREE.MeshStandardMaterial[] = [];
      gltf.scene.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const geometry = child.geometry as THREE.BufferGeometry;
        triangles += (geometry.index?.count ?? 0) / 3;
        if (child.material instanceof THREE.MeshStandardMaterial)
          materials.push(child.material);
      });
      gltf.scene.position.x = offset - index * SPACING;
      this.scene.add(gltf.scene);

      const label = document.createElement("div");
      label.className = "lod-label";
      label.textContent = `${VARIANTS[index].label}\n${Math.round(triangles).toLocaleString("en")} triangles`;
      document.body.appendChild(label);

      this.entries.push({
        root: gltf.scene,
        mixer: new THREE.AnimationMixer(gltf.scene),
        clips: gltf.animations,
        materials,
        label,
        triangles,
      });
    });
    this.play(this.params.clip);
    this.setView("all");
  }

  private play(name: string): void {
    for (const entry of this.entries) {
      entry.mixer.stopAllAction();
      const clip = entry.clips.find((c) => c.name === name);
      if (clip) entry.mixer.clipAction(clip).reset().play();
    }
  }

  private setView(view: string): void {
    const width = (VARIANTS.length - 1) * SPACING;
    if (view === "face") {
      this.camera.position.set(0, 1.6, -1.1);
      this.controls.target.set(0, 1.5, 0);
    } else if (view === "far") {
      this.camera.position.set(0, 1.4, -width - 4);
      this.controls.target.set(0, 0.95, 0);
    } else {
      this.camera.position.set(0, 1.4, -width - 1.5);
      this.controls.target.set(0, 0.95, 0);
    }
    this.params.view = view;
  }

  private setDebug(): void {
    const clips = this.entries[0]?.clips.map((c) => c.name) ?? [];
    this.pane
      .addBinding(this.params, "clip", {
        options: Object.fromEntries(clips.map((c) => [c, c])),
      })
      .on("change", (e) => this.play(e.value));
    this.pane.addBinding(this.params, "timeScale", { min: 0, max: 2 });
    this.pane
      .addBinding(this.params, "wireframe")
      .on("change", () => this.applyMaterials());
    this.pane
      .addBinding(this.params, "texture")
      .on("change", () => this.applyMaterials());
    this.pane
      .addBinding(this.params, "view", {
        options: { all: "all", face: "face", far: "far" },
      })
      .on("change", (e) => this.setView(e.value));
  }

  private applyMaterials(): void {
    for (const entry of this.entries)
      for (const material of entry.materials) {
        material.wireframe = this.params.wireframe;
        material.map = this.params.texture
          ? (material.userData.map ?? material.map)
          : null;
        material.userData.map ??= material.map;
        material.needsUpdate = true;
      }
  }

  private resize(): void {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  private update(): void {
    this.clock.update();
    const delta = this.clock.getDelta() * this.params.timeScale;
    this.controls.update();
    for (const entry of this.entries) {
      entry.mixer.update(delta);
      this.head.set(entry.root.position.x, 0, 0).project(this.camera);
      entry.label.style.left = `${((this.head.x + 1) / 2) * window.innerWidth}px`;
      entry.label.style.top = `${((1 - this.head.y) / 2) * window.innerHeight}px`;
    }
    this.renderer.render(this.scene, this.camera);
  }
}
