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

export type LampPreset = Omit<LampSettings, "position">;

export interface LightProfile {
  version: 1;
  ambient: AmbientSettings;
  lights: Record<string, LampSettings>;
  presets: Record<string, LampPreset>;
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

function readLampPreset(
  lamp: unknown,
  fallback: LampPreset,
  name: string
): LampPreset {
  if (
    !object(lamp) ||
    !bounded(lamp.distance, DISTANCE_MAX) ||
    typeof lamp.flicker !== "boolean" ||
    typeof lamp.castShadow !== "boolean"
  ) {
    throw new Error(`Réglages incorrects pour ${name}.`);
  }
  const shadowRadius = lamp.shadowRadius ?? fallback.shadowRadius;
  const shadowIntensity = lamp.shadowIntensity ?? fallback.shadowIntensity;
  if (
    !bounded(shadowRadius, SHADOW_RADIUS_MAX) ||
    !bounded(shadowIntensity, 1)
  ) {
    throw new Error(`Réglages d’ombre incorrects pour ${name}.`);
  }
  return {
    ...readAmbient(lamp, INTENSITY_MAX),
    distance: lamp.distance,
    flicker: lamp.flicker,
    castShadow: lamp.castShadow,
    shadowRadius,
    shadowIntensity,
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
    lights[id] = {
      ...readLampPreset(lamp, defaults.lights[id], id),
      position: readPosition(
        (lamp as Record<string, unknown>).position,
        defaults.lights[id].position
      ),
    };
  }

  const presets: Record<string, LampPreset> = {};
  if (value.presets !== undefined) {
    if (!object(value.presets)) throw new Error("Types de lumière incorrects.");
    const fallback = Object.values(defaults.lights)[0];
    for (const [name, preset] of Object.entries(value.presets)) {
      presets[name] = readLampPreset(preset, fallback, `le type ${name}`);
    }
  }
  return { version: 1, ambient, lights, presets };
}
