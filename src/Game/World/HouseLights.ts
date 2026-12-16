import * as THREE from "three";
import Experience from "../../Experience/Experience";
import type House from "./House";
import type { FolderApi } from "tweakpane";

export type HouseLight = {
  id: string;
  instance: THREE.PointLight;
  intensity: number;
  flicker: boolean;
  flickerFactor: number;
  nextFlickerIn: number;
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
  };
  private debugFolder: FolderApi | null = null;

  constructor(house: House, ambientLight: THREE.AmbientLight) {
    this.experience = new Experience();
    this.house = house;
    this.ambientLight = ambientLight;

    this.setLights();
    this.setShadowReceivers();
    this.setDebug();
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
      });
    }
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
  }

  public destroy(): void {
    this.debugFolder?.dispose();
    for (const light of this.lights) {
      light.instance.removeFromParent();
      light.instance.dispose();
    }
    this.lights = [];
  }
}
