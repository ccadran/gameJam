import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Pane, type FolderApi } from "tweakpane";
import DeathCameraTrack, {
  type CameraKey,
} from "../Game/Sequences/DeathCameraTrack";
import DeathPlayControls from "./DeathPlayControls";
import DeathGameOver from "./DeathGameOver";
import DeathShake from "../Game/Sequences/DeathShake";
import DeathTimeline, { type Clearance } from "./DeathTimeline";

const MODEL = "/models/nanny.glb";
const APPROACH = 0.3;
const WALK_SPEED = 0.8;
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const PLAY_KEYS = ["Space", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
const HAND_BONE = "hand_R";
const LEFT_HAND_BONE = "hand_L";
const HEAD_BONE = "mixamorigHead";
const HIPS_BONE = "mixamorigHips";
const CHEST_BONE = "mixamorigSpine2";
const DOLL_EYE_HEIGHT = 1.1;
const FRAME_RATE = 30;
const PATH_RATE = 60;
const MAX_PITCH = THREE.MathUtils.degToRad(85);
const wrapAngle = (angle: number): number =>
  Math.atan2(Math.sin(angle), Math.cos(angle));
const EDIT_BURST = 500;
const MAX_UNDO = 100;
const UNDOABLE = [
  "startDistance",
  "startAngle",
  "lookAway",
  "grabTime",
  "pullDuration",
  "dressRadius",
  "chestRadius",
  "headRadius",
] as const;

const AXES = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 0, -1),
];

interface BodySample {
  hands: Float32Array;
  rightHand: Float32Array;
  leftHand: Float32Array;
  head: Float32Array;
  chest: Float32Array;
  hips: Float32Array;
}

// Standalone page (death.html): the doll's camera is grabbed by the nanny's
// `attack` clip. A timeline of keyframes moves the camera and its aim around
// her hands, an analysis flags where the camera is in or against her body.
class DeathPlayground {
  private renderer: THREE.WebGLRenderer;
  private gameOver = new DeathGameOver();
  // Keeps running after the clip has ended, so the game over look can last longer than the clip
  private overClock = 0;
  private clipRunning = false;
  private afterClip = false;
  private scene = new THREE.Scene();
  private dollCamera = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
  private cameraHelper = new THREE.CameraHelper(this.dollCamera);
  private freeCamera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  private controls: OrbitControls;
  private clock = new THREE.Timer();
  private pane = new Pane({ title: "Death playground" });
  private dollMarker: THREE.Mesh;

  private model: THREE.Object3D | null = null;
  private readonly stage = new THREE.Group();
  private walkAction: THREE.AnimationAction | null = null;
  private readonly driver = new DeathPlayControls();
  private shake: DeathShake | null = null;
  private readonly shakeAxis = new THREE.Vector3();
  private playing = false;
  private phase: "chase" | "death" = "chase";
  private readonly caughtPosition = new THREE.Vector3();
  private readonly caughtQuaternion = new THREE.Quaternion();
  private readonly stageQuaternion = new THREE.Quaternion();
  private mixer: THREE.AnimationMixer | null = null;
  private action: THREE.AnimationAction | null = null;
  private duration = 1;
  private body: BodySample | null = null;
  private frameCount = 0;
  // The camera's pose every 1/PATH_RATE s, once the keys' follow is applied
  private pathCount = 0;
  private pathPositions = new Float32Array(0);
  private pathQuaternions = new Float32Array(0);
  private meshes: THREE.SkinnedMesh[] = [];

  private track = new DeathCameraTrack();
  private timeline: DeathTimeline;
  private keyFolder: FolderApi | null = null;
  private jsonBox: HTMLTextAreaElement;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private committed = "";
  private lastEdit = 0;

  private readonly hands = new THREE.Vector3();
  private readonly head = new THREE.Vector3();
  private readonly chest = new THREE.Vector3();
  private readonly hips = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly push = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly back = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private readonly euler = new THREE.Euler();
  private readonly front = new THREE.Vector3();
  private readonly modelQuaternion = new THREE.Quaternion();
  private readonly startPosition = new THREE.Vector3();
  private readonly startQuaternion = new THREE.Quaternion();
  private readonly heldPosition = new THREE.Vector3();
  private readonly heldQuaternion = new THREE.Quaternion();
  private readonly pathPosition = new THREE.Vector3();
  private readonly pathQuaternion = new THREE.Quaternion();
  private readonly poseScratch = new THREE.Vector3();
  private readonly poseQuaternion = new THREE.Quaternion();
  private readonly raycaster = new THREE.Raycaster();

  private readonly scrub = { time: 0 };
  private syncingScrub = false;
  private scrubBinding: { refresh: () => void } | null = null;

  public readonly params = {
    view: "doll" as "doll" | "free",
    time: 0,
    startDistance: 0.6,
    startAngle: 180,
    lookAway: 0,
    // Attack time at which she takes the doll, and how long the camera takes to join her hands
    grabTime: 0.2,
    pullDuration: 0.6,
    timeScale: 1,
    loop: false,
    // The attack clip is frozen here (seconds) and she shakes the doll in place
    endTime: 0.63,
    // The camera is kept out of her body: dress (horizontal), chest and head (spheres)
    dressRadius: 0.55,
    chestRadius: 0.3,
    headRadius: 0.35,
    noRoll: true,
    nearDistance: 0.15,
    handsSeen: "",
    playStatus: "",
    status: "",
  };

  // The selected keyframe, as edited in the panel
  private editing = {
    time: 0,
    px: 0,
    py: 0,
    pz: 0,
    lx: 0,
    ly: 0,
    lz: 0,
    follow: 1,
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
    this.track.load();
    this.jsonBox = document.getElementById("death-json") as HTMLTextAreaElement;
    this.timeline = new DeathTimeline(
      document.getElementById("death-timeline") as HTMLElement,
      this.track,
      {
        getTime: () => this.params.time,
        setTime: (time) => this.setTime(time),
        onSelect: (key) => this.showKey(key),
        onChange: () => this.keysChanged(),
      }
    );
    this.setScene();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("keydown", (e) => this.onKey(e));
    this.load().then(() => {
      this.setDebug();
      this.gameOver.warmUp(this.renderer, this.scene, this.dollCamera);
    });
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
      this.dollCamera,
      this.cameraHelper
    );
  }

  private async load(): Promise<void> {
    const draco = new DRACOLoader().setDecoderPath(
      `${import.meta.env.BASE_URL}draco/`
    );
    const gltf = await new GLTFLoader().setDRACOLoader(draco).loadAsync(MODEL);
    const model = gltf.scene;
    this.model = model;
    model.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.castShadow = true;
      if (child instanceof THREE.SkinnedMesh) this.meshes.push(child);
    });
    this.stage.add(model);
    this.scene.add(this.stage);

    this.mixer = new THREE.AnimationMixer(model);
    const walk = gltf.animations.find((c) => c.name === "walk");
    if (walk) this.walkAction = this.mixer.clipAction(walk);
    const upperArms = [HAND_BONE, LEFT_HAND_BONE].map(
      (name) => this.bone(name).parent?.parent ?? this.bone(name)
    );
    this.shake = new DeathShake(upperArms, this.bone(CHEST_BONE));
    const clip = gltf.animations.find((c) => c.name === "attack");
    if (!clip) throw new Error("attack clip missing from nanny.glb");
    this.duration = clip.duration;
    this.action = this.mixer.clipAction(clip);
    this.action.setLoop(THREE.LoopOnce, 1);
    this.action.clampWhenFinished = true;
    this.action.play();
    this.action.paused = true;
    this.sampleBody();
    this.timeline.duration = this.duration;
    this.committed = this.snapshot();
    this.keysChanged();
    this.setTime(0);
  }

  private bone(name: string): THREE.Object3D {
    const bone = this.model?.getObjectByName(name);
    if (!bone) throw new Error(`Bone ${name} not found in nanny.glb`);
    return bone;
  }

  // Bone positions at every frame of the clip, so the camera pose and the
  // timeline analysis are pure functions of the attack time
  private sampleBody(): void {
    if (!this.mixer || !this.action || !this.model) return;
    const [rightHand, leftHand, head, hips, chest] = [
      HAND_BONE,
      LEFT_HAND_BONE,
      HEAD_BONE,
      HIPS_BONE,
      CHEST_BONE,
    ].map((name) => this.bone(name));
    const count = Math.ceil(this.duration * FRAME_RATE) + 1;
    this.frameCount = count;
    const body: BodySample = {
      hands: new Float32Array(count * 3),
      rightHand: new Float32Array(count * 3),
      leftHand: new Float32Array(count * 3),
      head: new Float32Array(count * 3),
      chest: new Float32Array(count * 3),
      hips: new Float32Array(count * 3),
    };
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      this.poseAt(i / FRAME_RATE);
      rightHand.getWorldPosition(a);
      leftHand.getWorldPosition(b);
      a.toArray(body.rightHand, i * 3);
      b.toArray(body.leftHand, i * 3);
      a.add(b)
        .multiplyScalar(0.5)
        .toArray(body.hands, i * 3);
      head.getWorldPosition(a).toArray(body.head, i * 3);
      chest.getWorldPosition(a).toArray(body.chest, i * 3);
      hips.getWorldPosition(a).toArray(body.hips, i * 3);
    }
    this.body = body;
    this.timeline.curves = [
      this.curve("hands height", "#8ab4ff", body.hands, 0.4, 1.9),
      this.curve("head height", "#e0a030", body.head, 0.4, 1.9),
    ];
  }

  private curve(
    label: string,
    color: string,
    data: Float32Array,
    min: number,
    max: number
  ) {
    const values = new Float32Array(this.frameCount);
    for (let i = 0; i < this.frameCount; i++) values[i] = data[i * 3 + 1];
    return { label, color, values, min, max };
  }

  private sample(source: Float32Array, time: number, out: THREE.Vector3): void {
    const f = Math.min(
      Math.max(time * FRAME_RATE, 0),
      this.frameCount - 1 - 1e-6
    );
    const i = Math.floor(f);
    const u = f - i;
    out.set(
      THREE.MathUtils.lerp(source[i * 3], source[i * 3 + 3], u),
      THREE.MathUtils.lerp(source[i * 3 + 1], source[i * 3 + 4], u),
      THREE.MathUtils.lerp(source[i * 3 + 2], source[i * 3 + 5], u)
    );
  }

  private updateStartPose(): void {
    const p = this.params;
    const angle = THREE.MathUtils.degToRad(p.startAngle);
    // She faces -Z, like in the game: 180° is straight in front of her
    this.startPosition.set(
      Math.sin(angle) * p.startDistance,
      DOLL_EYE_HEIGHT,
      Math.cos(angle) * p.startDistance
    );
    const yaw =
      Math.atan2(this.startPosition.x, this.startPosition.z) +
      THREE.MathUtils.degToRad(p.lookAway);
    this.startQuaternion.setFromEuler(new THREE.Euler(0, yaw, 0, "YXZ"));
  }

  // Pose of the held camera at an attack time: her hands, the keyframe
  // offsets, then pushed out of her body
  private heldPose(
    time: number,
    position: THREE.Vector3,
    quaternion: THREE.Quaternion
  ): void {
    if (!this.body || !this.model) return;
    const p = this.params;
    this.sample(this.body.hands, time, this.hands);
    this.sample(this.body.head, time, this.head);
    this.sample(this.body.chest, time, this.chest);
    this.sample(this.body.hips, time, this.hips);

    this.track.evaluate(
      Math.min(time, this.params.endTime),
      this.offset,
      this.look
    );
    this.offset.z = -this.offset.z;
    position
      .copy(this.hands)
      .add(this.offset.applyQuaternion(this.modelQuaternion));
    this.look.applyQuaternion(this.modelQuaternion).add(this.head);

    this.keepOutOfBody(position, p);
    this.orient(position, this.look, quaternion);
  }

  private keepOutOfBody(
    position: THREE.Vector3,
    p: DeathPlayground["params"]
  ): void {
    // The dress is a cylinder that fades out towards the chest, and the camera
    // leaves it the way she faces: radially, a camera above her hips would be
    // thrown to her back as it crosses the axis.
    const dressRadius =
      p.dressRadius *
      (1 -
        THREE.MathUtils.smoothstep(
          position.y,
          this.chest.y - 0.4,
          this.chest.y
        ));
    this.push.subVectors(position, this.hips);
    this.push.y = 0;
    const outside = this.push.lengthSq() - dressRadius * dressRadius;
    if (outside < 0) {
      this.front.set(0, 0, -1).applyQuaternion(this.modelQuaternion);
      this.front.y = 0;
      this.front.normalize();
      const along = this.push.dot(this.front);
      position.addScaledVector(
        this.front,
        -along + Math.sqrt(along * along - outside)
      );
    }
    this.pushOutOfSphere(position, this.chest, p.chestRadius, false);
    this.pushOutOfSphere(position, this.head, p.headRadius, true);
  }

  // Out of the sphere along a fixed way, never radially: with the hands
  // overhead the camera passes through the head's centre, where a radial push
  // would throw it to the back of her head in a single frame. Above the
  // sphere's centre it leaves upwards (over her head, next to her hands),
  // below it, the way she faces.
  private pushOutOfSphere(
    position: THREE.Vector3,
    center: THREE.Vector3,
    radius: number,
    overHead: boolean
  ): void {
    this.push.subVectors(position, center);
    const outside = this.push.lengthSq() - radius * radius;
    if (outside >= 0) return;
    this.front.set(0, 0, -1).applyQuaternion(this.modelQuaternion);
    if (overHead) {
      const up = THREE.MathUtils.smoothstep(this.push.y, -0.1, 0.15);
      this.front.lerp(this.up.set(0, 1, 0), up).normalize();
    }
    const along = this.push.dot(this.front);
    position.addScaledVector(
      this.front,
      -along + Math.sqrt(along * along - outside)
    );
  }

  private orient(
    position: THREE.Vector3,
    target: THREE.Vector3,
    quaternion: THREE.Quaternion
  ): void {
    this.view.subVectors(target, position).normalize();
    if (this.params.noRoll) return this.orientNoRoll(quaternion);
    // Looking steeply up at her, world up is unstable: tilt it away from her
    const steep = THREE.MathUtils.smoothstep(this.view.y, 0.5, 0.95);
    this.up
      .set(0, 1, 0)
      .addScaledVector(
        this.back.set(0, 0, -1).applyQuaternion(this.modelQuaternion),
        steep * 4
      )
      .normalize();
    this.matrix.lookAt(position, target, this.up);
    quaternion.setFromRotationMatrix(this.matrix);
  }

  // Yaw and pitch only, never roll. Looking nearly straight up, the yaw of the
  // gaze is unstable (a lookAt flips there), so it eases towards "facing her".
  private orientNoRoll(quaternion: THREE.Quaternion): void {
    const horizontal = Math.hypot(this.view.x, this.view.z);
    const pitch = Math.min(Math.atan2(this.view.y, horizontal), MAX_PITCH);
    const gazeYaw = Math.atan2(-this.view.x, -this.view.z);
    this.euler.setFromQuaternion(this.modelQuaternion, "YXZ");
    const towardsHer = Math.PI + this.euler.y;
    const weight = THREE.MathUtils.smoothstep(horizontal, 0.45, 0.95);
    const yaw = towardsHer + wrapAngle(gazeYaw - towardsHer) * weight;
    this.euler.set(pitch, yaw, 0, "YXZ");
    quaternion.setFromEuler(this.euler);
  }

  // The doll's camera at an attack time: its own pose until the grab, then
  // eased into the held pose
  private idealPose(
    time: number,
    position: THREE.Vector3,
    quaternion: THREE.Quaternion
  ): void {
    const p = this.params;
    position.copy(this.startPosition);
    quaternion.copy(this.startQuaternion);
    const x = (time - p.grabTime) / Math.max(p.pullDuration, 1e-3);
    if (x <= 0 || !this.body) return;

    const weight = THREE.MathUtils.smootherstep(x, 0, 1);
    this.heldPose(time, this.heldPosition, this.heldQuaternion);
    position.lerp(this.heldPosition, weight);
    quaternion.slerp(this.heldQuaternion, weight);
    this.sample(this.body.hips, time, this.hips);
    this.sample(this.body.chest, time, this.chest);
    this.sample(this.body.head, time, this.head);
    this.keepOutOfBody(position, p);
  }

  // Frame by frame, the camera moves towards the pose her hands give it by the
  // key's follow: 1 reaches it at once, 0 stays where it was
  private rebuildPath(): void {
    if (!this.body) return;
    const count = Math.ceil(this.duration * PATH_RATE) + 1;
    if (count !== this.pathCount) {
      this.pathCount = count;
      this.pathPositions = new Float32Array(count * 3);
      this.pathQuaternions = new Float32Array(count * 4);
    }
    const position = this.pathPosition;
    const quaternion = this.pathQuaternion;
    for (let i = 0; i < count; i++) {
      const time = i / PATH_RATE;
      this.idealPose(time, this.poseScratch, this.poseQuaternion);
      if (i === 0) {
        position.copy(this.poseScratch);
        quaternion.copy(this.poseQuaternion);
      } else {
        const follow = this.track.followAt(time);
        position.lerp(this.poseScratch, follow);
        quaternion.slerp(this.poseQuaternion, follow);
        if (time > this.params.grabTime) {
          this.sample(this.body.hips, time, this.hips);
          this.sample(this.body.chest, time, this.chest);
          this.sample(this.body.head, time, this.head);
          this.keepOutOfBody(position, this.params);
        }
      }
      position.toArray(this.pathPositions, i * 3);
      quaternion.toArray(this.pathQuaternions, i * 4);
    }
  }

  private cameraPose(
    time: number,
    position: THREE.Vector3,
    quaternion: THREE.Quaternion
  ): void {
    if (this.pathCount === 0) return this.idealPose(time, position, quaternion);
    const f = Math.min(
      Math.max(time * PATH_RATE, 0),
      this.pathCount - 1 - 1e-6
    );
    const i = Math.floor(f);
    const u = f - i;
    position.fromArray(this.pathPositions, i * 3);
    this.pathPosition.fromArray(this.pathPositions, i * 3 + 3);
    position.lerp(this.pathPosition, u);
    quaternion.fromArray(this.pathQuaternions, i * 4);
    this.pathQuaternion.fromArray(this.pathQuaternions, i * 4 + 4);
    quaternion.slerp(this.pathQuaternion, u);
  }

  private setTime(time: number): void {
    if (!this.action || !this.mixer) return;
    this.action.paused = true;
    this.action.time = Math.min(Math.max(time, 0), this.duration);
    this.mixer.update(0);
    this.shakeAfterFreeze();
    this.params.time = this.action.time;
  }

  public play(): void {
    if (!this.action) return;
    if (this.playing) this.stopPlay();
    this.action.reset().play();
    this.action.paused = false;
    this.action.timeScale = this.params.timeScale;
  }

  public togglePause(): void {
    if (!this.action) return;
    if (this.action.time >= this.duration && this.action.paused) this.play();
    else this.action.paused = !this.action.paused;
  }

  private startPlay(): void {
    if (!this.action || !this.walkAction) return;
    this.playing = true;
    this.phase = "chase";
    this.driver.reset();
    this.params.view = "doll";
    this.pane.refresh();
    this.action.stop();
    this.walkAction.reset().play();
    this.params.playStatus = "chase: ZQSD move, arrows look, R restart";
  }

  private stopPlay(): void {
    if (!this.playing || !this.action) return;
    this.playing = false;
    this.walkAction?.stop();
    this.stage.position.set(0, 0, 0);
    this.stage.rotation.y = 0;
    this.action.reset().play();
    this.params.playStatus = "";
    this.setTime(0);
  }

  private updatePlay(delta: number): void {
    const driver = this.driver;
    if (this.phase === "chase") {
      driver.moveDoll(delta);
      if (driver.settings.chase) driver.moveNanny(delta);
      else driver.nannyMoving = false;
      if (this.walkAction) {
        this.walkAction.paused = !driver.nannyMoving;
        this.walkAction.timeScale = driver.settings.nannySpeed / WALK_SPEED;
      }
      this.placeStage();
      this.params.time = 0;
      driver.dollPose(this.dollCamera.position, this.dollCamera.quaternion);
      if (driver.distance() <= this.params.startDistance) this.catchDoll();
      return;
    }

    this.cameraPose(this.params.time, this.poseScratch, this.poseQuaternion);
    this.poseScratch
      .applyAxisAngle(Y_AXIS, this.stage.rotation.y)
      .add(this.stage.position);
    this.poseQuaternion.premultiply(this.stageQuaternion);
    const weight = THREE.MathUtils.smootherstep(
      this.params.time / APPROACH,
      0,
      1
    );
    this.dollCamera.position.lerpVectors(
      this.caughtPosition,
      this.poseScratch,
      weight
    );
    this.dollCamera.quaternion.slerpQuaternions(
      this.caughtQuaternion,
      this.poseQuaternion,
      weight
    );
  }

  private placeStage(): void {
    this.stage.position.set(this.driver.nanny.x, 0, this.driver.nanny.z);
    this.stage.rotation.y = this.driver.nannyYaw;
    this.stageQuaternion.setFromAxisAngle(Y_AXIS, this.driver.nannyYaw);
  }

  // She turns to the doll and is moved so that the doll stands exactly where
  // the death animation expects it (the "Doll start" pose, in her frame)
  private catchDoll(): void {
    if (!this.action) return;
    const driver = this.driver;
    const yaw = driver.yawTowardsDoll();
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const { x, z } = this.startPosition;
    driver.nannyYaw = yaw;
    driver.nanny.x = driver.doll.x - (cos * x + sin * z);
    driver.nanny.z = driver.doll.z - (-sin * x + cos * z);
    this.placeStage();
    this.caughtPosition.copy(this.dollCamera.position);
    this.caughtQuaternion.copy(this.dollCamera.quaternion);
    this.walkAction?.stop();
    this.action.reset().play();
    this.action.paused = false;
    this.action.timeScale = this.params.timeScale;
    this.phase = "death";
    this.params.playStatus = "caught: R restart";
  }

  // The pose at a clip time, as the camera will see it: the clip frozen at
  // `endTime`, then the shake on top. The stage is put back at the origin so
  // that the bones are sampled in her own frame.
  private poseAt(time: number): void {
    if (!this.action || !this.mixer || !this.model) return;
    const position = this.stage.position.clone();
    const yaw = this.stage.rotation.y;
    this.stage.position.set(0, 0, 0);
    this.stage.rotation.y = 0;
    this.action.time = Math.min(Math.max(time, 0), this.duration);
    this.mixer.update(0);
    this.shakeAfterFreeze();
    this.model.updateMatrixWorld(true);
    this.stage.position.copy(position);
    this.stage.rotation.y = yaw;
  }

  // Past `endTime` the bones are those of the frozen frame plus the shake;
  // the action's own clock keeps running underneath
  private shakeAfterFreeze(): void {
    const action = this.action;
    if (!action || !this.mixer || !this.shake) return;
    if (this.playing && this.phase === "chase") return;
    const time = action.time;
    if (time <= this.params.endTime) return;
    action.time = this.params.endTime;
    this.mixer.update(0);
    this.shakeAxis.set(1, 0, 0).applyAxisAngle(Y_AXIS, this.stage.rotation.y);
    this.shake.apply(time - this.params.endTime, this.shakeAxis);
    action.time = time;
  }

  private step(frames: number): void {
    this.setTime(this.params.time + frames / FRAME_RATE);
  }

  private setLoop(): void {
    if (!this.action) return;
    this.action.setLoop(
      this.params.loop ? THREE.LoopRepeat : THREE.LoopOnce,
      Infinity
    );
  }

  private keysChanged(): void {
    this.recordEdit();
    this.track.save();
    this.refreshCamera();
  }

  // Keys and the settings that shape the camera, as one undoable state
  private snapshot(): string {
    const p = this.params;
    return JSON.stringify({
      keys: this.track.keys,
      settings: Object.fromEntries(UNDOABLE.map((name) => [name, p[name]])),
    });
  }

  // Edits made within EDIT_BURST ms of each other (a slider drag) are one undo step
  private recordEdit(): void {
    const now = performance.now();
    const current = this.snapshot();
    if (current !== this.committed) {
      if (now - this.lastEdit > EDIT_BURST) {
        this.undoStack.push(this.committed);
        if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
        this.redoStack = [];
      }
      this.committed = current;
    }
    this.lastEdit = now;
  }

  private restore(state: string): void {
    const data = JSON.parse(state) as {
      keys: CameraKey[];
      settings: Partial<DeathPlayground["params"]>;
    };
    const selectedIndex = this.timeline.selected
      ? this.track.keys.indexOf(this.timeline.selected)
      : -1;
    this.track.keys = data.keys;
    Object.assign(this.params, data.settings);
    this.committed = state;
    this.lastEdit = 0;
    this.timeline.grabTime = this.params.grabTime;
    this.timeline.pullDuration = this.params.pullDuration;
    this.updateStartPose();
    this.track.save();
    this.timeline.select(this.track.keys[selectedIndex] ?? null);
    this.refreshCamera();
  }

  public undo(): void {
    const previous = this.undoStack.pop();
    if (previous === undefined) return;
    this.redoStack.push(this.committed);
    this.restore(previous);
  }

  public redo(): void {
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push(this.committed);
    this.restore(next);
  }

  private onKey(event: KeyboardEvent): void {
    const tag = (event.target as HTMLElement).tagName;
    if (this.playing && !(event.ctrlKey || event.metaKey)) {
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      if (event.code === "KeyR") this.startPlay();
      if (PLAY_KEYS.includes(event.code)) event.preventDefault();
      return;
    }
    if (!(event.ctrlKey || event.metaKey)) {
      if (["INPUT", "TEXTAREA", "BUTTON", "SELECT"].includes(tag)) return;
      if (event.code === "Space") this.togglePause();
      else if (event.code === "ArrowLeft") this.step(-1);
      else if (event.code === "ArrowRight") this.step(1);
      else return;
      event.preventDefault();
      return;
    }
    if (tag === "TEXTAREA") return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) this.undo();
    else if ((key === "z" && event.shiftKey) || key === "y") this.redo();
    else return;
    event.preventDefault();
  }

  private refreshCamera(): void {
    if (!this.body) return;
    this.rebuildPath();
    const values = new Float32Array(this.frameCount);
    const handsInView = new Uint8Array(this.frameCount);
    let seen = 0;
    for (let i = 0; i < this.frameCount; i++) {
      this.cameraPose(i / FRAME_RATE, this.poseScratch, this.poseQuaternion);
      values[i] = this.poseScratch.y;
      if (this.handsVisible(i / FRAME_RATE)) {
        handsInView[i] = 1;
        seen++;
      }
    }
    this.timeline.handsInView = handsInView;
    this.params.handsSeen = `${seen} / ${this.frameCount}`;
    // Drawn in the lower lane of the height scale: 0.4 frozen, 0.9 glued to her hands
    const follow = new Float32Array(this.frameCount);
    for (let i = 0; i < this.frameCount; i++)
      follow[i] = 0.4 + this.track.followAt(i / FRAME_RATE) * 0.5;
    const others = this.timeline.curves.filter(
      (c) => c.label !== "camera height" && c.label !== "follow (bottom lane)"
    );
    this.timeline.curves = [
      ...others,
      {
        label: "follow (bottom lane)",
        color: "#6bd08a",
        values: follow,
        min: 0.4,
        max: 1.9,
      },
      {
        label: "camera height",
        color: "#ff7ab8",
        values,
        min: 0.4,
        max: 1.9,
      },
    ];
    this.timeline.clearance = null;
    this.params.status = "keys changed: analyze again";
    this.pane.refresh();
  }

  // Whether either hand falls inside the camera's view at an attack time
  private handsVisible(time: number): boolean {
    if (!this.body) return false;
    const cam = this.dollCamera;
    this.poseQuaternion.invert();
    const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * 1.15;
    const tanH = tanV * cam.aspect;
    let visible = false;
    for (const source of [this.body.rightHand, this.body.leftHand]) {
      this.sample(source, time, this.look);
      this.look.sub(this.poseScratch).applyQuaternion(this.poseQuaternion);
      const depth = -this.look.z;
      if (
        depth > 0.02 &&
        Math.abs(this.look.x) < depth * tanH &&
        Math.abs(this.look.y) < depth * tanV
      )
        visible = true;
    }
    this.poseQuaternion.invert();
    return visible;
  }

  // Casts rays from the camera at every other frame against the posed mesh.
  // Inside: the view ray, or at least 3 of the 6 axis rays, hit a back face.
  // Too close: a surface within `nearDistance` in the view direction.
  private analyze(): void {
    if (!this.mixer || !this.action || !this.model) return;
    const near = this.params.nearDistance;
    const saved = this.action.time;
    const sides = this.meshes.map((m) => (m.material as THREE.Material).side);
    const boxes = this.meshes.map((m) => m.geometry.boundingBox);
    const spheres = this.meshes.map((m) => m.boundingSphere);
    for (const mesh of this.meshes) {
      (mesh.material as THREE.Material).side = THREE.DoubleSide;
      mesh.geometry.boundingBox = null;
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 10);
    }

    const flags = new Uint8Array(this.frameCount);
    let inside = 0;
    let close = 0;
    const view = new THREE.Vector3();
    for (let i = 0; i < this.frameCount; i += 2) {
      const time = i / FRAME_RATE;
      this.poseAt(time);
      this.cameraPose(time, this.poseScratch, this.poseQuaternion);
      view.set(0, 0, -1).applyQuaternion(this.poseQuaternion);

      let back = 0;
      for (const axis of AXES) {
        const hit = this.firstHit(this.poseScratch, axis);
        if (hit && hit.face && hit.face.normal.dot(axis) > 0) back++;
      }
      const hit = this.firstHit(this.poseScratch, view);
      const viewBack = !!hit && !!hit.face && hit.face.normal.dot(view) > 0;
      let flag: Clearance = 0;
      if (viewBack || back >= 3) flag = 2;
      else if (hit && hit.distance < near) flag = 1;
      flags[i] = flag;
      if (i + 1 < this.frameCount) flags[i + 1] = flag;
      if (flag === 2) inside += 2;
      else if (flag === 1) close += 2;
    }

    this.meshes.forEach((mesh, i) => {
      (mesh.material as THREE.Material).side = sides[i];
      mesh.geometry.boundingBox = boxes[i];
      mesh.boundingSphere = spheres[i];
    });
    this.timeline.clearance = flags;
    this.setTime(saved);
    this.params.status = `${inside} frames inside, ${close} too close (of ${this.frameCount})`;
    this.pane.refresh();
  }

  private firstHit(
    origin: THREE.Vector3,
    direction: THREE.Vector3
  ): THREE.Intersection | undefined {
    this.raycaster.set(origin, direction);
    this.raycaster.far = 3;
    return this.raycaster.intersectObjects(this.meshes, false)[0];
  }

  private showKey(key: CameraKey | null): void {
    this.keyFolder?.dispose();
    this.keyFolder = null;
    if (!key) return;
    const e = this.editing;
    e.time = key.time;
    [e.px, e.py, e.pz] = key.position;
    [e.lx, e.ly, e.lz] = key.look;
    e.follow = key.follow;

    const folder = this.pane.addFolder({ title: "Selected keyframe" });
    this.keyFolder = folder;
    const apply = () => {
      key.time = e.time;
      key.position = [e.px, e.py, e.pz];
      key.look = [e.lx, e.ly, e.lz];
      key.follow = e.follow;
      this.track.sort();
      this.keysChanged();
    };
    folder.addBinding(e, "time", { min: 0, max: this.duration, step: 0.01 });
    const position = { min: -100, max: 100, step: 0.01 };
    const aim = { min: -100, max: 100, step: 0.01 };
    folder.addBinding(e, "follow", {
      min: 0,
      max: 1,
      step: 0.01,
      label: "follow (1 glued to hands, 0 frozen)",
    });
    folder.addBinding(e, "px", { ...position, label: "camera x (right)" });
    folder.addBinding(e, "py", { ...position, label: "camera y (up)" });
    folder.addBinding(e, "pz", { ...position, label: "camera z (forward)" });
    folder.addBinding(e, "lx", { ...aim, label: "aim x (right)" });
    folder.addBinding(e, "ly", { ...aim, label: "aim y (up)" });
    folder.addBinding(e, "lz", { ...aim, label: "aim z (forward)" });
    folder.on("change", apply);
  }

  private setDebug(): void {
    const p = this.params;
    this.pane.addBinding(p, "view", {
      options: { "doll camera": "doll", "free camera": "free" },
    });
    this.pane.addButton({ title: "Play death" }).on("click", () => this.play());
    this.pane
      .addButton({ title: "Pause / resume (Space)" })
      .on("click", () => this.togglePause());
    this.pane
      .addButton({ title: "◀ frame (←)" })
      .on("click", () => this.step(-1));
    this.pane
      .addButton({ title: "frame ▶ (→)" })
      .on("click", () => this.step(1));
    this.pane
      .addButton({ title: "To start" })
      .on("click", () => this.setTime(0));
    const over = this.pane.addFolder({ title: "Game over look (doll view)" });
    const look = this.gameOver.settings;
    over.addBinding(look, "enabled", { label: "enabled" });
    over.addBinding(look, "start", {
      min: 0,
      max: this.duration,
      step: 0.01,
      label: "starts at (s)",
    });
    over.addBinding(look, "duration", {
      min: 0.5,
      max: 15,
      step: 0.1,
      label: "duration (s)",
    });
    over.addBinding(look, "warp", {
      min: 0,
      max: 0.6,
      step: 0.01,
      label: "distortion",
    });
    over.addBinding(look, "split", {
      min: 0,
      max: 0.05,
      step: 0.001,
      label: "colour split",
    });
    over.addBinding(look, "grain", {
      min: 0,
      max: 1,
      step: 0.01,
      label: "grain",
    });
    over.addBinding(look, "echo", {
      min: 0,
      max: 2,
      step: 0.05,
      label: "echoes",
    });
    over.addBinding(look, "chroma", {
      min: 0,
      max: 0.6,
      step: 0.01,
      label: "colour noise",
    });
    const shake = this.pane.addFolder({ title: "Shake (after the freeze)" });
    const reshake = () => {
      this.sampleBody();
      this.refreshCamera();
    };
    shake
      .addBinding(p, "endTime", {
        min: 0.05,
        max: this.duration,
        step: 0.01,
        label: "freeze and shake from (s)",
      })
      .on("change", reshake);
    if (this.shake) {
      const settings = this.shake.settings;
      const slider = (
        key: keyof typeof settings,
        label: string,
        max: number,
        step = 0.5
      ) =>
        shake
          .addBinding(settings, key, { min: 0, max, step, label })
          .on("change", reshake);
      slider("frequency", "shakes per second", 8, 0.05);
      slider("armPitch", "arms up/down (°)", 60);
      slider("armSide", "arms left/right (°)", 60);
      slider("armRoll", "arms twist (°)", 40);
      slider("spinePitch", "chest up/down (°)", 30);
      slider("spineTwist", "chest left/right (°)", 30);
      slider("rampIn", "ramp up (s)", 1, 0.01);
    }
    this.pane
      .addBinding(p, "loop", { label: "loop" })
      .on("change", () => this.setLoop());
    this.scrubBinding = this.pane
      .addBinding(this.scrub, "time", {
        min: 0,
        max: this.duration,
        step: 0.01,
        label: "scrub (s)",
      })
      .on("change", (e) => {
        if (!this.syncingScrub) this.setTime(e.value);
      });
    this.pane.addBinding(p, "time", { readonly: true, label: "attack time" });
    this.pane
      .addBinding(p, "timeScale", { min: 0.1, max: 2 })
      .on("change", () => {
        if (this.action) this.action.timeScale = p.timeScale;
      });

    const start = this.pane.addFolder({ title: "Doll start (when caught)" });
    const startChange = () => {
      this.recordEdit();
      this.updateStartPose();
      this.refreshCamera();
    };
    start
      .addBinding(p, "startDistance", { min: 0.3, max: 4 })
      .on("change", startChange);
    start
      .addBinding(p, "startAngle", {
        min: 0,
        max: 360,
        label: "angle (180 = in front)",
      })
      .on("change", startChange);
    start
      .addBinding(p, "lookAway", {
        min: -180,
        max: 180,
        label: "gaze off her (°)",
      })
      .on("change", startChange);

    this.pane
      .addBinding(p, "noRoll", { label: "no roll (yaw + pitch only)" })
      .on("change", () => this.refreshCamera());

    const play = this.pane.addFolder({ title: "Play mode (drive the doll)" });
    play
      .addButton({ title: "Start play mode" })
      .on("click", () => this.startPlay());
    play
      .addButton({ title: "Restart (R)" })
      .on("click", () => this.startPlay());
    play
      .addButton({ title: "Stop play mode (back to editing)" })
      .on("click", () => this.stopPlay());
    play.addBinding(p, "playStatus", { readonly: true, label: "status" });
    const settings = this.driver.settings;
    play.addBinding(settings, "chase", { label: "nanny chases" });
    play.addBinding(settings, "dollSpeed", {
      min: 0.3,
      max: 4,
      label: "doll speed (m/s)",
    });
    play.addBinding(settings, "nannySpeed", {
      min: 0.3,
      max: 5,
      label: "nanny speed (m/s)",
    });
    play.addBinding(settings, "nannyTurnRate", {
      min: 0.5,
      max: 8,
      label: "nanny turn (rad/s)",
    });

    const grab = this.pane.addFolder({ title: "Grab and body clearance" });
    const grabChange = () => {
      this.recordEdit();
      this.timeline.grabTime = p.grabTime;
      this.timeline.pullDuration = p.pullDuration;
      this.refreshCamera();
    };
    grab
      .addBinding(p, "grabTime", {
        min: 0,
        max: this.duration,
        step: 0.01,
        label: "grab at attack time (s)",
      })
      .on("change", grabChange);
    grab
      .addBinding(p, "pullDuration", {
        min: 0.05,
        max: 2,
        step: 0.01,
        label: "transition to hands (s)",
      })
      .on("change", grabChange);
    for (const [key, max] of [
      ["dressRadius", 1],
      ["chestRadius", 0.8],
      ["headRadius", 0.6],
    ] as const) {
      grab.addBinding(p, key, { min: 0, max }).on("change", grabChange);
    }

    const track = this.pane.addFolder({ title: "Camera keyframes" });
    track.addButton({ title: "Add key at playhead" }).on("click", () => {
      const key = this.track.add(Math.round(p.time * 100) / 100);
      this.timeline.select(key);
      this.keysChanged();
    });
    track.addButton({ title: "Delete selected key" }).on("click", () => {
      const key = this.timeline.selected;
      if (!key) return;
      this.track.remove(key);
      this.timeline.select(null);
      this.keysChanged();
    });
    track.addButton({ title: "Undo (Ctrl+Z)" }).on("click", () => this.undo());
    track
      .addButton({ title: "Redo (Ctrl+Shift+Z)" })
      .on("click", () => this.redo());
    track.addButton({ title: "Reset keys" }).on("click", () => {
      this.track.reset();
      this.timeline.select(null);
      this.keysChanged();
    });
    track.addButton({ title: "Copy keys (JSON)" }).on("click", () => {
      this.jsonBox.value = this.track.toJSON();
      navigator.clipboard?.writeText(this.jsonBox.value).catch(() => {});
    });
    track.addButton({ title: "Import keys from the box" }).on("click", () => {
      if (!this.track.fromJSON(this.jsonBox.value)) {
        p.status = "import failed: invalid JSON";
        this.pane.refresh();
        return;
      }
      this.timeline.select(null);
      this.keysChanged();
    });

    const analysis = this.pane.addFolder({ title: "Analysis" });
    analysis.addBinding(p, "nearDistance", { min: 0.05, max: 0.5 });
    analysis
      .addButton({ title: "Analyze camera vs her mesh" })
      .on("click", () => this.analyze());
    analysis.addBinding(p, "handsSeen", {
      readonly: true,
      label: "frames with a hand in view",
    });
    analysis.addBinding(p, "status", {
      readonly: true,
      multiline: true,
      rows: 3,
    });

    this.timeline.grabTime = p.grabTime;
    this.timeline.pullDuration = p.pullDuration;
    this.updateStartPose();
    this.refreshCamera();
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight - 170;
    this.renderer.setSize(w, h);
    const pixelRatio = this.renderer.getPixelRatio();
    this.gameOver.setSize(
      Math.round(w * pixelRatio),
      Math.round(h * pixelRatio)
    );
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
      this.shakeAfterFreeze();
      this.params.time = this.action.time;
      if (this.action.time < this.duration - 0.001) {
        this.overClock = this.action.time;
        this.afterClip = false;
        this.clipRunning = !this.action.paused;
      } else {
        if (this.clipRunning) this.afterClip = true;
        this.clipRunning = false;
        if (this.afterClip) this.overClock += delta * this.action.timeScale;
        else this.overClock = Math.max(this.overClock, this.duration);
      }
      this.scrub.time = this.action.time;
      this.syncingScrub = true;
      this.scrubBinding?.refresh();
      this.syncingScrub = false;
    }
    if (this.playing) {
      this.updatePlay(delta);
    } else if (this.body) {
      this.cameraPose(this.params.time, this.poseScratch, this.poseQuaternion);
      this.dollCamera.position.copy(this.poseScratch);
      this.dollCamera.quaternion.copy(this.poseQuaternion);
    }

    const free = this.params.view === "free";
    this.dollMarker.visible = free;
    this.cameraHelper.visible = free;
    this.dollMarker.position.copy(this.dollCamera.position);
    this.dollMarker.quaternion.copy(this.dollCamera.quaternion);
    this.dollMarker.rotateY(Math.PI);
    this.cameraHelper.update();
    this.controls.enabled = free;
    this.controls.update();
    if (free) this.renderer.render(this.scene, this.freeCamera);
    else
      this.gameOver.render(
        this.renderer,
        this.scene,
        this.dollCamera,
        this.playing && this.phase === "chase" ? 0 : this.overClock
      );
    this.timeline.draw();
  }
}

new DeathPlayground(
  document.getElementById("death-canvas") as HTMLCanvasElement
);
