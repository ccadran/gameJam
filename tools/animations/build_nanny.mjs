// Retargets the Mixamo FBX clips in tools/animations/nanny/ onto the nanny's
// skeleton and writes public/models/nanny.glb (the creative's GLB + the clips).
//
// Run from the repo root: node tools/animations/build_nanny.mjs
//
// Each FBX becomes a clip named after its file (walk.fbx -> "walk"). Download
// from Mixamo as FBX Binary, Without Skin, 30 fps, "In Place" for walks.
//
// The nanny's bones don't share the Mixamo character's local axes (they went
// through Blender) and she faces -Z where Mixamo faces +Z, so local rotations
// can't be copied: each frame is transferred as a world-space rotation
// relative to both T-poses.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE_DIR = join(ROOT, "tools/animations/nanny");
const BASE_GLB = join(SOURCE_DIR, "nanny.glb");
const OUTPUT = join(ROOT, "public/models/nanny.glb");
const FPS = 30;
const HIPS = "mixamorig:Hips";
const RENAMED = { hand_L: "mixamorig:LeftHand", hand_R: "mixamorig:RightHand" };

// Per-clip touch-ups, applied to each bone's world rotation (she faces -Z, her
// left is -X). Children keep their own world rotation, so a change moves the
// rest of the limb without bending it.
// - speed: playback rate baked into the clip
// - stride: 0..1, scales how far the feet go in front of / behind the hips;
//   the legs are bent onto the new foot positions (two-bone IK), feet kept on
//   the ground. NannyBody's walkSpeed scales with it.
// - hipsRaise: metres added to the hips height, with the same IK: straighter
//   legs, so the knees come less forward
// - rotate: extra rotation in degrees around the world X, Y, Z axes
// - dressMargin: gap kept between the hands and the dress (DRESS_MARGIN)
const ADJUSTMENTS = {
  listen: {
    speed: 0.75,
    // Her hands are bigger than the Mixamo character's and went through each other
    rotate: {
      "mixamorig:LeftArm": [0, 0, -16],
      "mixamorig:RightArm": [0, 0, 16],
    },
  },
  attack: {
    // Her hands are bigger than the Mixamo character's and went through each other
    rotate: {
      "mixamorig:LeftArm": [0, 0, -25],
      "mixamorig:RightArm": [0, 0, 25],
    },
  },
  walk: {
    // Shorter steps: her leading knee pushed the dress far forward
    stride: 0.75,
    hipsRaise: 0.1,
    // Her hand holds her hip: kept on the dress, its bent wrist looked broken
    // in the air. Negative because the measured dress is its outer envelope.
    dressMargin: -0.04,
  },
};

const sourceBoneName = (targetName) =>
  (RENAMED[targetName] ?? targetName).replace(":", "");

function readGlb(path) {
  const data = readFileSync(path);
  const jsonLength = data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, 20 + jsonLength).toString("utf8"));
  const binStart = 20 + jsonLength;
  const binLength = data.readUInt32LE(binStart);
  const bin = data.subarray(binStart + 8, binStart + 8 + binLength);
  return { json, bin: Buffer.from(bin) };
}

function writeGlb(path, json, bin) {
  const pad = (buffer, byte) => {
    const padding = (4 - (buffer.length % 4)) % 4;
    return Buffer.concat([buffer, Buffer.alloc(padding, byte)]);
  };
  const jsonChunk = pad(Buffer.from(JSON.stringify(json), "utf8"), 0x20);
  const binChunk = pad(bin, 0);
  const header = Buffer.alloc(12);
  header.write("glTF", 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  const chunkHeader = (length, type) => {
    const buffer = Buffer.alloc(8);
    buffer.writeUInt32LE(length, 0);
    buffer.write(type, 4);
    return buffer;
  };
  writeFileSync(
    path,
    Buffer.concat([
      header,
      chunkHeader(jsonChunk.length, "JSON"),
      jsonChunk,
      chunkHeader(binChunk.length, "BIN\0"),
      binChunk,
    ])
  );
}

function buildTargetSkeleton(json) {
  const skin = json.skins[0];
  const objects = json.nodes.map((node) => {
    const object = new THREE.Object3D();
    object.name = node.name ?? "";
    if (node.translation) object.position.fromArray(node.translation);
    if (node.rotation) object.quaternion.fromArray(node.rotation);
    if (node.scale) object.scale.fromArray(node.scale);
    return object;
  });
  json.nodes.forEach((node, index) => {
    for (const child of node.children ?? []) objects[index].add(objects[child]);
  });
  const root = objects[json.scenes[json.scene ?? 0].nodes[0]];
  root.updateMatrixWorld(true);

  // Parents before children, so each bone's parent is posed first
  const joints = skin.joints
    .map((index) => ({ index, object: objects[index] }))
    .sort((a, b) => depth(a.object) - depth(b.object));
  return { root, joints };
}

function depth(object) {
  let count = 0;
  for (let parent = object.parent; parent; parent = parent.parent) count++;
  return count;
}

function loadSource(path) {
  const data = readFileSync(path);
  const buffer = data.buffer.slice(
    data.byteOffset,
    data.byteOffset + data.byteLength
  );
  const model = new FBXLoader().parse(buffer, "");
  const facing = new THREE.Group();
  facing.rotation.y = Math.PI;
  facing.add(model);
  facing.updateMatrixWorld(true);
  return { facing, model, clip: model.animations[0] };
}

function retarget(source, target, dress, adjustment = {}) {
  const { joints } = target;
  const speed = adjustment.speed ?? 1;
  const stride = adjustment.stride ?? 1;
  const hipsRaise = adjustment.hipsRaise ?? 0;
  const dressMargin = adjustment.dressMargin ?? DRESS_MARGIN;
  const offsets = joints.map(({ object }) => {
    const degrees = adjustment.rotate?.[object.name];
    if (!degrees) return null;
    const [x, y, z] = degrees.map(THREE.MathUtils.degToRad);
    return new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
  });
  const sourceBones = joints.map(({ object }) => {
    const bone = source.model.getObjectByName(sourceBoneName(object.name));
    if (!bone) throw new Error(`No source bone for ${object.name}`);
    return bone;
  });

  const restSource = sourceBones.map((bone) =>
    bone.getWorldQuaternion(new THREE.Quaternion()).invert()
  );
  const restTarget = joints.map(({ object }) =>
    object.getWorldQuaternion(new THREE.Quaternion())
  );
  const restLocal = joints.map(({ object }) => object.quaternion.clone());
  const sourceHips = source.model.getObjectByName(sourceBoneName(HIPS));
  const targetHips = joints.find(({ object }) => object.name === HIPS).object;
  const restHipsSource = sourceHips.getWorldPosition(new THREE.Vector3());
  const restHipsTarget = targetHips.position.clone();
  const hipsScale = restHipsTarget.y / restHipsSource.y;

  const findJoint = (name) => {
    const i = joints.findIndex(({ object }) => object.name === name);
    return { i, object: joints[i].object };
  };

  const arms = ARMS.map(({ arm, points }) => ({
    ...findJoint(arm),
    points: points.map((name) => findJoint(name).object),
  }));
  let pushedFrames = 0;
  let deepest = 0;

  const mixer = new THREE.AnimationMixer(source.model);
  mixer.clipAction(source.clip).play();

  const frameCount = Math.max(2, Math.round(source.clip.duration * FPS) + 1);
  for (const arm of arms) arm.pushes = new Float32Array(frameCount * 3);
  const times = new Float32Array(frameCount);
  const rotations = joints.map(() => new Float32Array(frameCount * 4));
  const hipsPositions = new Float32Array(frameCount * 3);

  const world = new THREE.Quaternion();
  const parentWorld = new THREE.Quaternion();
  const hipsPosition = new THREE.Vector3();

  for (let frame = 0; frame < frameCount; frame++) {
    const time = Math.min(frame / FPS, source.clip.duration);
    times[frame] = time / speed;
    mixer.setTime(time);
    source.facing.updateMatrixWorld(true);

    joints.forEach(({ object }, i) => {
      sourceBones[i].getWorldQuaternion(world);
      world.multiply(restSource[i]);
      world.multiply(restTarget[i]);
      if (offsets[i]) world.premultiply(offsets[i]);
      object.parent.getWorldQuaternion(parentWorld);
      object.quaternion.copy(parentWorld.invert().multiply(world));
      if (target.fingers.has(object)) {
        object.quaternion.copy(target.fingers.get(object));
      }
      object.updateMatrixWorld(true);
      object.quaternion.toArray(rotations[i], frame * 4);
    });

    sourceHips.getWorldPosition(hipsPosition);
    hipsPosition
      .sub(restHipsSource)
      .multiplyScalar(hipsScale)
      .add(restHipsTarget);

    if (stride !== 1 || hipsRaise !== 0) {
      targetHips.position.copy(hipsPosition);
      target.root.updateMatrixWorld(true);
      const legs = LEGS.map((leg) => leg.map(findJoint));
      const goals = legs.map(([, , foot]) => ({
        position: foot.object.getWorldPosition(new THREE.Vector3()),
        rotation: foot.object.getWorldQuaternion(new THREE.Quaternion()),
      }));
      for (const { position } of goals) {
        position.x = hipsPosition.x + (position.x - hipsPosition.x) * stride;
        position.z = hipsPosition.z + (position.z - hipsPosition.z) * stride;
      }
      hipsPosition.y += hipsRaise;
      targetHips.position.copy(hipsPosition);
      target.root.updateMatrixWorld(true);
      legs.forEach((leg, l) => {
        solveLeg(
          leg.map((joint) => joint.object),
          goals[l]
        );
        for (const joint of leg) {
          joint.object.quaternion.toArray(rotations[joint.i], frame * 4);
        }
      });
    }
    targetHips.position.copy(hipsPosition);
    target.root.updateMatrixWorld(true);
    measureDress(dress, targetHips);
    let pushed = false;
    for (const arm of arms) {
      const before = arm.object.quaternion.clone();
      const depth = pushArmOutOfDress(arm, targetHips, dress, dressMargin);
      pushed ||= depth > 0;
      deepest = Math.max(deepest, depth);
      const push = arm.object.quaternion.clone().multiply(before.invert());
      logQuaternion(push).toArray(arm.pushes, frame * 3);
    }
    if (pushed) pushedFrames++;
    hipsPosition.toArray(hipsPositions, frame * 3);
  }

  for (const arm of arms) {
    const pushes = smoothPushes(arm.pushes, frameCount);
    const push = new THREE.Quaternion();
    const rotation = new THREE.Quaternion();
    for (let f = 0; f < frameCount; f++) {
      expQuaternion(new THREE.Vector3().fromArray(pushes, f * 3), push);
      rotation.fromArray(rotations[arm.i], f * 4).premultiply(push);
      rotation.toArray(rotations[arm.i], f * 4);
    }
  }

  // Keeps her centred on the position the code moves
  for (const axis of [0, 2]) {
    let mean = 0;
    for (let f = 0; f < frameCount; f++) mean += hipsPositions[f * 3 + axis];
    mean = mean / frameCount - restHipsTarget.getComponent(axis);
    for (let f = 0; f < frameCount; f++) hipsPositions[f * 3 + axis] -= mean;
  }

  joints.forEach(({ object }, i) => object.quaternion.copy(restLocal[i]));
  targetHips.position.copy(restHipsTarget);
  target.root.updateMatrixWorld(true);

  return {
    pushedFrames,
    deepest,
    times,
    rotations,
    hipsPositions,
    hipsNode: joints.find(({ object }) => object === targetHips).index,
  };
}

// The Mixamo arm poses were made for a slim character: her hands went into
// her wide dress. Each frame the dress is posed (skinned like in the game),
// then each upper arm swings out until the forearm, the wrist and the fingers
// are outside it plus DRESS_MARGIN.
const DRESS_BONES = [
  "mixamorig:Hips",
  "mixamorig:Spine",
  "mixamorig:LeftUpLeg",
  "mixamorig:RightUpLeg",
  "mixamorig:LeftLeg",
  "mixamorig:RightLeg",
];
const DRESS_MARGIN = 0.03;
// Rest height above which the vertices of those bones are the bodice
const DRESS_TOP = 1.2;
// The dress is a radius around the hips' vertical axis, per slice of height
// (from DRESS_BOTTOM below the hips, in the hips' frame) and per direction
const DRESS_STEP = 0.05;
const DRESS_BOTTOM = -1.5;
const DRESS_ROWS = 41;
const DRESS_SECTORS = 24;
const ARMS = ["Left", "Right"].map((side) => ({
  arm: `mixamorig:${side}Arm`,
  points: [
    `mixamorig:${side}ForeArm`,
    side === "Left" ? "hand_L" : "hand_R",
    `mixamorig:${side}HandMiddle1`,
    `mixamorig:${side}HandMiddle3`,
    `mixamorig:${side}HandThumb3`,
    `mixamorig:${side}HandPinky3`,
  ],
}));

async function readDress(json, bin, target) {
  const { positions, joints, weights } = await decodeSkinnedMesh(json, bin);
  const skin = json.skins[0];
  const jointNames = skin.joints.map((index) => json.nodes[index].name);
  const vertices = [];
  for (let v = 0; v < positions.length / 3; v++) {
    let main = 0;
    for (let k = 1; k < 4; k++) {
      if (weights[v * 4 + k] > weights[v * 4 + main]) main = k;
    }
    const bone = jointNames[joints[v * 4 + main]];
    if (DRESS_BONES.includes(bone) && positions[v * 3 + 1] <= DRESS_TOP) {
      vertices.push(v);
    }
  }
  const pick = (array, size) =>
    Float32Array.from(
      vertices.flatMap((v) => [...array.subarray(v * size, v * size + size)])
    );

  const view =
    json.bufferViews[json.accessors[skin.inverseBindMatrices].bufferView];
  const offset =
    (view.byteOffset ?? 0) +
    (json.accessors[skin.inverseBindMatrices].byteOffset ?? 0);
  const inverseBind = skin.joints.map((_, k) =>
    new THREE.Matrix4().fromArray(
      new Float32Array(bin.buffer, bin.byteOffset + offset + k * 64, 16)
    )
  );
  return {
    count: vertices.length,
    positions: pick(positions, 3),
    joints: pick(joints, 4),
    weights: pick(weights, 4),
    bones: skin.joints.map(
      (index) => target.joints.find((joint) => joint.index === index).object
    ),
    inverseBind,
    skinning: skin.joints.map(() => new THREE.Matrix4()),
    measured: new Float32Array(DRESS_ROWS * DRESS_SECTORS),
    radii: new Float32Array(DRESS_ROWS * DRESS_SECTORS),
  };
}

// Skins the dress on the current pose and measures it in the hips' frame
function measureDress(dress, hips) {
  const { positions, joints, weights, measured, radii } = dress;
  dress.bones.forEach((bone, k) =>
    dress.skinning[k].multiplyMatrices(bone.matrixWorld, dress.inverseBind[k])
  );
  const toHips = hips.matrixWorld.clone().invert();
  const rest = new THREE.Vector3();
  const posed = new THREE.Vector3();
  const part = new THREE.Vector3();
  measured.fill(0);

  for (let v = 0; v < dress.count; v++) {
    rest.fromArray(positions, v * 3);
    posed.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const weight = weights[v * 4 + k];
      if (weight === 0) continue;
      part.copy(rest).applyMatrix4(dress.skinning[joints[v * 4 + k]]);
      posed.addScaledVector(part, weight);
    }
    posed.applyMatrix4(toHips);
    const row = Math.round((posed.y - DRESS_BOTTOM) / DRESS_STEP);
    if (row < 0 || row >= DRESS_ROWS) continue;
    const cell = row * DRESS_SECTORS + sectorOf(posed);
    measured[cell] = Math.max(measured[cell], Math.hypot(posed.x, posed.z));
  }

  // Fills the gaps between sparse vertices with the neighbouring cells
  for (let row = 0; row < DRESS_ROWS; row++) {
    for (let sector = 0; sector < DRESS_SECTORS; sector++) {
      let radius = 0;
      for (
        let r = Math.max(0, row - 1);
        r <= Math.min(DRESS_ROWS - 1, row + 1);
        r++
      ) {
        for (let ds = -1; ds <= 1; ds++) {
          const s = (sector + ds + DRESS_SECTORS) % DRESS_SECTORS;
          radius = Math.max(radius, measured[r * DRESS_SECTORS + s]);
        }
      }
      radii[row * DRESS_SECTORS + sector] = radius;
    }
  }
}

function sectorAngle(local) {
  return (Math.atan2(local.x, local.z) / (Math.PI * 2) + 0.5) * DRESS_SECTORS;
}

function sectorOf(local) {
  return Math.min(DRESS_SECTORS - 1, Math.floor(sectorAngle(local)));
}

// Bilinear between slices and sectors, 0 outside the dress
function dressRadius(dress, local) {
  const row = (local.y - DRESS_BOTTOM) / DRESS_STEP;
  if (row < 0 || row > DRESS_ROWS - 1) return 0;
  const angle = sectorAngle(local) - 0.5;
  const s0 = Math.floor(angle);
  const sf = angle - s0;
  const r0 = Math.floor(row);
  const rf = row - r0;
  const r1 = Math.min(r0 + 1, DRESS_ROWS - 1);
  const at = (r, s) =>
    dress.radii[
      r * DRESS_SECTORS +
        (((s % DRESS_SECTORS) + DRESS_SECTORS) % DRESS_SECTORS)
    ];
  const lerp = THREE.MathUtils.lerp;
  return lerp(
    lerp(at(r0, s0), at(r0, s0 + 1), sf),
    lerp(at(r1, s0), at(r1, s0 + 1), sf),
    rf
  );
}

// Her finger mesh can't close: the Mixamo fists crushed it. Every clip keeps
// the same relaxed hand instead, each joint bent towards the palm (down in
// her rest pose) by FINGER_CURL degrees.
const FINGER_CURL = { Thumb: 10, Index: 15, Middle: 18, Ring: 20, Pinky: 22 };

function relaxFingers(target) {
  const fingers = new Map();
  const down = new THREE.Vector3(0, -1, 0);
  const byName = new Map(
    target.joints.map(({ object }) => [object.name, object])
  );
  for (const side of ["Left", "Right"]) {
    for (const [finger, degrees] of Object.entries(FINGER_CURL)) {
      const chain = [1, 2, 3].map((n) =>
        byName.get(`mixamorig:${side}Hand${finger}${n}`)
      );
      const rest = chain.map((bone) => bone.quaternion.clone());
      for (let n = 0; n < chain.length; n++) {
        const from = chain[n].getWorldPosition(new THREE.Vector3());
        const to = chain[n + 1]
          ? chain[n + 1].getWorldPosition(new THREE.Vector3())
          : from
              .clone()
              .multiplyScalar(2)
              .sub(chain[n - 1].getWorldPosition(new THREE.Vector3()));
        const axis = to.sub(from).normalize().cross(down).normalize();
        rotateInWorld(
          chain[n],
          new THREE.Quaternion().setFromAxisAngle(
            axis,
            THREE.MathUtils.degToRad(degrees)
          )
        );
      }
      chain.forEach((bone, n) => {
        fingers.set(bone, bone.quaternion.clone());
        bone.quaternion.copy(rest[n]);
      });
      target.root.updateMatrixWorld(true);
    }
  }
  return fingers;
}

// Measured frame by frame, the push jittered with the dress: each frame keeps
// the strongest push around it (DRESS_HOLD), then the curve is blurred
// (DRESS_BLUR), so the arms ease out and back. The clips loop, so it wraps.
const DRESS_HOLD = 6;
const DRESS_BLUR = 4;

function smoothPushes(pushes, count) {
  const at = (f) => ((f % count) + count) % count;
  const held = new Float32Array(pushes.length);
  for (let f = 0; f < count; f++) {
    let strongest = f;
    let strength = -1;
    for (let d = -DRESS_HOLD; d <= DRESS_HOLD; d++) {
      const g = at(f + d);
      const length = Math.hypot(
        pushes[g * 3],
        pushes[g * 3 + 1],
        pushes[g * 3 + 2]
      );
      if (length > strength) {
        strength = length;
        strongest = g;
      }
    }
    held.set(pushes.subarray(strongest * 3, strongest * 3 + 3), f * 3);
  }

  const blurred = new Float32Array(pushes.length);
  const radius = DRESS_BLUR * 3;
  for (let f = 0; f < count; f++) {
    let total = 0;
    for (let d = -radius; d <= radius; d++) {
      const weight = Math.exp(-(d * d) / (2 * DRESS_BLUR * DRESS_BLUR));
      const g = at(f + d);
      for (let k = 0; k < 3; k++)
        blurred[f * 3 + k] += held[g * 3 + k] * weight;
      total += weight;
    }
    for (let k = 0; k < 3; k++) blurred[f * 3 + k] /= total;
  }
  return blurred;
}

// Rotation as axis × angle, so pushes can be averaged
function logQuaternion(quaternion) {
  if (quaternion.w < 0)
    quaternion.set(-quaternion.x, -quaternion.y, -quaternion.z, -quaternion.w);
  const sine = Math.hypot(quaternion.x, quaternion.y, quaternion.z);
  const vector = new THREE.Vector3(quaternion.x, quaternion.y, quaternion.z);
  if (sine < 1e-8) return vector.multiplyScalar(2);
  return vector.multiplyScalar((2 * Math.atan2(sine, quaternion.w)) / sine);
}

function expQuaternion(vector, target) {
  const angle = vector.length();
  if (angle < 1e-8) return target.set(0, 0, 0, 1);
  return target.setFromAxisAngle(vector.divideScalar(angle), angle);
}

// Returns how deep the arm went into the dress, 0 if it stayed outside
function pushArmOutOfDress(arm, hips, dress, margin) {
  const toLocal = hips.matrixWorld.clone().invert();
  const shoulder = arm.object.getWorldPosition(new THREE.Vector3());
  const point = new THREE.Vector3();
  const local = new THREE.Vector3();
  let deepest = 0;

  for (let pass = 0; pass < 8; pass++) {
    let worst = null;
    let worstDepth = 0.002;
    for (const bone of arm.points) {
      bone.getWorldPosition(point);
      local.copy(point).applyMatrix4(toLocal);
      const radius = dressRadius(dress, local);
      if (radius === 0) continue;
      const depth = radius + margin - Math.hypot(local.x, local.z);
      if (depth > worstDepth) {
        worstDepth = depth;
        worst = { point: point.clone(), local: local.clone(), radius };
      }
    }
    if (!worst) break;
    deepest = Math.max(deepest, worstDepth);
    const { local: from } = worst;
    const scale =
      (worst.radius + margin) / Math.max(Math.hypot(from.x, from.z), 1e-4);
    const goal = new THREE.Vector3(from.x * scale, from.y, from.z * scale);
    goal.applyMatrix4(hips.matrixWorld);
    rotateInWorld(
      arm.object,
      new THREE.Quaternion().setFromUnitVectors(
        worst.point.sub(shoulder).normalize(),
        goal.sub(shoulder).normalize()
      )
    );
  }
  return deepest;
}

// The creative's mesh is Draco compressed; three's decoder (the one served
// from public/draco/) is an Emscripten script that registers a CommonJS export
function decodeSkinnedMesh(json, bin) {
  const source = readFileSync(
    join(ROOT, "public/draco/draco_decoder.js"),
    "utf8"
  );
  const module = { exports: {} };
  const directory = join(ROOT, "public/draco");
  new Function("module", "exports", "require", "__dirname", source)(
    module,
    module.exports,
    createRequire(import.meta.url),
    directory
  );
  return module.exports().then((draco) => {
    const primitive = json.meshes[0].primitives[0];
    const { bufferView, attributes } =
      primitive.extensions.KHR_draco_mesh_compression;
    const view = json.bufferViews[bufferView];
    const bytes = bin.subarray(
      view.byteOffset ?? 0,
      (view.byteOffset ?? 0) + view.byteLength
    );
    const buffer = new draco.DecoderBuffer();
    buffer.Init(
      new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length),
      bytes.length
    );
    const decoder = new draco.Decoder();
    const mesh = new draco.Mesh();
    const status = decoder.DecodeBufferToMesh(buffer, mesh);
    if (!status.ok()) throw new Error(status.error_msg());
    const count = mesh.num_points();
    const read = (id, size) => {
      const attribute = decoder.GetAttributeByUniqueId(mesh, id);
      const values = new draco.DracoFloat32Array();
      decoder.GetAttributeFloatForAllPoints(mesh, attribute, values);
      const array = new Float32Array(count * size);
      for (let i = 0; i < array.length; i++) array[i] = values.GetValue(i);
      draco.destroy(values);
      return array;
    };
    const result = {
      positions: read(attributes.POSITION, 3),
      joints: read(attributes.JOINTS_0, 4),
      weights: read(attributes.WEIGHTS_0, 4),
    };
    [mesh, decoder, buffer].forEach((object) => draco.destroy(object));
    return result;
  });
}

const LEGS = ["Left", "Right"].map((side) =>
  ["UpLeg", "Leg", "Foot"].map((bone) => `mixamorig:${side}${bone}`)
);

// Bends the knee then swings the thigh so the foot lands back on its goal,
// keeping the knee in the plane it was in and the foot's world rotation
function solveLeg([thigh, shin, foot], goal) {
  const hip = thigh.getWorldPosition(new THREE.Vector3());
  const knee = shin.getWorldPosition(new THREE.Vector3());
  const ankle = foot.getWorldPosition(new THREE.Vector3());
  const upper = hip.distanceTo(knee);
  const lower = knee.distanceTo(ankle);
  const reach = Math.min(
    goal.position.distanceTo(hip),
    (upper + lower) * 0.999
  );

  const toHip = hip.clone().sub(knee).normalize();
  const toAnkle = ankle.clone().sub(knee).normalize();
  const axis = new THREE.Vector3().crossVectors(toHip, toAnkle);
  if (axis.lengthSq() > 1e-10) {
    axis.normalize();
    const current = Math.acos(THREE.MathUtils.clamp(toHip.dot(toAnkle), -1, 1));
    const wanted = Math.acos(
      THREE.MathUtils.clamp(
        (upper * upper + lower * lower - reach * reach) / (2 * upper * lower),
        -1,
        1
      )
    );
    rotateInWorld(
      shin,
      new THREE.Quaternion().setFromAxisAngle(axis, wanted - current)
    );
  }

  foot.getWorldPosition(ankle);
  const from = ankle.sub(hip).normalize();
  const to = goal.position.clone().sub(hip).normalize();
  rotateInWorld(thigh, new THREE.Quaternion().setFromUnitVectors(from, to));

  const parent = foot.parent.getWorldQuaternion(new THREE.Quaternion());
  foot.quaternion.copy(parent.invert().multiply(goal.rotation));
  foot.updateMatrixWorld(true);
}

function rotateInWorld(object, rotation) {
  const world = object.getWorldQuaternion(new THREE.Quaternion());
  const parent = object.parent.getWorldQuaternion(new THREE.Quaternion());
  object.quaternion.copy(parent.invert().multiply(rotation.multiply(world)));
  object.updateMatrixWorld(true);
}

function appendAnimation(json, binParts, binLength, name, joints, result) {
  const addAccessor = (array, type, withBounds) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    const offset = binLength.value;
    binParts.push(bytes);
    binLength.value += bytes.length;
    json.bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: bytes.length,
    });
    const accessor = {
      bufferView: json.bufferViews.length - 1,
      componentType: 5126,
      count: array.length / { SCALAR: 1, VEC3: 3, VEC4: 4 }[type],
      type,
    };
    if (withBounds) {
      accessor.min = [array[0]];
      accessor.max = [array[array.length - 1]];
    }
    json.accessors.push(accessor);
    return json.accessors.length - 1;
  };

  const input = addAccessor(result.times, "SCALAR", true);
  const animation = { name, samplers: [], channels: [] };
  const addChannel = (node, path, values, type) => {
    animation.samplers.push({
      input,
      output: addAccessor(values, type),
      interpolation: "LINEAR",
    });
    animation.channels.push({
      sampler: animation.samplers.length - 1,
      target: { node, path },
    });
  };
  joints.forEach(({ index }, i) =>
    addChannel(index, "rotation", result.rotations[i], "VEC4")
  );
  addChannel(result.hipsNode, "translation", result.hipsPositions, "VEC3");

  json.animations ??= [];
  json.animations.push(animation);
}

const { json, bin } = readGlb(BASE_GLB);
json.animations = [];
const target = buildTargetSkeleton(json);
const dress = await readDress(json, bin, target);
target.fingers = relaxFingers(target);
const binParts = [bin];
const binLength = { value: bin.length };

const files = readdirSync(SOURCE_DIR)
  .filter((file) => file.endsWith(".fbx"))
  .sort();
for (const file of files) {
  const name = basename(file, ".fbx");
  const padding = (4 - (binLength.value % 4)) % 4;
  binParts.push(Buffer.alloc(padding));
  binLength.value += padding;
  const result = retarget(
    loadSource(join(SOURCE_DIR, file)),
    target,
    dress,
    ADJUSTMENTS[name]
  );
  appendAnimation(json, binParts, binLength, name, target.joints, result);
  console.log(
    `${name}: ${result.times.length} frames, arms pushed out of the dress on ` +
      `${result.pushedFrames} (up to ${(result.deepest * 100).toFixed(1)} cm deep)`
  );
}

const output = Buffer.concat(binParts);
json.buffers[0].byteLength = output.length;
writeGlb(OUTPUT, json, output);
console.log(`Wrote ${OUTPUT} (${(output.length / 1e6).toFixed(2)} MB of data)`);
