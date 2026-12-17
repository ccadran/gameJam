import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import Experience from "../../Experience/Experience";
import type Collisions from "./Collisions";
import type House from "./House";
import { CELLAR_MAX, UPPER_MIN } from "./FloorVisibility";

const CELL = 0.1;
const PADDING = 1;
const WALL = /wall/i;
// A doorway (from a `DOOR_` hinge to the frame across) closes the room for the flood fill
const DOORWAY_MIN = 0.6;
const DOORWAY_MAX = 1.3;
const SEAL_HALF = 2;
const PROBE_HEIGHT = 1.5;
// Height where each floor's walls are tested (above the furniture, below the ceiling)
const FLOOR_PROBES = [
  { name: "ground", y: 0 + PROBE_HEIGHT },
  { name: "upper", y: 3.1 + PROBE_HEIGHT },
  { name: "cellar", y: -3 + PROBE_HEIGHT },
] as const;

const BLOCKED = -1;
const DOORWAY = -2;
const FREE = 0;

// Without shadows a point light goes through walls. Each house fragment and each point light
// look up their room in a map built from the walls (`COL_` whose name holds "wall"), and a light
// only lights its own room, plus `spill` metres past a doorway into the next one, fading out
export default class LightRooms {
  private experience: Experience;
  private materials = new Set<THREE.Material>();
  private texture: THREE.DataTexture;
  private width = 0;
  private depth = 0;
  private minX = 0;
  private minZ = 0;
  public settings = { enabled: true, spill: 1, debugView: false };
  private readonly uniforms = {
    lightRoomMap: { value: null as THREE.DataTexture | null },
    lightRoomCamera: { value: new THREE.Matrix4() },
    lightRoomGrid: { value: new THREE.Vector4() },
    lightRoomFloors: { value: new THREE.Vector2(UPPER_MIN, CELLAR_MAX) },
    lightRoomEnabled: { value: 1 },
    lightRoomDebug: { value: 0 },
    lightRoomIds: { value: new Float32Array(0) },
  };
  private pointLights: THREE.PointLight[] = [];
  private ordered: THREE.PointLight[] = [];
  private readonly lightPosition = new THREE.Vector3();
  private debugFolder: FolderApi | null = null;
  private house: House;
  private collisions: Collisions;
  public roomCount = 0;
  private readonly hinge = new THREE.Vector3();

  constructor(house: House, collisions: Collisions) {
    this.experience = new Experience();
    this.house = house;
    this.collisions = collisions;
    this.texture = this.buildMap();
    this.uniforms.lightRoomMap.value = this.texture;
    this.patchMaterials();
    this.experience.scene.traverse((object) => {
      if (object instanceof THREE.PointLight) this.pointLights.push(object);
    });
    this.uniforms.lightRoomIds.value = new Float32Array(
      this.pointLights.length
    );
    // Right before three.js gathers the lights: the camera as rendered this frame, and each
    // point light's room in the order of its uniform array
    this.experience.scene.onBeforeRender = (_renderer, _scene, camera) => {
      this.uniforms.lightRoomCamera.value.copy(camera.matrixWorld);
      this.updateLightRooms(camera);
    };
    this.setDebug();
  }

  private buildMap(): THREE.DataTexture {
    const box = new THREE.Box3();
    for (const floor of this.house.findByPrefix("FLOOR_"))
      box.expandByObject(floor);
    this.minX = box.min.x - PADDING;
    this.minZ = box.min.z - PADDING;
    this.width = Math.ceil((box.max.x + PADDING - this.minX) / CELL);
    this.depth = Math.ceil((box.max.z + PADDING - this.minZ) / CELL);
    const floorCells = this.width * this.depth;
    const data = new Uint8Array(floorCells * FLOOR_PROBES.length * 4);

    let nextRoom = 1;
    FLOOR_PROBES.forEach((probe, floorIndex) => {
      const cells = this.rasterize(probe.y);
      nextRoom = this.flood(cells, nextRoom);
      const rooms = this.dilate(cells);
      const spill = this.spill(cells, rooms);
      const offset = floorIndex * floorCells * 4;
      for (let i = 0; i < floorCells; i++) {
        data[offset + i * 4] = rooms[i];
        data[offset + i * 4 + 1] = spill.room[i];
        data[offset + i * 4 + 2] = Math.round(spill.weight[i] * 255);
        data[offset + i * 4 + 3] = 255;
      }
    });
    this.roomCount = nextRoom - 1;

    const texture = new THREE.DataTexture(
      data,
      this.width,
      this.depth * FLOOR_PROBES.length
    );
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    this.uniforms.lightRoomGrid.value.set(
      this.minX,
      this.minZ,
      1 / (this.width * CELL),
      1 / (this.depth * CELL)
    );
    return texture;
  }

  private rasterize(y: number): Int16Array {
    const cells = new Int16Array(this.width * this.depth);
    // Grown by half a cell so walls thinner than a cell still close the room
    const margin = CELL * 0.5;
    for (let z = 0; z < this.depth; z++) {
      for (let x = 0; x < this.width; x++) {
        const wx = this.minX + (x + 0.5) * CELL;
        const wz = this.minZ + (z + 0.5) * CELL;
        if (this.collisions.blocksPoint(wx, wz, y, margin, WALL))
          cells[z * this.width + x] = BLOCKED;
      }
    }
    for (const door of this.house.findByPrefix("DOOR_")) {
      door.getWorldPosition(this.hinge);
      if (Math.abs(this.hinge.y - (y - PROBE_HEIGHT)) > 1) continue;
      this.sealDoorway(cells);
    }
    return cells;
  }

  // The doorway runs from the hinge along the wall until the frame on the other side: seal it
  // (a little thicker than the wall) so the flood fill keeps the two rooms apart
  private sealDoorway(cells: Int16Array): void {
    const hx = Math.floor((this.hinge.x - this.minX) / CELL);
    const hz = Math.floor((this.hinge.z - this.minZ) / CELL);
    const maxSteps = Math.ceil(DOORWAY_MAX / CELL);
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      let step = 0;
      while (step < 3 && this.isBlocked(cells, hx + dx * step, hz + dz * step))
        step++;
      const first = step;
      while (
        step <= maxSteps &&
        !this.isBlocked(cells, hx + dx * step, hz + dz * step)
      )
        step++;
      const run = (step - first) * CELL;
      if (step > maxSteps || run < DOORWAY_MIN) continue;
      for (let s = first; s < step; s++) {
        for (let side = -SEAL_HALF; side <= SEAL_HALF; side++) {
          const x = hx + dx * s + dz * side;
          const z = hz + dz * s + dx * side;
          if (x < 0 || z < 0 || x >= this.width || z >= this.depth) continue;
          if (cells[z * this.width + x] === FREE)
            cells[z * this.width + x] = DOORWAY;
        }
      }
      return;
    }
  }

  private isBlocked(cells: Int16Array, x: number, z: number): boolean {
    if (x < 0 || z < 0 || x >= this.width || z >= this.depth) return false;
    return cells[z * this.width + x] === BLOCKED;
  }

  private flood(cells: Int16Array, firstRoom: number): number {
    let room = firstRoom;
    const queue = new Int32Array(cells.length);
    for (let start = 0; start < cells.length; start++) {
      if (cells[start] !== FREE) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      cells[start] = room;
      while (head < tail) {
        const index = queue[head++];
        const x = index % this.width;
        const z = (index - x) / this.width;
        for (const [nx, nz] of [
          [x + 1, z],
          [x - 1, z],
          [x, z + 1],
          [x, z - 1],
        ]) {
          if (nx < 0 || nz < 0 || nx >= this.width || nz >= this.depth)
            continue;
          const next = nz * this.width + nx;
          if (cells[next] !== FREE) continue;
          cells[next] = room;
          queue[tail++] = next;
        }
      }
      room = Math.min(room + 1, 255);
    }
    return room;
  }

  // Walls and doorways take the nearest room, so a wall face (or a sconce a few centimetres off
  // it) reads the room it faces
  private dilate(cells: Int16Array): Uint8Array {
    const rooms = new Uint8Array(cells.length);
    const queue = new Int32Array(cells.length);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] > 0) {
        rooms[i] = cells[i];
        queue[tail++] = i;
      }
    }
    while (head < tail) {
      const index = queue[head++];
      const x = index % this.width;
      const z = (index - x) / this.width;
      for (const [nx, nz] of [
        [x + 1, z],
        [x - 1, z],
        [x, z + 1],
        [x, z - 1],
      ]) {
        if (nx < 0 || nz < 0 || nx >= this.width || nz >= this.depth) continue;
        const next = nz * this.width + nx;
        if (rooms[next] !== 0) continue;
        rooms[next] = rooms[index];
        queue[tail++] = next;
      }
    }
    return rooms;
  }

  // Around each doorway, both rooms get the other one as a second room, with a weight that
  // fades from 1 in the doorway to 0 at `spill` metres
  private spill(
    cells: Int16Array,
    rooms: Uint8Array
  ): { room: Uint8Array; weight: Float32Array } {
    const room = new Uint8Array(cells.length);
    const weight = new Float32Array(cells.length);
    const distance = new Float32Array(cells.length);
    const queue = new Int32Array(cells.length);
    const steps = Math.ceil(this.settings.spill / CELL);
    const visited = new Uint8Array(cells.length);

    for (let start = 0; start < cells.length; start++) {
      if (cells[start] !== DOORWAY || visited[start]) continue;
      // One doorway = a connected group of doorway cells and the rooms touching it
      const group: number[] = [];
      const touching = new Set<number>();
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      while (head < tail) {
        const index = queue[head++];
        group.push(index);
        for (const next of this.neighbours(index)) {
          if (cells[next] === DOORWAY && !visited[next]) {
            visited[next] = 1;
            queue[tail++] = next;
          } else if (cells[next] > 0) touching.add(cells[next]);
        }
      }
      if (touching.size < 2) continue;

      for (const side of touching) {
        const other = [...touching].find((r) => r !== side)!;
        // Spread from the doorway into `side`, which gets `other` as its second room
        distance.fill(Infinity);
        head = 0;
        tail = 0;
        for (const index of group) {
          distance[index] = 0;
          queue[tail++] = index;
        }
        while (head < tail) {
          const index = queue[head++];
          const d = distance[index] + 1;
          if (d > steps) continue;
          for (const next of this.neighbours(index)) {
            if (cells[next] !== side || distance[next] <= d) continue;
            distance[next] = d;
            queue[tail++] = next;
            const w = 1 - d / steps;
            if (w > weight[next]) {
              weight[next] = w;
              room[next] = other;
            }
          }
        }
      }
      for (const index of group) {
        const rest = [...touching].filter((r) => r !== rooms[index]);
        room[index] = rest[0] ?? 0;
        weight[index] = 1;
      }
    }
    return { room, weight };
  }

  private neighbours(index: number): number[] {
    const x = index % this.width;
    const z = (index - x) / this.width;
    const result: number[] = [];
    if (x + 1 < this.width) result.push(index + 1);
    if (x > 0) result.push(index - 1);
    if (z + 1 < this.depth) result.push(index + this.width);
    if (z > 0) result.push(index - this.width);
    return result;
  }

  // Same order as three.js' WebGLLights: lights it renders (visible up the tree, layer seen by
  // the camera) in scene order, shadow casters first (stable sort)
  private updateLightRooms(camera: THREE.Camera): void {
    this.ordered.length = 0;
    for (const light of this.pointLights)
      if (light.castShadow && this.isRendered(light, camera))
        this.ordered.push(light);
    for (const light of this.pointLights)
      if (!light.castShadow && this.isRendered(light, camera))
        this.ordered.push(light);
    const ids = this.uniforms.lightRoomIds.value;
    for (let i = 0; i < this.ordered.length; i++) {
      this.ordered[i].getWorldPosition(this.lightPosition);
      ids[i] = this.roomAt(this.lightPosition);
    }
  }

  private isRendered(light: THREE.Object3D, camera: THREE.Camera): boolean {
    if (!light.layers.test(camera.layers)) return false;
    let object: THREE.Object3D | null = light;
    while (object) {
      if (!object.visible) return false;
      object = object.parent;
    }
    return true;
  }

  private roomAt(position: THREE.Vector3): number {
    const floor = position.y >= UPPER_MIN ? 1 : position.y < CELLAR_MAX ? 2 : 0;
    const x = Math.floor((position.x - this.minX) / CELL);
    const z = Math.floor((position.z - this.minZ) / CELL);
    if (x < 0 || z < 0 || x >= this.width || z >= this.depth) return 0;
    const data = this.texture.image.data as Uint8Array;
    return data[((floor * this.depth + z) * this.width + x) * 4];
  }

  private patchMaterials(): void {
    this.house.instance.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials = Array.isArray(object.material)
        ? object.material
        : [object.material];
      for (const material of materials) {
        if (
          material instanceof THREE.MeshStandardMaterial ||
          material instanceof THREE.MeshLambertMaterial ||
          material instanceof THREE.MeshPhongMaterial
        )
          this.materials.add(material);
      }
    });

    for (const material of this.materials) {
      const previous = material.onBeforeCompile;
      const previousKey = material.customProgramCacheKey();
      material.onBeforeCompile = (shader, renderer) => {
        previous.call(material, shader, renderer);
        this.patchShader(shader);
      };
      material.customProgramCacheKey = () => `${previousKey}|lightRooms`;
      material.needsUpdate = true;
    }
  }

  private patchShader(shader: THREE.WebGLProgramParametersWithUniforms): void {
    if (!shader.fragmentShader.includes("#include <lights_fragment_begin>"))
      return;
    Object.assign(shader.uniforms, this.uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform sampler2D lightRoomMap;
uniform mat4 lightRoomCamera;
uniform vec4 lightRoomGrid;
uniform vec2 lightRoomFloors;
uniform float lightRoomEnabled;
uniform float lightRoomDebug;
vec4 lightRoomAt( vec3 world ) {
  float floorIndex = world.y >= lightRoomFloors.x ? 1.0 : ( world.y < lightRoomFloors.y ? 2.0 : 0.0 );
  vec2 uv = ( world.xz - lightRoomGrid.xy ) * lightRoomGrid.zw;
  uv.y = ( clamp( uv.y, 0.0, 1.0 ) + floorIndex ) / ${FLOOR_PROBES.length}.0;
  return texture2D( lightRoomMap, vec2( clamp( uv.x, 0.0, 1.0 ), uv.y ) ) * 255.0;
}
#if NUM_POINT_LIGHTS > 0
uniform float lightRoomIds[ NUM_POINT_LIGHTS ];
#endif
float lightRoomFactor( vec4 fragmentRoom, float lightRoom ) {
  if ( lightRoomEnabled < 0.5 ) return 1.0;
  if ( lightRoom < 0.5 || fragmentRoom.r < 0.5 || abs( lightRoom - fragmentRoom.r ) < 0.5 ) return 1.0;
  return abs( lightRoom - fragmentRoom.g ) < 0.5 ? fragmentRoom.b / 255.0 : 0.0;
}`
      )
      .replace(
        "#include <lights_fragment_begin>",
        `vec3 lightRoomWorld = ( lightRoomCamera * vec4( - vViewPosition, 1.0 ) ).xyz;
vec3 lightRoomNormal = normalize( mat3( lightRoomCamera ) * normal );
vec4 lightRoomFragment = lightRoomAt( lightRoomWorld + lightRoomNormal * 0.1 );
#include <lights_fragment_begin>`.replace(
          "#include <lights_fragment_begin>",
          THREE.ShaderChunk.lights_fragment_begin.replace(
            "getPointLightInfo( pointLight, geometryPosition, directLight );",
            "getPointLightInfo( pointLight, geometryPosition, directLight );\n\t\tdirectLight.color *= lightRoomFactor( lightRoomFragment, lightRoomIds[ i ] );"
          )
        )
      )
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
if ( lightRoomDebug > 0.5 ) {
  float id = lightRoomFragment.r;
  vec3 tint = fract( sin( vec3( id * 12.9898, id * 78.233, id * 37.719 ) ) * 43758.5453 );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, tint, 0.6 );
}`
      );
  }

  private setDebug(): void {
    const ui = this.experience.debug.ui;
    if (!ui) return;
    this.debugFolder = ui.addFolder({ title: "Light rooms", expanded: false });
    this.debugFolder
      .addBinding(this.settings, "enabled", { label: "walls block light" })
      .on("change", ({ value }) => {
        this.uniforms.lightRoomEnabled.value = value ? 1 : 0;
      });
    this.debugFolder
      .addBinding(this.settings, "debugView", { label: "show rooms" })
      .on("change", ({ value }) => {
        this.uniforms.lightRoomDebug.value = value ? 1 : 0;
      });
    this.debugFolder.addBinding(this, "roomCount", { readonly: true });
  }

  public destroy(): void {
    this.experience.scene.onBeforeRender = () => {};
    this.debugFolder?.dispose();
    this.texture.dispose();
  }
}
