import * as THREE from "three";
import gsap from "gsap";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import {
  createEyeWrapPose,
  drawEyeWrap,
  EYE_WRAP_DEFAULTS,
  measureEyeWrap,
  paintBurlap,
  setEyeWrapTextures,
} from "../UI/eyeWrap";
import "../UI/sense-covers.scss";
import "./eyes-preview.scss";

const canvas = document.querySelector<HTMLCanvasElement>("#house-view")!;
const cloth = document.querySelector<HTMLDivElement>("#cloth")!;
const cssButton = document.querySelector<HTMLButtonElement>("#css")!;
const meshButton = document.querySelector<HTMLButtonElement>("#mesh")!;
const coverButton = document.querySelector<HTMLButtonElement>("#cover")!;
const holesInput = document.querySelector<HTMLInputElement>("#holes")!;
const proximityInput = document.querySelector<HTMLInputElement>("#proximity")!;
const holesValue = document.querySelector<HTMLOutputElement>("#holes-value")!;
const proximityValue =
  document.querySelector<HTMLOutputElement>("#proximity-value")!;
const closingTime = document.querySelector<HTMLInputElement>("#closing-time")!;
const openingTime = document.querySelector<HTMLInputElement>("#opening-time")!;
const entryHeight = document.querySelector<HTMLInputElement>("#entry-height")!;
const entryAngle = document.querySelector<HTMLInputElement>("#entry-angle")!;
const contactStart =
  document.querySelector<HTMLInputElement>("#contact-start")!;
const approachOpacity =
  document.querySelector<HTMLInputElement>("#arm-opacity")!;
const gestureProgress =
  document.querySelector<HTMLInputElement>("#gesture-progress")!;
const gestureProgressValue = document.querySelector<HTMLOutputElement>(
  "#gesture-progress-value"
)!;
const status = document.querySelector<HTMLSpanElement>("#status")!;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(63, 1, 0.025, 80);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
camera.rotation.order = "YXZ";
scene.add(camera, new THREE.AmbientLight(0xffdcc2, 0.68));

const burlap = document.createElement("canvas");
const rightBurlap = document.createElement("canvas");
const texture = new THREE.CanvasTexture(burlap);
texture.colorSpace = THREE.SRGBColorSpace;
const rightTexture = new THREE.CanvasTexture(rightBurlap);
rightTexture.colorSpace = THREE.SRGBColorSpace;

function updateHoles(): void {
  const holes = holesInput.valueAsNumber;
  paintBurlap(burlap, false, holes / 100);
  paintBurlap(rightBurlap, true, holes / 100);
  texture.needsUpdate = rightTexture.needsUpdate = true;
  setEyeWrapTextures(cloth, burlap, rightBurlap);
}

const geometry = new THREE.PlaneGeometry(1, 1, 24, 28);
const positions = geometry.attributes.position as THREE.BufferAttribute;
positions.setUsage(THREE.DynamicDrawUsage);
const uv = geometry.attributes.uv;
const roundedScale = new Float32Array(positions.count);
const colors = new Float32Array(positions.count * 3);
for (let index = 0; index < positions.count; index++) {
  const x = positions.getX(index);
  const y = positions.getY(index);
  // Pull the corners inward for the narrow, rounded approach silhouette.
  const radius = Math.hypot(x, y);
  roundedScale[index] =
    radius === 0 ? 1 : Math.max(Math.abs(x), Math.abs(y)) / radius;
  const crease = Math.sin(x * 16 + y * 4);
  positions.setZ(index, 0.12 * Math.cos(x * 3) + crease * 0.022 - y * y * 0.14);
  const shade = 0.85 + 0.045 * crease + 0.1 * Math.cos(y * 4);
  colors.fill(shade, index * 3, index * 3 + 3);
}
geometry.computeBoundingSphere();
geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
const material = new THREE.MeshBasicMaterial({
  map: texture,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  vertexColors: true,
  toneMapped: false,
});
const left = new THREE.Mesh(geometry, material);
const rightMaterial = material.clone();
rightMaterial.map = rightTexture;
const right = new THREE.Mesh(geometry, rightMaterial);
left.renderOrder = 2;
right.renderOrder = 3;

camera.add(left, right);

const peripheralCovers = [
  {
    key: "Digit1",
    button: document.querySelector<HTMLButtonElement>("#cover-ears")!,
    overlay: document.querySelector<HTMLDivElement>("#ears-effect")!,
    latched: false,
  },
  {
    key: "Digit2",
    button: document.querySelector<HTMLButtonElement>("#cover-mouth")!,
    overlay: document.querySelector<HTMLDivElement>("#mouth-effect")!,
    latched: false,
  },
];
const state = { progress: 0 };
const eyeSettings = { ...EYE_WRAP_DEFAULTS };
const eyePose = createEyeWrapPose();
const keys = new Set<string>();
const sightSlope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
const approachDepth = 0.15;
let proximity = proximityInput.valueAsNumber / 100;
let meshMode = false;
let latched = false;
let covered = false;
let ready = false;

function drawCloth(): void {
  const progress = state.progress;
  eyeSettings.proximity = proximity;
  eyeSettings.contactStart = contactStart.valueAsNumber / 100;
  eyeSettings.entryAngle = entryAngle.valueAsNumber;
  eyeSettings.entryHeight = entryHeight.valueAsNumber / 100;
  eyeSettings.approachOpacity = approachOpacity.valueAsNumber / 100;
  measureEyeWrap(progress, camera.aspect, eyeSettings, eyePose);
  const { press, roundness, opacity, angle, centerX, centerY, width, height } =
    eyePose;

  cloth.hidden = meshMode || progress === 0;
  left.visible = right.visible = meshMode && progress > 0;
  if (!meshMode) {
    drawEyeWrap(cloth, eyePose);
    return;
  }

  const contactDepth = THREE.MathUtils.lerp(0.12, 0.04, proximity);
  const depth = THREE.MathUtils.lerp(approachDepth, contactDepth, press);
  const halfHeight = sightSlope * depth;
  const halfWidth = halfHeight * camera.aspect;
  const x = halfWidth * (2 * centerX - 1);
  const y = halfHeight * (1 - 2 * centerY);
  left.position.set(x, y, -depth);
  right.position.set(-x, y, -depth);
  left.scale.set(
    halfWidth * 1.16 * width,
    halfHeight * 2.3 * height,
    depth * 0.38
  );
  right.scale.set(-left.scale.x, left.scale.y, left.scale.z);
  left.rotation.y = -0.36 * (1 - press);
  right.rotation.y = -left.rotation.y;
  left.rotation.z = -angle;
  right.rotation.z = angle;
  material.opacity = rightMaterial.opacity = opacity;

  for (let index = 0; index < positions.count; index++) {
    const scale = THREE.MathUtils.lerp(1, roundedScale[index], roundness);
    positions.setX(index, (uv.getX(index) - 0.5) * scale);
    positions.setY(index, (uv.getY(index) - 0.5) * scale);
  }
  positions.needsUpdate = true;
}

function selectMode(useMesh: boolean): void {
  meshMode = useMesh;
  cssButton.setAttribute("aria-pressed", String(!meshMode));
  meshButton.setAttribute("aria-pressed", String(meshMode));
  drawCloth();
}

function updateCoverButton(): void {
  coverButton.setAttribute("aria-pressed", String(covered));
  coverButton.textContent = covered ? "Découvrir les yeux" : "Couvrir les yeux";
}

function drawGestureProgress(): void {
  const progress = String(Math.round(state.progress * 100));
  if (gestureProgress.value !== progress) {
    gestureProgress.value = progress;
    gestureProgressValue.value = `${progress} %`;
  }
  drawCloth();
}

function setCovered(): void {
  const next = ready && (latched || keys.has("Digit3"));
  if (next === covered) return;
  covered = next;
  updateCoverButton();
  gsap.to(state, {
    progress: Number(covered),
    duration:
      (covered ? closingTime.valueAsNumber : openingTime.valueAsNumber) / 1000,
    ease: "power2.inOut",
    overwrite: true,
    onUpdate: drawGestureProgress,
  });
}

function syncPeripheralCovers(): void {
  for (const sense of peripheralCovers) {
    const active = ready && (sense.latched || keys.has(sense.key));
    sense.button.setAttribute("aria-pressed", String(active));
    sense.overlay.classList.toggle("is-covered", active);
  }
}

function resize(): void {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  drawCloth();
}

holesInput.addEventListener("input", () => {
  holesValue.value = `${holesInput.value} %`;
});
holesInput.addEventListener("change", updateHoles);
proximityInput.addEventListener("input", () => {
  proximity = proximityInput.valueAsNumber / 100;
  proximityValue.value = `${proximityInput.value} %`;
  drawCloth();
});
for (const input of [
  closingTime,
  openingTime,
  entryHeight,
  entryAngle,
  contactStart,
  approachOpacity,
]) {
  const output = document.querySelector<HTMLOutputElement>(
    `#${input.id}-value`
  )!;
  input.addEventListener("input", () => {
    output.value = `${input.value} ${input.dataset.unit}`;
    drawCloth();
  });
}

for (const input of document.querySelectorAll<HTMLInputElement>(
  "[data-overlay-unit]"
)) {
  const unit = input.dataset.overlayUnit!;
  const output = document.querySelector<HTMLOutputElement>(
    `output[for="${input.id}"]`
  )!;
  const updateOverlaySetting = () => {
    document.body.style.setProperty(`--${input.id}`, `${input.value}${unit}`);
    output.value = `${input.value} ${unit === "vh" ? "%" : unit}`;
  };
  input.addEventListener("input", updateOverlaySetting);
  updateOverlaySetting();
}

gestureProgress.addEventListener("input", () => {
  gsap.killTweensOf(state);
  latched = false;
  covered = false;
  state.progress = gestureProgress.valueAsNumber / 100;
  gestureProgressValue.value = `${gestureProgress.value} %`;
  updateCoverButton();
  drawCloth();
});
updateHoles();

cssButton.addEventListener("click", () => selectMode(false));
meshButton.addEventListener("click", () => selectMode(true));
coverButton.addEventListener("click", () => {
  latched = !latched;
  setCovered();
});
for (const sense of peripheralCovers) {
  sense.button.addEventListener("click", () => {
    sense.latched = !sense.latched;
    syncPeripheralCovers();
  });
}

window.addEventListener("keydown", (event) => {
  const senseKey =
    event.code === "Digit1" ||
    event.code === "Digit2" ||
    event.code === "Digit3";
  const lookKey =
    event.code.startsWith("Arrow") &&
    !(event.target instanceof HTMLInputElement);
  if (!senseKey && !lookKey) return;
  event.preventDefault();
  if (keys.has(event.code)) return;
  keys.add(event.code);
  if (senseKey) {
    setCovered();
    syncPeripheralCovers();
  }
});
window.addEventListener("keyup", (event) => {
  if (!keys.delete(event.code)) return;
  setCovered();
  syncPeripheralCovers();
});
window.addEventListener("blur", () => {
  keys.clear();
  setCovered();
  syncPeripheralCovers();
});
window.addEventListener("resize", resize);
resize();

const draco = new DRACOLoader().setDecoderPath("/draco/");
const loader = new GLTFLoader().setDRACOLoader(draco);
const forward = new THREE.Vector3(0, 0, -1);
const orientation = new THREE.Quaternion();
try {
  const { scene: house } = await loader.loadAsync("/models/house.glb");
  scene.add(house);
  house.traverse((object) => {
    if (/^(COL_|FLOOR_|TRIGGER_)/.test(object.name)) object.visible = false;
    if (!object.name.startsWith("LIGHT_")) return;
    const { color, intensity, distance } = object.userData;
    object.add(new THREE.PointLight(color, intensity, distance));
  });
  const spawn = house.getObjectByName("SPAWN_player");
  if (!spawn) throw new Error("Missing SPAWN_player");
  spawn.getWorldPosition(camera.position);
  camera.position.y += 1.1;
  spawn.getWorldQuaternion(orientation);
  forward.applyQuaternion(orientation);
  camera.rotation.y = Math.atan2(-forward.x, -forward.z);

  ready = true;
  coverButton.disabled = false;
  for (const sense of peripheralCovers) sense.button.disabled = false;
  status.textContent =
    "Maintenir 1 Oreilles · 2 Bouche · 3 Yeux · Flèches pour regarder";
  setCovered();
  syncPeripheralCovers();
} catch (error) {
  console.error(error);
  status.textContent = "Impossible de charger la maison.";
} finally {
  draco.dispose();
}

let previous = performance.now();
renderer.setAnimationLoop((now) => {
  const step = Math.min((now - previous) / 1000, 0.05) * 1.35;
  previous = now;
  camera.rotation.y +=
    step * (Number(keys.has("ArrowLeft")) - Number(keys.has("ArrowRight")));
  camera.rotation.x = THREE.MathUtils.clamp(
    camera.rotation.x +
      step * (Number(keys.has("ArrowUp")) - Number(keys.has("ArrowDown"))),
    -1.35,
    1.35
  );
  renderer.render(scene, camera);
});
