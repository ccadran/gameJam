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
const ADJUSTMENTS = {
  listen: {
    speed: 0.75,
    // Her hands are bigger than the Mixamo character's and went through each other
    rotate: {
      "mixamorig:LeftArm": [0, 0, -16],
      "mixamorig:RightArm": [0, 0, 16],
    },
  },
  walk: {
    // Shorter steps: her leading knee pushed the dress far forward
    stride: 0.75,
    hipsRaise: 0.1,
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

function retarget(source, target, adjustment = {}) {
  const { joints } = target;
  const speed = adjustment.speed ?? 1;
  const stride = adjustment.stride ?? 1;
  const hipsRaise = adjustment.hipsRaise ?? 0;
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

  const mixer = new THREE.AnimationMixer(source.model);
  mixer.clipAction(source.clip).play();

  const frameCount = Math.max(2, Math.round(source.clip.duration * FPS) + 1);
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
    hipsPosition.toArray(hipsPositions, frame * 3);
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
    times,
    rotations,
    hipsPositions,
    hipsNode: joints.find(({ object }) => object === targetHips).index,
  };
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
    ADJUSTMENTS[name]
  );
  appendAnimation(json, binParts, binLength, name, target.joints, result);
  console.log(`${name}: ${result.times.length} frames`);
}

const output = Buffer.concat(binParts);
json.buffers[0].byteLength = output.length;
writeGlb(OUTPUT, json, output);
console.log(`Wrote ${OUTPUT} (${(output.length / 1e6).toFixed(2)} MB of data)`);
