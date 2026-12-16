export interface AmbientSettings {
  color: string;
  intensity: number;
}

export type LampPosition = [x: number, y: number, z: number];

export interface LampSettings extends AmbientSettings {
  position: LampPosition;
  distance: number;
  castShadow: boolean;
  shadowRadius: number;
  shadowIntensity: number;
  flicker: boolean;
}

export interface CeilingSettings {
  color: string;
  roughness: number;
  textureStrength: number;
}

export interface LightProfile {
  version: 1;
  ambient: AmbientSettings;
  ceiling: CeilingSettings;
  lights: Record<string, LampSettings>;
}

export const AMBIENT_MAX = 2;
export const INTENSITY_MAX = 20;
export const DISTANCE_MAX = 30;
export const SHADOW_RADIUS_MAX = 12;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function bounded(value: unknown, maximum: number): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= maximum
  );
}

function isColor(value: unknown): value is string {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
}

function readAmbient(value: unknown, maximum: number): AmbientSettings {
  if (
    !object(value) ||
    !isColor(value.color) ||
    !bounded(value.intensity, maximum)
  ) {
    throw new Error("Couleur ou intensité incorrecte.");
  }
  return { color: value.color.toLowerCase(), intensity: value.intensity };
}

function readPosition(value: unknown, fallback: LampPosition): LampPosition {
  if (value === undefined) return [...fallback];
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !value.every(
      (axis: unknown) => typeof axis === "number" && Number.isFinite(axis)
    )
  ) {
    throw new Error("La position doit contenir trois coordonnées en mètres.");
  }
  return value as LampPosition;
}

function readCeiling(
  value: unknown,
  defaults: CeilingSettings
): CeilingSettings {
  if (value === undefined) return { ...defaults };
  if (
    !object(value) ||
    !isColor(value.color) ||
    !bounded(value.roughness, 1) ||
    !bounded(value.textureStrength, 1)
  ) {
    throw new Error("Réglages du plafond incorrects.");
  }
  return {
    color: value.color.toLowerCase(),
    roughness: value.roughness,
    textureStrength: value.textureStrength,
  };
}

export function readProfile(
  text: string,
  defaults: LightProfile
): LightProfile {
  const value: unknown = JSON.parse(text);
  if (!object(value) || value.version !== 1 || !object(value.lights)) {
    throw new Error("Format JSON d’éclairage non reconnu.");
  }

  const ambient = readAmbient(value.ambient, AMBIENT_MAX);
  const lights = { ...defaults.lights };
  for (const id of Object.keys(defaults.lights)) {
    if (!Object.hasOwn(value.lights, id)) continue;
    const lamp = value.lights[id];
    if (
      !object(lamp) ||
      !bounded(lamp.distance, DISTANCE_MAX) ||
      typeof lamp.flicker !== "boolean" ||
      typeof lamp.castShadow !== "boolean"
    ) {
      throw new Error(`Réglages incorrects pour ${id}.`);
    }
    const shadowRadius = lamp.shadowRadius ?? defaults.lights[id].shadowRadius;
    const shadowIntensity =
      lamp.shadowIntensity ?? defaults.lights[id].shadowIntensity;
    if (
      !bounded(shadowRadius, SHADOW_RADIUS_MAX) ||
      !bounded(shadowIntensity, 1)
    ) {
      throw new Error(`Réglages d’ombre incorrects pour ${id}.`);
    }
    lights[id] = {
      ...readAmbient(lamp, INTENSITY_MAX),
      position: readPosition(lamp.position, defaults.lights[id].position),
      distance: lamp.distance,
      flicker: lamp.flicker,
      castShadow: lamp.castShadow,
      shadowRadius,
      shadowIntensity,
    };
  }
  return {
    version: 1,
    ambient,
    ceiling: readCeiling(value.ceiling, defaults.ceiling),
    lights,
  };
}
