import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Pane } from "tweakpane";
import NannyBody from "../Game/Nanny/NannyBody";
import NannySequences, {
  NANNY_SEQUENCES,
  type NannySequence,
} from "./NannySequences";

const MODEL = "/models/nanny.glb";
const FRAME = 1 / 30;
const GRID_CELL = 0.5;
const LEAN_BONE = "mixamorigSpine";
const HEAD_BONE = "mixamorigHead";

type View = "front" | "back" | "side" | "threeQuarter" | "face" | "top";

// Standalone page (nanny.html) to look at the nanny's clips without the game
export default class NannyViewer {
  private info = document.getElementById("viewer-info");
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
  private controls: OrbitControls;
  private clock = new THREE.Timer();
  private pane = new Pane({ title: "Nanny viewer" });

  private ambient = new THREE.HemisphereLight("#ffffff", "#30303a", 1.2);
  private key = new THREE.DirectionalLight("#ffffff", 2.5);
  private grid = new THREE.GridHelper(20, 20 / GRID_CELL, "#666", "#333");
  private floor: THREE.Mesh;

  private model: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private skeleton: THREE.SkeletonHelper | null = null;
  private sequences: NannySequences | null = null;
  private materials: THREE.MeshStandardMaterial[] = [];
  private leanBone: THREE.Object3D | null = null;
  private headBone = new THREE.Vector3();

  private leanQuaternion = new THREE.Quaternion();
  private parentQuaternion = new THREE.Quaternion();
  private parentInverse = new THREE.Quaternion();
  private modelQuaternion = new THREE.Quaternion();

  private leanAxis = new THREE.Vector3(1, 0, 0);

  public readonly params = {
    clip: "",
    playing: true,
    loop: true,
    timeScale: 1,
    fade: 0.35,
    time: 0,
    duration: 0,
    scrub: 0,
    from: "",
    to: "",
    treadmill: false,
    walkSpeed: 0.65,
    gameSpeed: 0.7,
    lean: 0,
    yaw: 0,
    autoRotate: false,
    skeleton: false,
    wireframe: false,
    ambient: 1.2,
    keyLight: 2.5,
    background: "#1b1b1f",
    grid: true,
    view: "threeQuarter" as View,
    sequence: "patrol" as NannySequence,
  };

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 1, 0);
    this.floor = this.createFloor();

    this.setScene();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("keydown", (event) => this.onKeyDown(event));
    this.load().then(() => this.setDebug());
    this.renderer.setAnimationLoop(() => this.update());
  }

  private createFloor(): THREE.Mesh {
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(10, 48),
      new THREE.MeshStandardMaterial({ color: "#2a2a30", roughness: 1 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    return floor;
  }

  private setScene(): void {
    this.scene.background = new THREE.Color(this.params.background);
    this.key.position.set(2, 4, -3);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.camera.near = 0.5;
    this.key.shadow.camera.far = 12;
    this.grid.position.y = 0.001;
    this.scene.add(this.ambient, this.key, this.floor, this.grid);
  }

  private async load(): Promise<void> {
    const draco = new DRACOLoader().setDecoderPath(
      `${import.meta.env.BASE_URL}draco/`
    );
    const gltf = await new GLTFLoader().setDRACOLoader(draco).loadAsync(MODEL);

    this.model = gltf.scene;
    this.model.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.castShadow = true;
      if (child.material instanceof THREE.MeshStandardMaterial) {
        this.materials.push(child.material);
      }
    });
    this.scene.add(this.model);
    this.leanBone = this.model.getObjectByName(LEAN_BONE) ?? null;

    this.skeleton = new THREE.SkeletonHelper(this.model);
    this.skeleton.visible = false;
    this.scene.add(this.skeleton);

    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of gltf.animations) {
      this.actions.set(clip.name, this.mixer.clipAction(clip));
    }
    this.sequences = new NannySequences(new NannyBody(this.scene, gltf));

    const names = [...this.actions.keys()];
    const first = names.includes("idle") ? "idle" : names[0];
    this.params.from = first;
    this.params.to = names.includes("walk") ? "walk" : first;
    this.play(first, 0);
    this.setView(this.params.view);
  }

  private play(name: string, fade = this.params.fade): void {
    const action = this.actions.get(name);
    if (!action) return;
    if (this.sequences?.current) this.sequences.stop();
    this.params.clip = name;
    this.params.duration = action.getClip().duration;
    this.applyLoop(action);
    action.reset().play();
    if (this.current && this.current !== action && fade > 0) {
      action.crossFadeFrom(this.current, fade, false);
    } else if (this.current && this.current !== action) {
      this.current.stop();
    }
    this.current = action;
    this.params.playing = true;
  }

  private applyLoop(action: THREE.AnimationAction): void {
    action.setLoop(
      this.params.loop ? THREE.LoopRepeat : THREE.LoopOnce,
      Infinity
    );
    action.clampWhenFinished = !this.params.loop;
  }

  private playSequence(name: NannySequence): void {
    if (!this.sequences || !this.mixer) return;
    this.mixer.stopAllAction();
    this.current = null;
    this.params.yaw = 0;
    this.params.autoRotate = false;
    this.params.playing = true;
    this.sequences.play(name);
  }

  private seek(time: number): void {
    if (this.sequences?.current) this.play(this.params.clip, 0);
    if (!this.current || !this.mixer) return;
    this.params.playing = false;
    for (const action of this.actions.values()) {
      if (action !== this.current) action.stop();
    }
    this.current.reset().play();
    this.current.setEffectiveWeight(1);
    this.current.time = THREE.MathUtils.clamp(time, 0, this.params.duration);
    this.mixer.update(0);
  }

  private setView(view: View): void {
    const target = new THREE.Vector3(0, 1, 0);
    const positions: Record<View, [number, number, number]> = {
      front: [0, 1.2, -4.5],
      back: [0, 1.2, 4.5],
      side: [4.5, 1.2, 0],
      threeQuarter: [3, 1.6, -3.5],
      face: [0, 1.65, -1.3],
      top: [0, 6, -0.01],
    };
    if (view === "face" && this.model) {
      this.model.getObjectByName(HEAD_BONE)?.getWorldPosition(this.headBone);
      target.copy(this.headBone);
    }
    this.camera.position.fromArray(positions[view]);
    this.controls.target.copy(target);
    this.controls.update();
  }

  private setDebug(): void {
    const p = this.params;
    const names = [...this.actions.keys()];
    const options = Object.fromEntries(names.map((name) => [name, name]));

    const clip = this.pane.addFolder({ title: "Clip" });
    clip
      .addBinding(p, "clip", { options })
      // pane.refresh() also emits "change" after play() sets p.clip; replaying would reset the fade-in.
      .on("change", ({ value }) => {
        if (this.actions.get(value) !== this.current) this.play(value);
      });
    clip.addBinding(p, "playing");
    clip.addBinding(p, "loop").on("change", () => {
      if (!this.current) return;
      this.applyLoop(this.current);
      this.current.reset().play();
    });
    clip.addBinding(p, "timeScale", { min: -2, max: 3, step: 0.05 });
    clip.addBinding(p, "fade", { label: "crossfade", min: 0, max: 2 });
    clip
      .addBinding(p, "scrub", { label: "scrub %", min: 0, max: 100, step: 0.1 })
      .on("change", ({ value }) => this.seek((value / 100) * p.duration));
    clip.addButton({ title: "◀ previous frame" }).on("click", () => {
      this.seek(p.time - FRAME);
    });
    clip.addButton({ title: "next frame ▶" }).on("click", () => {
      this.seek(p.time + FRAME);
    });
    clip
      .addButton({ title: "restart" })
      .on("click", () => this.play(p.clip, 0));

    const transition = this.pane.addFolder({ title: "Transition" });
    transition.addBinding(p, "from", { options });
    transition.addBinding(p, "to", { options });
    transition.addButton({ title: "Play from → to" }).on("click", () => {
      this.play(p.from, 0);
      window.setTimeout(() => this.play(p.to), 1000);
    });

    const sequences = this.pane.addFolder({ title: "Game sequences" });
    sequences.addBinding(p, "sequence", {
      options: Object.fromEntries(
        Object.entries(NANNY_SEQUENCES).map(([name, label]) => [label, name])
      ),
    });
    sequences
      .addButton({ title: "Play sequence" })
      .on("click", () => this.playSequence(p.sequence));
    sequences
      .addButton({ title: "Stop (back to clips)" })
      .on("click", () => this.play(p.clip, 0));
    const ss = this.sequences!.settings;
    sequences.addBinding(ss, "loop");
    sequences.addBinding(ss, "patrolSpeed", { min: 0.1, max: 3, step: 0.05 });
    sequences.addBinding(ss, "investigateSpeed", {
      min: 0.1,
      max: 3,
      step: 0.05,
    });
    sequences.addBinding(ss, "runSpeed", { min: 0.5, max: 5, step: 0.05 });
    sequences.addBinding(ss, "listenDuration", { min: 0.5, max: 6 });
    sequences.addBinding(ss, "screamDuration", { min: 0.5, max: 6 });
    sequences.addBinding(ss, "leanAngle", { min: 0, max: 60 });
    sequences.addBinding(ss, "arcTurn", { min: 0, max: 2 });
    sequences.addBinding(ss, "twistAmount", { min: 0, max: 1.5 });

    const walk = this.pane.addFolder({ title: "Walk test", expanded: false });
    walk.addBinding(p, "treadmill", { label: "moving floor" });
    walk.addBinding(p, "walkSpeed", {
      label: "clip speed m/s",
      min: 0.1,
      max: 3,
      step: 0.01,
    });
    walk.addBinding(p, "gameSpeed", {
      label: "game speed m/s",
      min: 0,
      max: 3,
      step: 0.05,
    });
    walk.addButton({ title: "patrol speed (0.7)" }).on("click", () => {
      p.gameSpeed = 0.7;
    });
    walk.addButton({ title: "investigate speed (1.4)" }).on("click", () => {
      p.gameSpeed = 1.4;
    });
    walk.addButton({ title: "walk clip speed (0.65)" }).on("click", () => {
      p.walkSpeed = 0.65;
    });
    // Estimated from the jog's foot travel, to check on the moving floor
    walk.addButton({ title: "run clip speed (2.3)" }).on("click", () => {
      p.walkSpeed = 2.3;
    });
    walk
      .addButton({ title: "Match timeScale to game speed" })
      .on("click", () => {
        p.timeScale = p.gameSpeed / p.walkSpeed;
      });

    const pose = this.pane.addFolder({ title: "Pose", expanded: false });
    pose.addBinding(p, "lean", { label: "lean °", min: -30, max: 60, step: 1 });
    pose.addBinding(p, "yaw", { label: "yaw °", min: -180, max: 180, step: 1 });
    pose.addBinding(p, "autoRotate", { label: "auto rotate" });

    const view = this.pane.addFolder({ title: "View", expanded: false });
    view
      .addBinding(p, "view", {
        options: {
          "3/4": "threeQuarter",
          front: "front",
          back: "back",
          side: "side",
          face: "face",
          top: "top",
        },
      })
      .on("change", ({ value }) => this.setView(value));
    view
      .addBinding(p, "skeleton")
      .on(
        "change",
        ({ value }) => this.skeleton && (this.skeleton.visible = value)
      );
    view.addBinding(p, "wireframe").on("change", ({ value }) => {
      for (const material of this.materials) material.wireframe = value;
    });
    view.addBinding(p, "grid").on("change", ({ value }) => {
      this.grid.visible = value;
    });
    view
      .addBinding(p, "ambient", { min: 0, max: 4 })
      .on("change", ({ value }) => (this.ambient.intensity = value));
    view
      .addBinding(p, "keyLight", { min: 0, max: 8 })
      .on("change", ({ value }) => (this.key.intensity = value));
    view
      .addBinding(p, "background")
      .on(
        "change",
        ({ value }) => (this.scene.background = new THREE.Color(value))
      );

    this.pane.addButton({ title: "Back to the game" }).on("click", () => {
      window.location.href = "/#debug";
    });
  }

  private onKeyDown(event: KeyboardEvent): void {
    if ((event.target as HTMLElement | null)?.closest("input")) return;
    const names = [...this.actions.keys()];
    if (event.code === "Space") {
      this.params.playing = !this.params.playing;
    } else if (event.key === "ArrowRight") {
      this.seek(this.params.time + FRAME);
    } else if (event.key === "ArrowLeft") {
      this.seek(this.params.time - FRAME);
    } else if (/^Digit[1-9]$/.test(event.code)) {
      const name = names[Number(event.code.slice(5)) - 1];
      if (name) this.play(name);
    } else if (event.key.toLowerCase() === "h") {
      this.pane.hidden = !this.pane.hidden;
    } else {
      return;
    }
    this.pane.refresh();
  }

  private resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private update(): void {
    this.clock.update();
    const delta = Math.min(this.clock.getDelta(), 0.1);
    const p = this.params;

    const sequence = this.sequences?.current ? this.sequences : null;
    if (sequence) {
      sequence.update(p.playing ? delta * p.timeScale : 0);
      this.grid.position.x =
        (this.grid.position.x - sequence.moved.x) % GRID_CELL;
      this.grid.position.z =
        (this.grid.position.z - sequence.moved.y) % GRID_CELL;
    } else if (this.mixer && this.current) {
      this.current.timeScale = p.timeScale;
      // Also while paused: re-applies the clip's pose under the lean
      this.mixer.update(p.playing ? delta : 0);
      p.time = this.current.time;
    }

    if (this.model && !sequence) {
      if (p.autoRotate) p.yaw = ((p.yaw + delta * 30 + 180) % 360) - 180;
      this.model.rotation.y = THREE.MathUtils.degToRad(p.yaw);
      if (p.lean !== 0) this.applyLean(THREE.MathUtils.degToRad(p.lean));
    }

    // She walks towards her -Z, so the floor slides towards her +Z
    if (p.treadmill && p.playing && !sequence) {
      const yaw = THREE.MathUtils.degToRad(p.yaw);
      const distance = p.walkSpeed * p.timeScale * delta;
      this.grid.position.x =
        (this.grid.position.x + Math.sin(yaw) * distance) % GRID_CELL;
      this.grid.position.z =
        (this.grid.position.z + Math.cos(yaw) * distance) % GRID_CELL;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.pane.refresh();
    this.updateInfo();
  }

  private applyLean(lean: number): void {
    if (!this.leanBone || !this.model) return;
    const parent = this.leanBone.parent!;
    parent.updateWorldMatrix(true, false);
    parent.getWorldQuaternion(this.parentQuaternion);
    this.model.getWorldQuaternion(this.modelQuaternion);
    this.parentQuaternion.premultiply(this.modelQuaternion.invert());
    this.parentInverse.copy(this.parentQuaternion).invert();
    this.leanQuaternion
      .setFromAxisAngle(this.leanAxis, -lean)
      .premultiply(this.parentInverse)
      .multiply(this.parentQuaternion);
    this.leanBone.quaternion.premultiply(this.leanQuaternion);
  }

  private updateInfo(): void {
    if (!this.info) return;
    const p = this.params;
    const keys = [...this.actions.keys()]
      .map((name, i) => `${i + 1} ${name}`)
      .join("  ");
    const sequence = this.sequences?.current;
    const playing = sequence
      ? `sequence ${sequence}  step ${this.sequences!.stepLabel}  ×${p.timeScale.toFixed(2)}`
      : `${p.clip}  ${p.time.toFixed(2)} / ${p.duration.toFixed(2)} s  ×${p.timeScale.toFixed(2)}`;
    this.info.textContent =
      `${playing}` +
      `${p.playing ? "" : "  (paused)"}\n` +
      `${keys}   space play/pause   ←/→ frame   H panel`;
  }
}
