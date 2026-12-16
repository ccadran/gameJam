import * as THREE from "three";
import type { FolderApi } from "tweakpane";
import type Door from "../Interactables/Door";
import type Doors from "../Interactables/Doors";
import type Collisions from "../World/Collisions";
import type House from "../World/House";

const OPEN_CUTOFF = 20000;
const MIN_CUTOFF = 150;
const MAX_ROUTE_DISTANCE = 12;
const ROUTE_FADE_DISTANCE = 5;
const ROOM_LEAK = 0.18;
const ROOM_LEAK_CUTOFF = 950;
const MIX_RESPONSE = 4;
const MAX_DETOUR = 4;
const DETOUR_FADE_DISTANCE = 1;
const ROUTE_CANDIDATES = 2;
const FLOOR_LEAK = 0.13;
const FLOOR_CUTOFF = 600;
const STAIR_CUTOFF = 6500;

const MATERIALS = ["none", "wood", "plaster", "masonry"] as const;
type Material = (typeof MATERIALS)[number];

interface Profile {
  volume: number;
  cutoff: number;
  hearing: number;
}

interface Portal {
  door: Door;
  center: THREE.Vector3;
  distance: number;
}

export default class AcousticOcclusion {
  public readonly settings = { mix: true, hearing: true, updatesPerSecond: 10 };
  public readonly result = {
    volume: 1,
    cutoff: OPEN_CUTOFF,
    hearing: 1,
    doorway: "",
  };
  public readonly audible = {
    stepGain: 1,
    songGain: 1,
    cutoff: OPEN_CUTOFF,
    screamCutoff: OPEN_CUTOFF,
  };
  private readonly nannyMix = {
    stepVolume: 1,
    stepHalfDistance: 4,
    songVolume: 2,
    songHalfDistance: 8,
  };
  private transmission = 1;
  private readonly route = new THREE.Vector3();
  private readonly songRoute = new THREE.Vector3();
  private readonly source = new THREE.Vector3();
  private readonly listener = new THREE.Vector3();
  private readonly panningOffset = new THREE.Vector3();
  private routeBlend = 0;
  private floorBlend = 0;
  private screamCutoff = OPEN_CUTOFF;
  private readonly stairs: {
    lower: THREE.Vector3;
    upper: THREE.Vector3;
  } | null;
  private readonly profiles: Record<Material, Profile> = {
    none: { volume: 1, cutoff: OPEN_CUTOFF, hearing: 1 },
    wood: { volume: 0.52, cutoff: 2100, hearing: 0.65 },
    plaster: { volume: 0.38, cutoff: 1300, hearing: 0.52 },
    masonry: { volume: 0.2, cutoff: 600, hearing: 0.35 },
  };
  private readonly materials = new Map<
    THREE.Object3D,
    { material: Material; door: Door | null }
  >();
  private readonly collisions: Collisions;
  private readonly portals: Portal[] = [];
  private readonly trace = {
    volume: 1,
    cutoff: OPEN_CUTOFF,
    hearing: 1,
    blocked: false,
  };
  private allowDoorLeak = false;
  private readonly applyObstacle = (object: THREE.Object3D): void => {
    const obstacle = this.materials.get(object);
    if (!obstacle || obstacle.material === "none") return;
    const profile = this.profiles[obstacle.material];
    const door = obstacle.door;
    const leak =
      this.allowDoorLeak && door?.isCrossedBy(this.listener, this.source)
        ? Math.sin(door.acousticOpening * Math.PI * 0.5)
        : 0;
    this.trace.volume *= THREE.MathUtils.lerp(profile.volume, 1, leak);
    this.trace.cutoff *= (profile.cutoff / OPEN_CUTOFF) ** (1 - leak);
    this.trace.hearing *= THREE.MathUtils.lerp(profile.hearing, 1, leak);
    this.trace.blocked = true;
  };
  private nextIn = 0;

  constructor(collisions: Collisions, house: House, doors: Doors) {
    this.collisions = collisions;
    const [lower] = house.findByPrefix("ACOUSTIC_stairsLower");
    const [upper] = house.findByPrefix("ACOUSTIC_stairsUpper");
    this.stairs =
      lower && upper
        ? {
            lower: lower.getWorldPosition(new THREE.Vector3()),
            upper: upper.getWorldPosition(new THREE.Vector3()),
          }
        : null;
    for (const object of house.findByPrefix("COL_")) {
      const authored = object.userData.acousticMaterial as Material;
      const material = MATERIALS.includes(authored)
        ? authored
        : object.name.startsWith("COL_door_") || object.name === "COL_trapdoor"
          ? "wood"
          : object.name.startsWith("COL_wall_")
            ? "masonry"
            : "none";
      this.materials.set(object, { material, door: null });
    }
    for (const door of doors.doors) {
      const obstacle = door.collider && this.materials.get(door.collider);
      if (obstacle) obstacle.door = door;
      const center = new THREE.Vector3();
      door.getDoorwayCenter(center);
      this.portals.push({ door, center, distance: Infinity });
    }
  }

  public setDebug(
    panel: FolderApi,
    playNannyStep: () => void,
    releaseDoorOverride?: () => void
  ): void {
    for (const key of ["mix", "hearing", "updatesPerSecond"] as const) {
      const binding =
        key === "updatesPerSecond"
          ? panel.addBinding(this.settings, key, {
              min: 2,
              max: 30,
              step: 1,
            })
          : panel.addBinding(this.settings, key);
      binding.on("change", () => this.reset());
    }

    panel.addButton({ title: "Play nanny step" }).on("click", playNannyStep);
    panel.addBinding(this.result, "volume", {
      readonly: true,
      label: "Transmission",
    });
    const mix = panel.addFolder({ title: "Nanny mix" });
    mix.addBinding(this.nannyMix, "stepVolume", {
      label: "Footsteps volume",
      min: 0,
      max: 2,
      step: 0.05,
    });
    mix.addBinding(this.nannyMix, "stepHalfDistance", {
      label: "Footsteps half-volume (m)",
      min: 1,
      max: 20,
      step: 0.5,
    });
    mix.addBinding(this.nannyMix, "songVolume", {
      label: "Song volume",
      min: 0,
      max: 2,
      step: 0.05,
    });
    mix.addBinding(this.nannyMix, "songHalfDistance", {
      label: "Song half-volume (m)",
      min: 1,
      max: 20,
      step: 0.5,
    });
    panel.addBinding(this.audible, "cutoff", {
      readonly: true,
      label: "Cutoff (Hz)",
    });
    panel.addBinding(this.result, "hearing", {
      readonly: true,
      label: "Hearing range factor",
    });
    panel.addBinding(this.result, "doorway", {
      readonly: true,
      label: "Sound route",
    });

    const materials = panel.addFolder({
      title: "Materials",
      expanded: false,
    });
    for (const material of MATERIALS) {
      if (material === "none") continue;
      const profile = this.profiles[material];
      const folder = materials.addFolder({ title: material, expanded: false });
      folder
        .addBinding(profile, "volume", { min: 0, max: 1 })
        .on("change", () => this.reset());
      folder
        .addBinding(profile, "cutoff", {
          min: MIN_CUTOFF,
          max: OPEN_CUTOFF,
          step: 10,
        })
        .on("change", () => this.reset());
      folder
        .addBinding(profile, "hearing", { min: 0, max: 1 })
        .on("change", () => this.reset());
    }

    const obstacles = panel.addFolder({
      title: "Obstacles",
      expanded: false,
    });
    const options = Object.fromEntries(
      MATERIALS.map((material) => [material, material])
    );
    for (const [object, settings] of this.materials) {
      obstacles
        .addBinding(settings, "material", { label: object.name, options })
        .on("change", () => this.reset());
    }

    if (this.portals.length > 0) {
      const doorControls = panel.addFolder({
        title: "Doors",
        expanded: false,
      });
      const selection = { door: 0 };
      doorControls.addBinding(selection, "door", {
        label: "Door",
        options: Object.fromEntries(
          this.portals.map(({ door }, index) => [door.id, index])
        ),
      });
      doorControls.addButton({ title: "Open door" }).on("click", () => {
        releaseDoorOverride?.();
        this.portals[selection.door].door.open();
        this.reset();
      });
      doorControls.addButton({ title: "Close door" }).on("click", () => {
        releaseDoorOverride?.();
        this.portals[selection.door].door.close();
        this.reset();
      });
    }
  }

  public reset(): void {
    this.nextIn = 0;
  }

  public update(
    delta: number,
    player: THREE.Vector3,
    playerHeight: number,
    nanny: THREE.Vector3,
    nannyHeight: number
  ): void {
    if (this.settings.mix || this.settings.hearing) {
      this.nextIn -= delta;
      if (this.nextIn <= 0) {
        this.nextIn = Math.max(
          0,
          this.nextIn + 1 / this.settings.updatesPerSecond
        );
        this.samplePositions(player, playerHeight, nanny, nannyHeight);
      }
    }

    // Distance follows the real source even when the panner points through a door.
    const distance = Math.hypot(
      player.x - nanny.x,
      player.y + playerHeight - nanny.y - nannyHeight,
      player.z - nanny.z
    );
    const volume = this.settings.mix
      ? THREE.MathUtils.lerp(ROOM_LEAK, 1, this.result.volume)
      : 1;
    const cutoff = this.settings.mix
      ? Math.max(
          THREE.MathUtils.lerp(ROOM_LEAK_CUTOFF, FLOOR_CUTOFF, this.floorBlend),
          this.result.cutoff
        )
      : OPEN_CUTOFF;

    this.transmission = THREE.MathUtils.damp(
      this.transmission,
      volume,
      MIX_RESPONSE,
      delta
    );
    const mix = this.nannyMix;
    this.audible.stepGain =
      (this.transmission * mix.stepVolume) /
      (1 + (distance / mix.stepHalfDistance) ** 1.25);
    this.audible.songGain =
      (this.transmission * mix.songVolume) /
      (1 + (distance / mix.songHalfDistance) ** 1.25);
    this.audible.cutoff = THREE.MathUtils.damp(
      this.audible.cutoff,
      cutoff,
      MIX_RESPONSE,
      delta
    );
    this.audible.screamCutoff = THREE.MathUtils.damp(
      this.audible.screamCutoff,
      this.settings.mix
        ? Math.max(ROOM_LEAK_CUTOFF, this.screamCutoff)
        : OPEN_CUTOFF,
      MIX_RESPONSE,
      delta
    );
  }

  private samplePositions(
    player: THREE.Vector3,
    playerHeight: number,
    nanny: THREE.Vector3,
    nannyHeight: number
  ): void {
    const listener = this.listener.copy(player);
    listener.y += playerHeight;
    const source = this.source.copy(nanny);
    source.y += nannyHeight;
    const distance = this.sample(listener, source);
    this.panningOffset.set(0, 0, 0);
    if (
      distance <= MAX_ROUTE_DISTANCE &&
      (this.result.volume < 1 ||
        this.result.cutoff < OPEN_CUTOFF ||
        this.result.hearing < 1)
    ) {
      this.tryPortals(distance);
    }
    this.screamCutoff = this.result.cutoff;
    this.songRoute.copy(this.route);
    this.floorBlend = 0;
    this.tryStairs(player.y, nanny.y, distance);
    if (!this.result.doorway) return;

    // Preserve the source's range while panning it towards the opening.
    const horizontalDistance = Math.hypot(
      source.x - listener.x,
      source.z - listener.z
    );
    this.panningOffset
      .subVectors(this.route, listener)
      .setY(0)
      .setLength(horizontalDistance)
      .add(listener)
      .sub(source)
      .multiplyScalar(this.routeBlend);
    this.panningOffset.y = 0;
  }

  public getLocalPanningOffset(
    object: THREE.Object3D,
    target: THREE.Vector3
  ): void {
    target.set(0, 0, 0);
    if (!this.settings.mix || this.panningOffset.lengthSq() === 0) return;
    object.getWorldPosition(target).add(this.panningOffset);
    object.worldToLocal(target);
  }

  public getSongAim(listener: THREE.Vector3, target: THREE.Vector3): void {
    target.copy(listener);
    if (this.settings.mix && this.routeBlend > 0) {
      target.lerp(this.songRoute, this.routeBlend);
    }
  }

  public getStairSeparation(playerY: number, nannyY: number): number {
    if (!this.stairs || nannyY >= this.stairs.lower.y) return 0;
    const { lower, upper } = this.stairs;
    return THREE.MathUtils.smoothstep(playerY, lower.y + 0.4, upper.y - 0.75);
  }

  private tryStairs(
    playerY: number,
    nannyY: number,
    directDistance: number
  ): void {
    if (!this.stairs) return;
    const upstairs = this.getStairSeparation(playerY, nannyY);
    if (upstairs === 0) return;
    const { lower, upper } = this.stairs;
    this.floorBlend = upstairs;

    this.clearTrace();
    this.collisions.traceAcousticSegment(
      this.listener,
      upper,
      this.applyObstacle
    );
    this.collisions.traceAcousticSegment(
      lower,
      this.source,
      this.applyObstacle
    );
    const routeDistance =
      this.listener.distanceTo(upper) +
      upper.distanceTo(lower) +
      lower.distanceTo(this.source);
    const detour = Math.max(0, routeDistance - directDistance);
    const stairVolume = (0.72 * this.trace.volume) / (1 + detour / 7);
    const floorVolume = FLOOR_LEAK * this.result.volume;
    const stairBlend =
      upstairs * THREE.MathUtils.smoothstep(stairVolume, 0, 0.24);
    const floorCutoff = Math.min(this.result.cutoff, FLOOR_CUTOFF);
    const stairCutoff = Math.max(
      FLOOR_CUTOFF,
      Math.min(STAIR_CUTOFF, this.trace.cutoff)
    );

    this.result.volume = THREE.MathUtils.lerp(
      this.result.volume,
      Math.min(1, floorVolume + stairVolume),
      upstairs
    );
    this.result.cutoff = THREE.MathUtils.lerp(
      this.result.cutoff,
      floorCutoff,
      upstairs
    );
    this.result.cutoff *= (stairCutoff / floorCutoff) ** stairBlend;
    if (stairBlend > 0) {
      this.result.doorway = "stairs";
      this.route.lerp(upper, upstairs);
      this.songRoute.lerp(lower, upstairs);
      this.routeBlend = THREE.MathUtils.lerp(this.routeBlend, 1, stairBlend);
    }
  }

  private sample(listener: THREE.Vector3, source: THREE.Vector3): number {
    this.clearTrace();
    this.allowDoorLeak = true;
    this.collisions.traceAcousticSegment(listener, source, this.applyObstacle);
    this.allowDoorLeak = false;
    const distance = listener.distanceTo(source);
    this.result.volume = this.trace.volume;
    this.result.cutoff = Math.max(MIN_CUTOFF, this.trace.cutoff);
    this.result.hearing = this.trace.hearing;
    this.result.doorway = "";
    this.routeBlend = 0;
    this.route.copy(source);
    return distance;
  }

  private tryPortals(distance: number): void {
    for (const portal of this.portals) {
      const { door, center } = portal;
      portal.distance =
        door.acousticOpening > 0.05 &&
        door.isCrossedBy(this.listener, this.source)
          ? this.listener.distanceTo(center) + this.source.distanceTo(center)
          : Infinity;
    }

    const { listener, source, result } = this;
    const directVolume = result.volume;
    const directCutoff = result.cutoff;
    let bestVolume = directVolume;
    for (let index = 0; index < ROUTE_CANDIDATES; index++) {
      let nearest: Portal | null = null;
      let routeDistance = Math.min(distance + MAX_DETOUR, MAX_ROUTE_DISTANCE);
      for (const portal of this.portals) {
        if (portal.distance >= routeDistance) continue;
        nearest = portal;
        routeDistance = portal.distance;
      }
      if (!nearest) break;
      nearest.distance = Infinity;

      this.clearTrace();
      this.collisions.traceAcousticSegment(
        listener,
        nearest.center,
        this.applyObstacle
      );
      if (this.trace.blocked) continue;
      this.collisions.traceAcousticSegment(
        nearest.center,
        source,
        this.applyObstacle
      );
      if (this.trace.blocked) continue;

      const opening = nearest.door.acousticOpening;
      const transmission =
        (opening * Math.max(distance, 1)) / Math.max(routeDistance, 1);
      const portalVolume = transmission * 0.85;
      result.hearing = Math.max(result.hearing, portalVolume);
      const rangeFade =
        1 -
        THREE.MathUtils.smoothstep(
          routeDistance,
          MAX_ROUTE_DISTANCE - ROUTE_FADE_DISTANCE,
          MAX_ROUTE_DISTANCE
        );
      const detourFade =
        1 -
        THREE.MathUtils.smoothstep(
          routeDistance - distance,
          MAX_DETOUR - DETOUR_FADE_DISTANCE,
          MAX_DETOUR
        );
      const blend =
        rangeFade *
        detourFade *
        THREE.MathUtils.smoothstep(portalVolume - directVolume, 0, 0.12);
      const volume = THREE.MathUtils.lerp(directVolume, portalVolume, blend);
      if (volume <= bestVolume) continue;

      bestVolume = volume;
      this.routeBlend = blend;
      result.volume = volume;
      const portalCutoff = OPEN_CUTOFF * (0.25 + 0.65 * opening);
      result.cutoff = directCutoff * (portalCutoff / directCutoff) ** blend;
      result.doorway = nearest.door.id;
      this.route.copy(nearest.center);
    }
  }

  private clearTrace(): void {
    this.trace.volume = 1;
    this.trace.cutoff = OPEN_CUTOFF;
    this.trace.hearing = 1;
    this.trace.blocked = false;
  }
}
