import * as THREE from "three";
import Experience from "../../Experience/Experience";
import type House from "./House";
import type { FolderApi } from "tweakpane";

export type HouseLight = {
  id: string;
  // Holds the lamp's settings; only shadow casters are rendered as is, the others lend them to
  // a pooled light while they matter for the view
  instance: THREE.PointLight;
  intensity: number;
  flicker: boolean;
  flickerFactor: number;
  nextFlickerIn: number;
  muted: boolean;
};

type PoolSlot = {
  light: THREE.PointLight;
  // Index in `clusters`, -1 when free
  source: number;
  weight: number;
};

// Lamps a few centimetres apart (the two bulbs of a sconce) share one pooled light
type LampCluster = {
  members: number[];
  center: THREE.Vector3;
  room: string;
};

// Ways to pick the pooled lamps, compared in the debug ("Lights > Pool > mode")
export const POOL_MODES = {
  floor16: "camera's floor first, 16 lights",
  floor24: "camera's floor first, 24 lights",
  visibility: "line of sight, 16 lights",
} as const;
type PoolMode = keyof typeof POOL_MODES;
const POOL_SIZES: Record<PoolMode, number> = {
  floor16: 16,
  floor24: 24,
  visibility: 16,
};
const POOL_MAX = 24;
const CASTER_RADIUS = 1.5;
const CLUSTER_RADIUS = 0.6;
const TIER = 10;
const YELLOW = new THREE.Color(0xffd400);
const PEEK_OFFSETS = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

type DynamicCaster = {
  object: THREE.Object3D;
  // Animated without moving (a skinned body): counts as moving whenever it is in range
  animated: boolean;
  matrix: Float32Array;
  visible: boolean;
  moved: boolean;
  position: THREE.Vector3;
  previous: THREE.Vector3;
};

export default class HouseLights {
  private experience: Experience;
  private house: House;
  private ambientLight: THREE.AmbientLight;
  public lights: HouseLight[] = [];
  public settings = {
    flickerRate: 4,
    outageChance: 0.08,
    minFlicker: 0.05,
    shadowMapSize: 256,
    shadowBias: -0.005,
    pooling: true,
    poolMode: "floor16" as PoolMode,
    poolReach: 4,
    poolFade: 0.25,
    poolHysteresis: 1.5,
    poolViewBias: 0.5,
    poolPeek: 1.5,
    shadowReach: 4,
    staticShadows: true,
  };
  private casters: DynamicCaster[] = [];
  private shadowsDirty = true;
  private allSlots: PoolSlot[] = [];
  private pool: PoolSlot[] = [];
  private poolMode: PoolMode | null = null;
  private scores: Float32Array = new Float32Array(0);
  private ranked: number[] = [];
  private wanted: Uint8Array = new Uint8Array(0);
  private held: Uint8Array = new Uint8Array(0);
  private clusters: LampCluster[] = [];
  private swaps = 0;
  private swapsElapsed = 0;
  private readonly byScore = (a: number, b: number) =>
    this.scores[b] - this.scores[a];
  private readonly viewer = new THREE.Vector3();
  private readonly viewDirection = new THREE.Vector3();
  private readonly toLamp = new THREE.Vector3();
  private readonly colorSum = new THREE.Color();
  private readonly lampPosition = new THREE.Vector3();
  private isVisibleAt: (y: number) => boolean = () => true;
  private floorOf: (y: number) => string = () => "";
  private isClear: (from: THREE.Vector3, to: THREE.Vector3) => boolean = () =>
    true;
  private readonly peekPoint = new THREE.Vector3();
  public stats = { pooled: 0, rendered: 0, swapsPerSecond: 0 };
  private debugFolder: FolderApi | null = null;

  // Debug camera only: one dot per lamp, yellow while it has a pooled light (dimmer while it
  // fades), grey when off, red for a shadow caster
  private markers = new THREE.Group();
  private markerGeometry = new THREE.SphereGeometry(0.08, 8, 6);
  private markerWeights: Float32Array = new Float32Array(0);
  private unsubscribeDebugCamera: (() => void) | null = null;

  constructor(house: House, ambientLight: THREE.AmbientLight) {
    this.experience = new Experience();
    this.house = house;
    this.ambientLight = ambientLight;

    this.setLights();
    this.setPool();
    this.setShadowReceivers();
    this.setMarkers();
    this.setDebug();
  }

  private setMarkers(): void {
    for (const lamp of this.lights) {
      const marker = new THREE.Mesh(
        this.markerGeometry,
        new THREE.MeshBasicMaterial({ depthTest: false, transparent: true })
      );
      marker.renderOrder = 999;
      this.markers.add(marker);
      lamp.instance.getWorldPosition(marker.position);
    }
    this.markerWeights = new Float32Array(this.lights.length);
    const camera = this.experience.camera;
    this.markers.visible = camera.useDebugCamera;
    this.experience.scene.add(this.markers);
    this.unsubscribeDebugCamera = camera.on("debugCameraChange", (active) => {
      this.markers.visible = active;
    });
  }

  private updateMarkers(): void {
    this.markerWeights.fill(0);
    for (const slot of this.pool) {
      if (slot.source < 0) continue;
      for (const index of this.clusters[slot.source].members)
        this.markerWeights[index] = slot.weight;
    }
    for (let i = 0; i < this.lights.length; i++) {
      const lamp = this.lights[i];
      const marker = this.markers.children[i] as THREE.Mesh;
      const material = marker.material as THREE.MeshBasicMaterial;
      lamp.instance.getWorldPosition(marker.position);
      const unpooled = !this.settings.pooling && !lamp.muted;
      if (lamp.instance.castShadow) material.color.set(0xff2020);
      else if (unpooled || this.markerWeights[i] > 0)
        material.color
          .setRGB(0.35, 0.35, 0.35)
          .lerp(YELLOW, unpooled ? 1 : this.markerWeights[i]);
      else material.color.setRGB(0.35, 0.35, 0.35);
      material.opacity = lamp.muted ? 0.3 : 1;
    }
  }
  private setLights(): void {
    for (const marker of this.house.findByPrefix("LIGHT_")) {
      const data = marker.userData;
      const instance = new THREE.PointLight(
        data.color ?? "#ffffff",
        data.intensity ?? 1,
        data.distance ?? 0
      );
      instance.castShadow = Boolean(data.castShadow);
      const radius: unknown = data.shadowRadius;
      const intensity: unknown = data.shadowIntensity;
      if (typeof radius === "number" && Number.isFinite(radius))
        instance.shadow.radius = Math.max(0, radius);
      if (typeof intensity === "number" && Number.isFinite(intensity))
        instance.shadow.intensity = THREE.MathUtils.clamp(intensity, 0, 1);
      this.configureShadow(instance);
      marker.add(instance);

      this.lights.push({
        id: marker.name.slice("LIGHT_".length),
        instance,
        intensity: instance.intensity,
        flicker: Boolean(data.flicker),
        flickerFactor: 1,
        nextFlickerIn: 0,
        muted: false,
      });
    }
  }

  // Every point light costs every lit pixel, wherever it is: a fixed number of real lights (the
  // count is part of the shader key) take the settings of the lamps that light the view
  private setPool(): void {
    for (let i = 0; i < POOL_MAX; i++) {
      const light = new THREE.PointLight("#ffffff", 0, 1);
      light.castShadow = false;
      this.house.instance.add(light);
      this.allSlots.push({ light, source: -1, weight: 0 });
    }
    this.applyPoolMode();
    for (let i = 0; i < this.lights.length; i++) {
      const position = this.lights[i].instance.getWorldPosition(
        new THREE.Vector3()
      );
      // Same room prefix: two lamps a few centimetres apart can hang on both sides of a wall
      const room = this.lights[i].id.split("_")[0];
      const cluster = this.clusters.find(
        (c) => c.room === room && c.center.distanceTo(position) < CLUSTER_RADIUS
      );
      if (cluster) cluster.members.push(i);
      else this.clusters.push({ members: [i], center: position, room });
    }
    const count = this.clusters.length;
    this.scores = new Float32Array(count);
    this.wanted = new Uint8Array(count);
    this.held = new Uint8Array(count);
    this.ranked = this.clusters.map((_, index) => index);
  }

  // The house is static: a shadow map is only redrawn when one of these moves within its range
  public addDynamicCaster(object: THREE.Object3D, animated = false): void {
    this.casters.push({
      object,
      animated,
      matrix: new Float32Array(16),
      visible: object.visible,
      moved: true,
      position: object.getWorldPosition(new THREE.Vector3()),
      previous: new THREE.Vector3(),
    });
  }

  public invalidateShadows(): void {
    this.shadowsDirty = true;
  }

  public setVisibility(
    isVisibleAt: (y: number) => boolean,
    floorOf: (y: number) => string
  ): void {
    this.isVisibleAt = isVisibleAt;
    this.floorOf = floorOf;
  }

  // Line of sight through walls and doors, for the "visibility" pool mode
  public setOcclusion(
    isClear: (from: THREE.Vector3, to: THREE.Vector3) => boolean
  ): void {
    this.isClear = isClear;
  }

  // Unused slots are hidden: the light count changes, so every lit material recompiles once
  private applyPoolMode(): void {
    const mode = this.settings.poolMode;
    if (mode === this.poolMode) return;
    this.poolMode = mode;
    const size = POOL_SIZES[mode];
    this.pool = this.allSlots.slice(0, size);
    this.allSlots.forEach((slot, index) => {
      slot.light.visible = index < size;
      if (index >= size) {
        slot.source = -1;
        slot.weight = 0;
        slot.light.intensity = 0;
      }
    });
  }

  public setDistance(light: HouseLight, distance: number): void {
    light.instance.distance = distance;
    const camera = light.instance.shadow.camera;
    camera.far = distance || 10;
    camera.updateProjectionMatrix();
  }

  private configureShadow(light: THREE.PointLight): void {
    const shadow = light.shadow;
    shadow.mapSize.setScalar(this.settings.shadowMapSize);
    shadow.bias = this.settings.shadowBias;
    shadow.camera.near = 0.1;
    shadow.camera.far = light.distance || 10;
    shadow.map?.dispose();
    shadow.map = null;
  }

  // Shadow flags are per mesh: without them the casting lights render nothing
  private setShadowReceivers(): void {
    this.house.instance.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      // A decal is a transparent quad: as a caster it would shadow its whole rectangle
      child.castShadow = !child.name.startsWith("DECAL_");
      child.receiveShadow = true;
    });
  }

  public update(): void {
    const delta = this.experience.time.delta;
    const s = this.settings;

    for (const light of this.lights) {
      if (light.flicker) {
        light.nextFlickerIn -= delta;
        if (light.nextFlickerIn <= 0) {
          const outage = Math.random() < s.outageChance;
          light.flickerFactor = outage
            ? s.minFlicker
            : 0.75 + Math.random() * 0.25;
          light.nextFlickerIn =
            (outage ? 0.05 + Math.random() * 0.15 : Math.random()) /
            s.flickerRate;
        }
      } else {
        light.flickerFactor = 1;
      }
      light.instance.intensity = light.intensity * light.flickerFactor;
    }
  }

  public updateView(snap = false): void {
    // Always the doll's view: the debug camera shows what she gets in game
    const camera = this.experience.camera.instance;
    camera.getWorldPosition(this.viewer);
    camera.getWorldDirection(this.viewDirection);
    const s = this.settings;
    const step = snap
      ? 1
      : this.experience.time.delta / Math.max(s.poolFade, 0.001);
    let pooled = 0;
    this.applyPoolMode();
    this.updateCasters();

    for (const lamp of this.lights) {
      const instance = lamp.instance;
      instance.visible = !(s.pooling && !instance.castShadow) && !lamp.muted;
      if (!instance.castShadow) continue;
      instance.getWorldPosition(this.lampPosition);
      this.updateShadow(instance, this.isVisibleAt(this.lampPosition.y));
    }

    this.held.fill(0);
    for (const slot of this.pool)
      if (slot.source >= 0) this.held[slot.source] = 1;

    for (let c = 0; c < this.clusters.length; c++) {
      this.wanted[c] = 0;
      this.scores[c] = 0;
      if (!s.pooling) continue;
      let intensity = 0;
      let distance = 0;
      for (const index of this.clusters[c].members) {
        const lamp = this.lights[index];
        if (lamp.instance.castShadow || lamp.muted) continue;
        intensity += lamp.intensity;
        distance = Math.max(distance, lamp.instance.distance || 20);
      }
      if (intensity <= 0) continue;
      pooled++;
      const center = this.clusterCenter(c);
      // Lamps on hidden floors stay candidates: without shadows their light goes through floors
      const range = distance + s.poolReach;
      this.toLamp.subVectors(center, this.viewer);
      const d = this.toLamp.length();
      if (d >= range) continue;
      const x = d / range;
      // Mostly distance: a score that followed the gaze would swap lamps whenever the head turns
      const facing =
        d > 0 ? Math.max(0, this.toLamp.dot(this.viewDirection) / d) : 1;
      // A lamp keeps its light until another clearly outranks it, so close scores don't flip-flop
      const hold = this.held[c] ? s.poolHysteresis : 1;
      const score =
        (intensity *
          (1 - x * x * x * x) ** 2 *
          (1 + s.poolViewBias * facing) *
          hold) /
        Math.max(1, d * d);
      // Every lamp of the camera's floor gets a slot (no floor has more than 14 clusters):
      // guessing which ones light the view made lamps pop on in plain sight. The other floors on
      // screen (seen up or down the stairs) share the slots left
      const tier =
        s.poolMode === "visibility"
          ? this.canSee(center)
            ? 2
            : 0
          : this.floorOf(center.y) === this.floorOf(this.viewer.y)
            ? 2
            : this.isVisibleAt(center.y)
              ? 1
              : 0;
      this.scores[c] = tier * TIER + score;
    }

    this.ranked.sort(this.byScore);
    const count = Math.min(this.pool.length, this.ranked.length);
    for (let r = 0; r < count; r++) {
      const index = this.ranked[r];
      if (this.scores[index] > 0) this.wanted[index] = 1;
    }

    for (const slot of this.pool) {
      if (slot.source >= 0 && this.wanted[slot.source]) {
        this.wanted[slot.source] = 2;
        slot.weight = Math.min(1, slot.weight + step);
      } else {
        slot.weight = Math.max(0, slot.weight - step);
        if (slot.weight === 0) slot.source = -1;
      }
    }
    for (let c = 0; c < this.clusters.length; c++) {
      if (this.wanted[c] !== 1) continue;
      // A free slot, else the dimmest one fading out: waiting for it to go dark first would light
      // the new lamp half a second late, in plain view
      let target: PoolSlot | null = null;
      for (const slot of this.pool) {
        if (slot.source === -1) {
          target = slot;
          break;
        }
        if (this.wanted[slot.source]) continue;
        if (!target || slot.weight < target.weight) target = slot;
      }
      if (!target) continue;
      target.source = c;
      target.weight = step;
      if (!snap) this.swaps++;
    }

    let rendered = 0;
    for (const slot of this.pool) {
      if (slot.source < 0 || !this.applyCluster(slot)) {
        slot.light.intensity = 0;
        continue;
      }
      rendered++;
    }
    this.stats.pooled = pooled;
    this.stats.rendered = rendered;
    this.swapsElapsed += this.experience.time.delta;
    if (this.swapsElapsed >= 1) {
      this.stats.swapsPerSecond = this.swaps / this.swapsElapsed;
      this.swaps = 0;
      this.swapsElapsed = 0;
    }
    this.shadowsDirty = false;
    if (this.markers.visible) this.updateMarkers();
  }

  // Intensity-weighted centre of the lit members (the editor can move lamps)
  private clusterCenter(c: number): THREE.Vector3 {
    const center = this.clusters[c].center.set(0, 0, 0);
    let total = 0;
    for (const index of this.clusters[c].members) {
      const lamp = this.lights[index];
      if (lamp.instance.castShadow || lamp.muted) continue;
      lamp.instance.getWorldPosition(this.lampPosition);
      center.addScaledVector(this.lampPosition, lamp.intensity);
      total += lamp.intensity;
    }
    return total > 0 ? center.divideScalar(total) : center;
  }

  // The lamp itself, or a point around it in its own room: its light reaches the view first
  private canSee(center: THREE.Vector3): boolean {
    const peek = this.settings.poolPeek;
    for (const [x, z] of PEEK_OFFSETS) {
      this.peekPoint.set(center.x + x * peek, center.y, center.z + z * peek);
      if ((x !== 0 || z !== 0) && !this.isClear(center, this.peekPoint))
        continue;
      if (this.isClear(this.viewer, this.peekPoint)) return true;
    }
    return false;
  }

  private applyCluster(slot: PoolSlot): boolean {
    let intensity = 0;
    let distance = 0;
    let decay = 2;
    this.colorSum.setRGB(0, 0, 0);
    for (const index of this.clusters[slot.source].members) {
      const lamp = this.lights[index];
      const source = lamp.instance;
      if (source.castShadow || lamp.muted || source.intensity <= 0) continue;
      this.colorSum.r += source.color.r * source.intensity;
      this.colorSum.g += source.color.g * source.intensity;
      this.colorSum.b += source.color.b * source.intensity;
      intensity += source.intensity;
      distance = Math.max(distance, source.distance);
      decay = source.decay;
    }
    if (intensity <= 0) return false;
    const light = slot.light;
    light.position.copy(this.clusterCenter(slot.source));
    this.house.instance.worldToLocal(light.position);
    light.color.copy(this.colorSum).multiplyScalar(1 / intensity);
    light.distance = distance;
    light.decay = decay;
    light.intensity = intensity * slot.weight;
    return true;
  }

  // A shadow map renders the scene 6 times: redraw it only when it can change (a caster moved in
  // range, or the lamp's floor comes back into view), and only while the view can see its effect
  private updateShadow(light: THREE.PointLight, visibleFloor: boolean): void {
    const shadow = light.shadow;
    if (!this.settings.staticShadows) {
      shadow.autoUpdate = true;
      return;
    }
    if (shadow.autoUpdate) {
      shadow.autoUpdate = false;
      shadow.needsUpdate = true;
    }
    const reach = (light.distance || 10) + this.settings.shadowReach;
    const watched =
      visibleFloor &&
      this.lampPosition.distanceToSquared(this.viewer) < reach * reach;
    if (!watched) {
      light.userData.shadowStale = true;
      return;
    }
    if (
      this.shadowsDirty ||
      light.userData.shadowStale ||
      this.castersMoved(light)
    ) {
      shadow.needsUpdate = true;
      light.userData.shadowStale = false;
    }
  }

  private updateCasters(): void {
    for (const caster of this.casters) {
      const object = caster.object;
      const elements = object.matrixWorld.elements;
      let changed = caster.visible !== object.visible;
      for (let i = 0; i < 16 && !changed; i++) {
        changed = caster.matrix[i] !== elements[i];
      }
      caster.matrix.set(elements);
      caster.visible = object.visible;
      caster.previous.copy(caster.position);
      object.getWorldPosition(caster.position);
      caster.moved = changed || caster.animated;
    }
  }

  private castersMoved(light: THREE.PointLight): boolean {
    const range = (light.distance || 10) + CASTER_RADIUS;
    const range2 = range * range;
    for (const caster of this.casters) {
      if (!caster.moved) continue;
      if (
        caster.position.distanceToSquared(this.lampPosition) < range2 ||
        caster.previous.distanceToSquared(this.lampPosition) < range2
      ) {
        return true;
      }
    }
    return false;
  }

  private setDebug(): void {
    const ui = this.experience.debug.ui;
    if (!ui) return;

    this.debugFolder = ui.addFolder({ title: "Lights", expanded: false });
    this.debugFolder.addBinding(this.ambientLight, "intensity", {
      label: "ambient",
      min: 0,
      max: 2,
    });
    this.debugFolder.addBinding(this.ambientLight, "color", {
      label: "ambient color",
      color: { type: "float" },
    });

    const flicker = this.debugFolder.addFolder({ title: "Flicker" });
    flicker.addBinding(this.settings, "flickerRate", { min: 0.5, max: 30 });
    flicker.addBinding(this.settings, "outageChance", { min: 0, max: 1 });
    flicker.addBinding(this.settings, "minFlicker", { min: 0, max: 1 });

    const pool = this.debugFolder.addFolder({ title: "Pool", expanded: false });
    pool.addBinding(this.settings, "pooling");
    pool.addBinding(this.settings, "poolMode", {
      label: "mode",
      options: Object.fromEntries(
        Object.entries(POOL_MODES).map(([mode, label]) => [label, mode])
      ),
    });
    pool.addBinding(this.settings, "poolReach", { min: 0, max: 15 });
    pool.addBinding(this.settings, "poolFade", { min: 0, max: 2 });
    pool.addBinding(this.settings, "poolHysteresis", { min: 1, max: 4 });
    pool.addBinding(this.settings, "poolViewBias", { min: 0, max: 3 });
    pool.addBinding(this.settings, "poolPeek", { min: 0, max: 4 });
    pool.addBinding(this.settings, "shadowReach", { min: 0, max: 30 });
    pool.addBinding(this.settings, "staticShadows");
    pool.addBinding(this.stats, "pooled", { readonly: true });
    pool.addBinding(this.stats, "rendered", { readonly: true });
    pool.addBinding(this.stats, "swapsPerSecond", {
      readonly: true,
      format: (v: number) => v.toFixed(1),
    });

    const shadows = this.debugFolder.addFolder({ title: "Shadows" });
    shadows
      .addBinding(this.settings, "shadowMapSize", {
        options: { 128: 128, 256: 256, 512: 512, 1024: 1024 },
      })
      .on("change", () => this.reconfigureShadows());
    shadows
      .addBinding(this.settings, "shadowBias", { min: -0.05, max: 0.05 })
      .on("change", () => this.reconfigureShadows());

    for (const light of this.lights) {
      const folder = this.debugFolder.addFolder({
        title: light.id,
        expanded: false,
      });
      folder.addBinding(light, "intensity", { min: 0, max: 20 });
      folder.addBinding(light.instance, "color", { color: { type: "float" } });
      folder
        .addBinding(light.instance, "distance", { min: 0, max: 20 })
        .on("change", () => this.configureShadow(light.instance));
      folder.addBinding(light, "flicker");
      // Changing the shadow-casting light count recompiles every lit material
      folder.addBinding(light.instance, "castShadow");
    }
  }

  private reconfigureShadows(): void {
    for (const light of this.lights) this.configureShadow(light.instance);
    this.invalidateShadows();
  }

  public destroy(): void {
    this.debugFolder?.dispose();
    this.unsubscribeDebugCamera?.();
    this.markers.removeFromParent();
    for (const marker of this.markers.children)
      ((marker as THREE.Mesh).material as THREE.Material).dispose();
    this.markerGeometry.dispose();
    for (const light of this.lights) {
      light.instance.removeFromParent();
      light.instance.dispose();
    }
    for (const slot of this.allSlots) {
      slot.light.removeFromParent();
      slot.light.dispose();
    }
    this.lights = [];
    this.allSlots = [];
    this.pool = [];
  }
}
