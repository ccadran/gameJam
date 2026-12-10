export type AudioBus = "ambience" | "sfx" | "nanny" | "scream" | "ui";

export interface SoundDefinition {
  name: string;
  files: readonly string[];
  bus: AudioBus;
  volume: number;
  loop?: boolean;
  refDistance?: number;
  rolloff?: number;
  // Linear falloff from refDistance down to silence at maxDistance (rolloff then ignored)
  maxDistance?: number;
  pitchVariation?: number;
}

const sounds = [
  {
    name: "nannyStep",
    files: [
      "/sounds/nanny/step_01.ogg",
      "/sounds/nanny/step_02.ogg",
      "/sounds/nanny/step_03.ogg",
    ],
    bus: "nanny",
    volume: 1,
    refDistance: 4,
    rolloff: 1,
    pitchVariation: 0.08,
  },
  {
    // No distance rolloff: GameAudio sets its level from the distance to the nanny
    name: "nannyHumming",
    files: ["/sounds/nanny/humming.ogg"],
    bus: "nanny",
    volume: 1,
    loop: true,
    refDistance: 1,
    rolloff: 0,
  },
  {
    name: "nannyApproach",
    files: ["/sounds/nanny/approach.ogg"],
    bus: "nanny",
    volume: 0.8,
  },
  {
    name: "nannyScream",
    files: ["/sounds/nanny/scream.ogg"],
    bus: "scream",
    volume: 1,
    refDistance: 6,
    rolloff: 0.5,
  },
  {
    name: "screamCue",
    files: ["/sounds/nanny/scream_cue.ogg"],
    bus: "ui",
    volume: 0.6,
  },
  {
    name: "houseAmbience",
    files: ["/sounds/ambience/house.ogg"],
    bus: "ambience",
    volume: 0.04,
    loop: true,
  },
  {
    name: "cellarAmbience",
    files: ["/sounds/ambience/cellar.ogg"],
    bus: "ambience",
    volume: 0.5,
    loop: true,
  },
  {
    name: "titleAmbience",
    files: ["/sounds/ambience/title.ogg"],
    bus: "ambience",
    volume: 0.6,
    loop: true,
  },
  {
    name: "fireplace",
    files: ["/sounds/ambience/fireplace.ogg"],
    bus: "ambience",
    volume: 0.8,
    loop: true,
    refDistance: 0.5,
    maxDistance: 2.5,
  },
  {
    name: "radio",
    files: ["/sounds/ambience/radio.ogg"],
    bus: "ambience",
    volume: 1.0,
    loop: true,
    refDistance: 0.5,
    maxDistance: 3,
  },
  {
    name: "clock",
    files: ["/sounds/ambience/clock.ogg"],
    bus: "ambience",
    volume: 0.8,
    loop: true,
    refDistance: 0.5,
    maxDistance: 3,
  },
  {
    name: "phone",
    files: ["/sounds/ambience/phone.ogg"],
    bus: "ambience",
    volume: 0.8,
    refDistance: 0.5,
    maxDistance: 3,
  },
  {
    name: "dollStep",
    files: [
      "/sounds/doll/step_01.ogg",
      "/sounds/doll/step_02.ogg",
      "/sounds/doll/step_03.ogg",
    ],
    bus: "sfx",
    volume: 0.6,
    pitchVariation: 0.1,
  },
  {
    name: "breathing",
    files: ["/sounds/doll/breathing.ogg"],
    bus: "sfx",
    volume: 3.0,
    loop: true,
  },
  {
    name: "gasp",
    files: ["/sounds/doll/gasp.ogg"],
    bus: "sfx",
    volume: 0.9,
  },
  {
    name: "heartbeat",
    files: ["/sounds/doll/heartbeat.ogg"],
    bus: "sfx",
    volume: 1.5,
    loop: true,
  },
  {
    name: "anxiousThoughts",
    files: ["/sounds/doll/anxious_thoughts.ogg"],
    bus: "sfx",
    volume: 0.8,
    pitchVariation: 0.15,
  },
  {
    name: "crying",
    files: ["/sounds/doll/crying.ogg"],
    bus: "sfx",
    volume: 1,
    loop: true,
  },
  {
    name: "panicBreathing",
    files: ["/sounds/doll/panic_breathing.ogg"],
    bus: "sfx",
    volume: 1,
    loop: true,
  },
  {
    name: "tinnitusLoop",
    files: ["/sounds/doll/tinnitus_loop.ogg"],
    bus: "sfx",
    volume: 0.15,
    loop: true,
  },
  {
    name: "keyPickup",
    files: ["/sounds/items/key_pickup.ogg"],
    bus: "sfx",
    volume: 0.7,
  },
  {
    name: "padlock",
    files: ["/sounds/items/padlock.ogg"],
    bus: "sfx",
    volume: 0.8,
  },
  {
    name: "doorOpen",
    files: ["/sounds/doors/open.ogg"],
    bus: "sfx",
    volume: 0.8,
    refDistance: 1.5,
    pitchVariation: 0.1,
  },
  {
    name: "doorClose",
    files: ["/sounds/doors/close.ogg"],
    bus: "sfx",
    volume: 0.9,
    refDistance: 1.5,
    pitchVariation: 0.1,
  },
  {
    name: "doorUnlock",
    files: ["/sounds/doors/unlock.ogg"],
    bus: "sfx",
    volume: 0.8,
    refDistance: 1.5,
  },
  {
    name: "doorLocked",
    files: ["/sounds/doors/locked.ogg"],
    bus: "sfx",
    volume: 0.8,
    refDistance: 1.5,
  },
  {
    name: "capture",
    files: ["/sounds/game/capture.ogg"],
    bus: "ui",
    volume: 1,
  },
  {
    name: "wakeUp",
    files: ["/sounds/game/wake_up.ogg"],
    bus: "ui",
    volume: 0.7,
  },
  {
    name: "victory",
    files: ["/sounds/game/victory.ogg"],
    bus: "ui",
    volume: 0.8,
  },
] as const satisfies readonly SoundDefinition[];

export type SoundName = (typeof sounds)[number]["name"];

export default sounds;
