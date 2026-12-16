import * as THREE from "three";
import type House from "./House";

const DYNAMIC_PREFIX = "COL_door_";
const RESOLVE_PASSES = 3;
const STEP_UP = 0.4;
const MAX_DROP = 1;
// A floor face whose normal leans more than ~8° is a slope (cos 8° ≈ 0.99)
const FLAT_NORMAL_Y = 0.99;

// Filled by getFloorHeight() for the caller that passes it (preallocated, no garbage)
export interface FloorInfo {
  // The face under the ray leans: the stairs' ramp (a flat landing is not a slope)
  sloped: boolean;
}

interface Footprint {
  object: THREE.Object3D;
  localBox: THREE.Box3;
  centerX: number;
  centerZ: number;
  axisAX: number;
  axisAZ: number;
  halfA: number;
  axisBX: number;
  axisBZ: number;
  halfB: number;
  minY: number;
  maxY: number;
  dynamic: boolean;
  nannyOnly: boolean;
}

export default class Collisions {
  private dynamicFootprints: Footprint[] = [];
  private footprints: Footprint[] = [];
  private byObject = new Map<THREE.Object3D, Footprint>();
  private floors: THREE.Object3D[];
  private raycaster = new THREE.Raycaster();
  private hits: THREE.Intersection[] = [];
  private rayOrigin = new THREE.Vector3();
  private rayDirection = new THREE.Vector3(0, -1, 0);
  private boxCenter = new THREE.Vector3();
  private boxHalf = new THREE.Vector3();
  private axis = new THREE.Vector3();

  constructor(house: House) {
    this.setFootprints(house);
    this.floors = house.findByPrefix("FLOOR_");
    this.raycaster.far = STEP_UP + MAX_DROP;
  }

  private setFootprints(house: House): void {
    for (const object of house.findByPrefix("COL_")) {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) continue;

      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const footprint: Footprint = {
        object,
        localBox: mesh.geometry.boundingBox!,
        centerX: 0,
        centerZ: 0,
        axisAX: 0,
        axisAZ: 0,
        halfA: 0,
        axisBX: 0,
        axisBZ: 0,
        halfB: 0,
        minY: 0,
        maxY: 0,
        dynamic: object.name.startsWith(DYNAMIC_PREFIX),
        nannyOnly: object.userData.nannyOnly === true,
      };
      this.computeFootprint(footprint);

      if (footprint.dynamic) this.dynamicFootprints.push(footprint);
      this.footprints.push(footprint);
      this.byObject.set(object, footprint);
    }
  }

  // Boxes only rotate around the vertical axis: the local axis closest to world Y gives the
  // height range, the two others give the oriented rectangle on the ground.
  private computeFootprint(footprint: Footprint): void {
    footprint.object.updateWorldMatrix(true, false);
    const matrix = footprint.object.matrixWorld;
    footprint.localBox.getCenter(this.boxCenter);
    footprint.localBox.getSize(this.boxHalf).multiplyScalar(0.5);

    let verticalIndex = 0;
    let bestVertical = -1;
    for (let i = 0; i < 3; i++) {
      this.axis.setFromMatrixColumn(matrix, i);
      const vertical = Math.abs(this.axis.y) / this.axis.length();
      if (vertical > bestVertical) {
        bestVertical = vertical;
        verticalIndex = i;
      }
    }

    this.boxCenter.applyMatrix4(matrix);
    footprint.centerX = this.boxCenter.x;
    footprint.centerZ = this.boxCenter.z;

    let horizontalSlot = 0;
    for (let i = 0; i < 3; i++) {
      this.axis
        .setFromMatrixColumn(matrix, i)
        .multiplyScalar(this.boxHalf.getComponent(i));

      if (i === verticalIndex) {
        const halfHeight = Math.abs(this.axis.y);
        footprint.minY = this.boxCenter.y - halfHeight;
        footprint.maxY = this.boxCenter.y + halfHeight;
        continue;
      }

      const length = Math.hypot(this.axis.x, this.axis.z);
      const unitX = length > 0 ? this.axis.x / length : 0;
      const unitZ = length > 0 ? this.axis.z / length : 0;
      if (horizontalSlot === 0) {
        footprint.axisAX = unitX;
        footprint.axisAZ = unitZ;
        footprint.halfA = length;
      } else {
        footprint.axisBX = unitX;
        footprint.axisBZ = unitZ;
        footprint.halfB = length;
      }
      horizontalSlot++;
    }
  }

  // Static footprints covering a point at height y, optionally grown and filtered by name
  public blocksPoint(
    x: number,
    z: number,
    y: number,
    margin = 0,
    name?: RegExp
  ): boolean {
    for (const footprint of this.footprints) {
      if (footprint.dynamic || footprint.nannyOnly) continue;
      if (y < footprint.minY || y > footprint.maxY) continue;
      if (name && !name.test(footprint.object.name)) continue;
      const dx = x - footprint.centerX;
      const dz = z - footprint.centerZ;
      if (
        Math.abs(dx * footprint.axisAX + dz * footprint.axisAZ) <=
          footprint.halfA + margin &&
        Math.abs(dx * footprint.axisBX + dz * footprint.axisBZ) <=
          footprint.halfB + margin
      )
        return true;
    }
    return false;
  }

  public update(): void {
    for (const footprint of this.dynamicFootprints) {
      this.computeFootprint(footprint);
    }
  }

  public resolve(
    position: THREE.Vector3,
    radius: number,
    minY: number,
    maxY: number,
    includeNannyOnly = false
  ): void {
    for (let pass = 0; pass < RESOLVE_PASSES; pass++) {
      let pushed = false;
      for (const footprint of this.footprints) {
        if (footprint.nannyOnly && !includeNannyOnly) continue;
        if (footprint.maxY <= minY || footprint.minY >= maxY) continue;
        if (this.pushOut(footprint, position, radius)) pushed = true;
      }
      if (!pushed) return;
    }
  }

  private pushOut(
    footprint: Footprint,
    position: THREE.Vector3,
    radius: number
  ): boolean {
    const dx = position.x - footprint.centerX;
    const dz = position.z - footprint.centerZ;
    const localA = dx * footprint.axisAX + dz * footprint.axisAZ;
    const localB = dx * footprint.axisBX + dz * footprint.axisBZ;
    const closestA = THREE.MathUtils.clamp(
      localA,
      -footprint.halfA,
      footprint.halfA
    );
    const closestB = THREE.MathUtils.clamp(
      localB,
      -footprint.halfB,
      footprint.halfB
    );
    const offsetA = localA - closestA;
    const offsetB = localB - closestB;
    const distanceSq = offsetA * offsetA + offsetB * offsetB;
    if (distanceSq >= radius * radius) return false;

    let pushA = 0;
    let pushB = 0;
    if (distanceSq > 1e-12) {
      const distance = Math.sqrt(distanceSq);
      const scale = (radius - distance) / distance;
      pushA = offsetA * scale;
      pushB = offsetB * scale;
    } else {
      const depthA = footprint.halfA - Math.abs(localA);
      const depthB = footprint.halfB - Math.abs(localB);
      if (depthA < depthB) {
        pushA = (Math.sign(localA) || 1) * (depthA + radius);
      } else {
        pushB = (Math.sign(localB) || 1) * (depthB + radius);
      }
    }

    position.x += pushA * footprint.axisAX + pushB * footprint.axisBX;
    position.z += pushA * footprint.axisAZ + pushB * footprint.axisBZ;
    return true;
  }

  public isSegmentClear(
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    minY: number,
    maxY: number,
    includeDynamic = true,
    roundCorners = false,
    includeNannyOnly = false
  ): boolean {
    for (const footprint of this.footprints) {
      if (footprint.nannyOnly && !includeNannyOnly) continue;
      if (footprint.maxY <= minY || footprint.minY >= maxY) continue;
      if (footprint.dynamic && !includeDynamic) continue;
      if (!this.segmentHits(footprint, from, to, radius)) continue;
      if (
        !roundCorners ||
        radius === 0 ||
        this.roundSegmentHits(footprint, from, to, radius)
      )
        return false;
    }

    return true;
  }

  // The conservative slab test can reject every exit near a corner even
  // when the character's circle fits. Refine the live route's starting legs.
  private roundSegmentHits(
    footprint: Footprint,
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number
  ): boolean {
    if (this.segmentHits(footprint, from, to, 0)) return true;

    const x = from.x - footprint.centerX;
    const z = from.z - footprint.centerZ;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const a = x * footprint.axisAX + z * footprint.axisAZ;
    const b = x * footprint.axisBX + z * footprint.axisBZ;
    const da = dx * footprint.axisAX + dz * footprint.axisAZ;
    const db = dx * footprint.axisBX + dz * footprint.axisBZ;
    const lengthSq = da * da + db * db;
    const radiusSq = radius * radius - 1e-9;

    for (let endpoint = 0; endpoint <= 1; endpoint++) {
      const offsetA = Math.max(
        0,
        Math.abs(a + da * endpoint) - footprint.halfA
      );
      const offsetB = Math.max(
        0,
        Math.abs(b + db * endpoint) - footprint.halfB
      );
      if (offsetA * offsetA + offsetB * offsetB < radiusSq) return true;
    }

    if (lengthSq === 0) return false;
    for (let signA = -1; signA <= 1; signA += 2) {
      for (let signB = -1; signB <= 1; signB += 2) {
        const cornerA = signA * footprint.halfA - a;
        const cornerB = signB * footprint.halfB - b;
        const t = THREE.MathUtils.clamp(
          (cornerA * da + cornerB * db) / lengthSq,
          0,
          1
        );
        const offsetA = cornerA - da * t;
        const offsetB = cornerB - db * t;
        if (offsetA * offsetA + offsetB * offsetB < radiusSq) return true;
      }
    }
    return false;
  }

  public traceAcousticSegment(
    from: THREE.Vector3,
    to: THREE.Vector3,
    hit: (object: THREE.Object3D) => void
  ): void {
    const minY = Math.min(from.y, to.y);
    const maxY = Math.max(from.y, to.y);
    for (const footprint of this.footprints) {
      if (footprint.nannyOnly) continue;
      if (footprint.maxY < minY || footprint.minY > maxY) continue;
      if (this.segmentHits(footprint, from, to, 0, true)) hit(footprint.object);
    }
  }

  public segmentCrosses(
    object: THREE.Object3D,
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number
  ): boolean {
    const footprint = this.byObject.get(object);
    return footprint ? this.segmentHits(footprint, from, to, radius) : false;
  }

  // Slab test against the footprint grown by the radius (square corners, slightly conservative)
  private segmentHits(
    footprint: Footprint,
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    includeHeight = false
  ): boolean {
    const fromX = from.x - footprint.centerX;
    const fromZ = from.z - footprint.centerZ;
    const deltaX = to.x - from.x;
    const deltaZ = to.z - from.z;

    let enter = 0;
    let exit = 1;
    const slabs = includeHeight ? 3 : 2;
    for (let slab = 0; slab < slabs; slab++) {
      let half: number;
      let start: number;
      let direction: number;
      if (slab === 2) {
        half = (footprint.maxY - footprint.minY) * 0.5;
        start = from.y - (footprint.minY + half);
        direction = to.y - from.y;
      } else {
        const axisX = slab === 0 ? footprint.axisAX : footprint.axisBX;
        const axisZ = slab === 0 ? footprint.axisAZ : footprint.axisBZ;
        half = (slab === 0 ? footprint.halfA : footprint.halfB) + radius;
        start = fromX * axisX + fromZ * axisZ;
        direction = deltaX * axisX + deltaZ * axisZ;
      }

      if (Math.abs(direction) < 1e-9) {
        if (Math.abs(start) > half) return false;
        continue;
      }

      const t0 = (-half - start) / direction;
      const t1 = (half - start) / direction;
      enter = Math.max(enter, Math.min(t0, t1));
      exit = Math.min(exit, Math.max(t0, t1));
      if (enter > exit) return false;
    }

    return true;
  }

  // The FLOOR_ meshes have no transform in house.glb, so a face's own normal is its world one
  public getFloorHeight(
    x: number,
    z: number,
    fromY: number,
    info?: FloorInfo
  ): number | null {
    this.rayOrigin.set(x, fromY + STEP_UP, z);
    this.raycaster.set(this.rayOrigin, this.rayDirection);
    this.hits.length = 0;
    this.raycaster.intersectObjects(this.floors, false, this.hits);

    const hit = this.hits[0];
    if (info)
      info.sloped = hit?.face ? hit.face.normal.y < FLAT_NORMAL_Y : false;
    return hit ? hit.point.y : null;
  }
}
