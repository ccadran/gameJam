import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Pane } from "tweakpane";
import gsap from "gsap";

const MODEL = "/models/nanny.glb";
const HAND_BONE = "hand_R";
const LEFT_HAND_BONE = "hand_L";
const HEAD_BONE = "mixamorigHead";
const HIPS_BONE = "mixamorigHips";
const CHEST_BONE = "mixamorigSpine2";
const DOLL_EYE_HEIGHT = 1.1;

// Standalone page (death.html): the doll's camera is grabbed by the nanny's
// `attack` clip. Tune where the camera starts, where it is pulled to, and how
// it follows her hand, without the house or the AI.
class DeathPlayground {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private dollCamera = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
  private freeCamera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  private controls: OrbitControls;
  private clock = new THREE.Timer();
  private pane = new Pane({ title: "Death playground" });

  private model: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private action: THREE.AnimationAction | null = null;
  private hand: THREE.Object3D | null = null;
  private leftHand: THREE.Object3D | null = null;
  private head: THREE.Object3D | null = null;
  private hips: THREE.Object3D | null = null;
  private chest: THREE.Object3D | null = null;
  private dollMarker: THREE.Mesh;
  private timeline: gsap.core.Timeline | null = null;

  private readonly handPosition = new THREE.Vector3();
  private readonly leftHandPosition = new THREE.Vector3();
  private readonly bodyPoint = new THREE.Vector3();
  private readonly push = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly back = new THREE.Vector3();
  private readonly modelQuaternion = new THREE.Quaternion();
  private readonly headPosition = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private readonly fromPosition = new THREE.Vector3();
  private readonly fromQuaternion = new THREE.Quaternion();
  private readonly toPosition = new THREE.Vector3();
  private readonly toQuaternion = new THREE.Quaternion();

  // 0 = free to move, 1 = glued to her hand
  private follow = { weight: 0, pull: 0 };

  public readonly params = {
    view: "doll" as "doll" | "free",
    // Doll pose when she catches it, around her
    startDistance: 0.6,
    startAngle: 180,
    lookAway: 0,
    // Attack time at which she takes the doll (s)
    grabTime: 0.2,
    // Camera between her two hands, in her frame (x right, y up, z forward)
    holdX: 0,
    holdY: 0,
    holdZ: 0,
    lookHeadX: 0,
    lookHeadY: 0.15,
    lookHeadZ: 0,
    pullDuration: 0.2,
    // The camera is kept out of her body: dress (horizontal), chest and head (spheres)
    dressRadius: 0.55,
    chestRadius: 0.3,
    headRadius: 0.35,
    timeScale: 1,
    scrub: 0,
    playing: false,
    time: 0,
  };

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.controls = new OrbitControls(this.freeCamera, canvas);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 1, 0);
    this.freeCamera.position.set(3.5, 2.5, 3.5);
    this.dollMarker = this.createDollMarker();
    this.setScene();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.load().then(() => this.setDebug());
    this.renderer.setAnimationLoop(() => this.update());
  }

  private createDollMarker(): THREE.Mesh {
    const marker = new THREE.Mesh(
      new THREE.ConeGeometry(0.12, 0.35, 12),
      new THREE.MeshStandardMaterial({ color: "#d03a34" })
    );
    marker.geometry.rotateX(Math.PI / 2);
    this.scene.add(marker);
    return marker;
  }

  private setScene(): void {
    this.scene.background = new THREE.Color("#1b1b1f");
    const key = new THREE.DirectionalLight("#ffffff", 2.5);
    key.position.set(2, 4, 3);
    key.castShadow = true;
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(10, 48),
      new THREE.MeshStandardMaterial({ color: "#2a2a30", roughness: 1 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    const grid = new THREE.GridHelper(20, 40, "#666", "#333");
    grid.position.y = 0.001;
    this.scene.add(
      new THREE.HemisphereLight("#ffffff", "#30303a", 1.2),
      key,
      floor,
      grid,
      this.dollCamera
    );
  }

  private async load(): Promise<void> {
    const draco = new DRACOLoader().setDecoderPath(
      `${import.meta.env.BASE_URL}draco/`
    );
    const gltf = await new GLTFLoader().setDRACOLoader(draco).loadAsync(MODEL);
    this.model = gltf.scene;
    this.model.traverse((child) => {
      if (child instanceof THREE.Mesh) child.castShadow = true;
    });
    this.scene.add(this.model);
    this.hand = this.model.getObjectByName(HAND_BONE) ?? null;
    this.leftHand = this.model.getObjectByName(LEFT_HAND_BONE) ?? null;
    this.head = this.model.getObjectByName(HEAD_BONE) ?? null;
    this.hips = this.model.getObjectByName(HIPS_BONE) ?? null;
    this.chest = this.model.getObjectByName(CHEST_BONE) ?? null;
    if (!this.hand || !this.leftHand || !this.head || !this.hips || !this.chest)
      console.warn("Nanny bones not found");

    this.mixer = new THREE.AnimationMixer(this.model);
    const clip = gltf.animations.find((c) => c.name === "attack");
    if (!clip) throw new Error("attack clip missing from nanny.glb");
    this.action = this.mixer.clipAction(clip);
    this.action.setLoop(THREE.LoopOnce, 1);
    this.action.clampWhenFinished = true;
    this.action.play();
    this.action.paused = true;
    this.mixer.update(0);
    this.placeDollAtStart();
  }

  private startPose(): { position: THREE.Vector3; yaw: number } {
    const p = this.params;
    const angle = THREE.MathUtils.degToRad(p.startAngle);
    // She faces -Z, like in the game: 180° is straight in front of her
    const position = new THREE.Vector3(
      Math.sin(angle) * p.startDistance,
      DOLL_EYE_HEIGHT,
      Math.cos(angle) * p.startDistance
    );
    const towardsHer = Math.atan2(position.x, position.z);
    return {
      position,
      yaw: towardsHer + THREE.MathUtils.degToRad(p.lookAway),
    };
  }

  private placeDollAtStart(): void {
    const { position, yaw } = this.startPose();
    this.dollCamera.position.copy(position);
    this.dollCamera.rotation.set(0, yaw, 0, "YXZ");
  }

  private heldPose(): void {
    if (!this.hand || !this.leftHand || !this.head || !this.model) return;
    const p = this.params;
    this.hand.getWorldPosition(this.handPosition);
    this.leftHand.getWorldPosition(this.leftHandPosition);
    this.model.getWorldQuaternion(this.modelQuaternion);
    this.offset
      .set(p.holdX, p.holdY, -p.holdZ)
      .applyQuaternion(this.modelQuaternion);
    this.toPosition
      .addVectors(this.handPosition, this.leftHandPosition)
      .multiplyScalar(0.5)
      .add(this.offset);
    this.head.getWorldPosition(this.headPosition);
    this.keepOutOfBody();
    this.lookTarget
      .set(p.lookHeadX, p.lookHeadY, p.lookHeadZ)
      .add(this.headPosition);
    // Looking steeply up at her, world up is unstable: tilt it away from her
    this.view.subVectors(this.lookTarget, this.toPosition).normalize();
    const steep = THREE.MathUtils.smoothstep(this.view.y, 0.5, 0.95);
    this.up
      .set(0, 1, 0)
      .addScaledVector(
        this.back.set(0, 0, -1).applyQuaternion(this.modelQuaternion),
        steep * 4
      )
      .normalize();
    this.matrix.lookAt(this.toPosition, this.lookTarget, this.up);
    this.toQuaternion.setFromRotationMatrix(this.matrix);
  }

  private keepOutOfBody(): void {
    if (!this.hips || !this.chest || !this.head) return;
    const p = this.params;
    this.hips.getWorldPosition(this.bodyPoint);
    this.push.subVectors(this.toPosition, this.bodyPoint);
    this.push.y = 0;
    const dress = this.push.length();
    if (dress < p.dressRadius) {
      if (dress < 1e-4) this.push.set(0, 0, -1);
      this.push.setLength(p.dressRadius);
      this.toPosition.x = this.bodyPoint.x + this.push.x;
      this.toPosition.z = this.bodyPoint.z + this.push.z;
    }
    this.pushOutOfSphere(this.chest, p.chestRadius);
    this.pushOutOfSphere(this.head, p.headRadius);
  }

  private pushOutOfSphere(bone: THREE.Object3D, radius: number): void {
    bone.getWorldPosition(this.bodyPoint);
    this.push.subVectors(this.toPosition, this.bodyPoint);
    const distance = this.push.length();
    if (distance >= radius) return;
    if (distance < 1e-4) this.push.set(0, 0, -1);
    this.toPosition
      .copy(this.bodyPoint)
      .addScaledVector(this.push.normalize(), radius);
  }

  public play(): void {
    if (!this.action || !this.mixer) return;
    this.timeline?.kill();
    this.action.paused = false;
    this.action.reset().play();
    this.mixer.update(0);
    this.placeDollAtStart();
    this.fromPosition.copy(this.dollCamera.position);
    this.fromQuaternion.copy(this.dollCamera.quaternion);
    this.follow.weight = 0;
    this.params.playing = true;

    const p = this.params;
    this.timeline = gsap
      .timeline()
      .to(
        this.follow,
        { weight: 1, duration: p.pullDuration, ease: "power3.in" },
        p.grabTime
      );
  }

  public reset(): void {
    this.timeline?.kill();
    if (this.action && this.mixer) {
      this.action.paused = true;
      this.action.time = 0;
      this.mixer.update(0);
    }
    this.follow.weight = 0;
    this.params.playing = false;
    this.placeDollAtStart();
  }

  private setDebug(): void {
    const p = this.params;
    const duration = this.action?.getClip().duration ?? 1;
    this.pane.addBinding(p, "view", {
      options: { "doll camera": "doll", "free camera": "free" },
    });
    this.pane.addButton({ title: "Play death" }).on("click", () => this.play());
    this.pane.addButton({ title: "Reset" }).on("click", () => this.reset());
    this.pane.addBinding(p, "time", { readonly: true, label: "attack time" });
    this.pane
      .addBinding(p, "scrub", { min: 0, max: duration, label: "scrub attack" })
      .on("change", ({ value }) => {
        if (!this.action || !this.mixer) return;
        this.timeline?.kill();
        this.action.paused = true;
        this.action.time = value;
        this.mixer.update(0);
        this.placeDollAtStart();
        this.fromPosition.copy(this.dollCamera.position);
        this.fromQuaternion.copy(this.dollCamera.quaternion);
        this.follow.weight = value >= p.grabTime ? 1 : 0;
      });
    this.pane
      .addBinding(p, "timeScale", { min: 0.1, max: 2 })
      .on("change", () => {
        if (this.action) this.action.timeScale = p.timeScale;
      });

    const start = this.pane.addFolder({ title: "Doll start (when caught)" });
    const refresh = () => this.placeDollAtStart();
    start
      .addBinding(p, "startDistance", { min: 0.5, max: 4 })
      .on("change", refresh);
    start
      .addBinding(p, "startAngle", {
        min: 0,
        max: 360,
        label: "angle (180 = in front)",
      })
      .on("change", refresh);
    start
      .addBinding(p, "lookAway", {
        min: -180,
        max: 180,
        label: "gaze off her (°)",
      })
      .on("change", refresh);

    const hold = this.pane.addFolder({
      title: "Held between her hands (her frame: x right, y up, z forward)",
    });
    hold.addBinding(p, "holdX", { min: -1, max: 1 });
    hold.addBinding(p, "holdY", { min: -1, max: 1 });
    hold.addBinding(p, "holdZ", { min: -1, max: 1 });
    hold.addBinding(p, "lookHeadX", {
      min: -1,
      max: 1,
      label: "look at head x",
    });
    hold.addBinding(p, "lookHeadY", {
      min: -1,
      max: 1,
      label: "look at head y",
    });
    hold.addBinding(p, "lookHeadZ", {
      min: -1,
      max: 1,
      label: "look at head z",
    });

    const timing = this.pane.addFolder({ title: "Timing" });
    timing.addBinding(p, "pullDuration", {
      min: 0.05,
      max: 1.5,
      label: "pull to hand (s)",
    });
    const body = this.pane.addFolder({ title: "Keep out of her body (m)" });
    body.addBinding(p, "dressRadius", { min: 0, max: 1 });
    body.addBinding(p, "chestRadius", { min: 0, max: 0.8 });
    body.addBinding(p, "headRadius", { min: 0, max: 0.6 });

    timing.addBinding(p, "grabTime", {
      min: 0,
      max: duration,
      label: "grab at attack time (s)",
    });
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    for (const camera of [this.dollCamera, this.freeCamera]) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  }

  private update(): void {
    this.clock.update();
    const delta = this.clock.getDelta();
    if (this.action && this.mixer) {
      this.mixer.update(delta);
      this.params.time = this.action.time;
    }

    if (this.follow.weight > 0) {
      this.heldPose();
      this.dollCamera.position.lerpVectors(
        this.fromPosition,
        this.toPosition,
        this.follow.weight
      );
      this.dollCamera.quaternion
        .copy(this.fromQuaternion)
        .slerp(this.toQuaternion, this.follow.weight);
    }

    const free = this.params.view === "free";
    this.dollMarker.visible = free;
    this.dollMarker.position.copy(this.dollCamera.position);
    this.dollMarker.quaternion.copy(this.dollCamera.quaternion);
    this.dollMarker.rotateY(Math.PI);
    this.controls.enabled = free;
    this.controls.update();
    this.renderer.render(this.scene, free ? this.freeCamera : this.dollCamera);
  }
}

new DeathPlayground(
  document.getElementById("death-canvas") as HTMLCanvasElement
);
