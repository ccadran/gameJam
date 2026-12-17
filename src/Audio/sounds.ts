// body: the doll's own sounds (breath, heart, crying, thoughts), heard from inside, never muffled
export type AudioBus = "ambience" | "sfx" | "body" | "nanny" | "scream" | "ui";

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
  // 3D sounds: equal-power panning keeps a sound in both ears unless it is exactly abeam, so its
  // azimuth around the listener is multiplied by this (1 = physical) to leave the far ear sooner
  panWidth?: number;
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
    volume: 0.6,
    rolloff: 0,
    pitchVariation: 0.08,
    panWidth: 1.8,
  },
  {
    name: "nannyApproach",
    files: ["/sounds/nanny/approach.ogg"],
    bus: "nanny",
    volume: 0.48,
  },
  {
    name: "nannyScream",
    files: ["/sounds/nanny/scream.ogg"],
    bus: "scream",
    volume: 1,
    refDistance: 1,
    rolloff: 0.075,
  },
  {
    name: "nannySing",
    files: ["/sounds/nanny/sing.ogg"],
    bus: "nanny",
    volume: 0.72,
    loop: true,
    rolloff: 0,
    panWidth: 1.8,
  },
  {
    name: "screamCue",
    files: ["/sounds/nanny/scream_cue.ogg"],
    bus: "scream",
    volume: 0.6,
  },
  {
    name: "houseAmbience",
    files: ["/sounds/ambience/house.ogg"],
    bus: "ambience",
    volume: 0.15,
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
    volume: 1.2,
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
    // radio.ogg (the old radio sound) now plays in the exit corridor, see corridorRadio
    files: ["/sounds/ambience/violin.ogg"],
    bus: "ambience",
    volume: 1.0,
    loop: true,
    refDistance: 0.5,
    maxDistance: 3,
  },
  {
    // Fades in instead of the house ambience once the player walks into the exit corridor
    name: "corridorAmbience",
    files: ["/sounds/ambience/corridor.ogg"],
    bus: "ambience",
    volume: 0.26,
    loop: true,
  },
  {
    // The exit corridor's lamp, on each outage of its flicker
    name: "lampCrackle",
    files: ["/sounds/ambience/light.ogg"],
    bus: "sfx",
    volume: 0.4,
    refDistance: 2,
    pitchVariation: 0.08,
  },
  {
    // Played once from the far end of the exit corridor: the run ends with it
    name: "corridorRadio",
    files: ["/sounds/ambience/radio.ogg"],
    bus: "ambience",
    volume: 1.4,
    // Heard from the corridor's entrance, 16 m away (inverse model: half as loud at 2 × refDistance)
    refDistance: 8,
  },
  {
    name: "tv",
    files: ["/sounds/ambience/tv.ogg"],
    bus: "ambience",
    volume: 0.5,
    loop: true,
    refDistance: 0.5,
    maxDistance: 2,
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
    volume: 0.235,
    pitchVariation: 0.1,
  },
  {
    // The doll's steps on the cellar's concrete floor
    name: "dollStepCellar",
    files: [
      "/sounds/doll/cellar_step_01.ogg",
      "/sounds/doll/cellar_step_02.ogg",
      "/sounds/doll/cellar_step_03.ogg",
    ],
    bus: "sfx",
    volume: 0.235,
    pitchVariation: 0.1,
  },
  {
    // The doll's steps on the main stairs, and each rung of the cellar ladder
    name: "dollStepStairs",
    files: [
      "/sounds/doll/stairs_step_01.ogg",
      "/sounds/doll/stairs_step_02.ogg",
      "/sounds/doll/stairs_step_03.ogg",
    ],
    bus: "sfx",
    volume: 0.235,
    pitchVariation: 0.1,
  },
  {
    name: "breathing",
    files: ["/sounds/doll/breathing.ogg"],
    bus: "body",
    // About 10 dB under the racing heartbeat at full level, see GameAudio
    volume: 0.65,
    loop: true,
  },
  {
    // Replaces the normal breathing for a while after an apnea runs out and while the nanny is
    // within her kill radius
    name: "panicBreathing",
    files: ["/sounds/doll/panic_breathing.ogg"],
    bus: "body",
    volume: 0.55,
    loop: true,
  },
  {
    name: "heartbeat",
    files: ["/sounds/doll/heartbeat.ogg"],
    bus: "body",
    volume: 1.5,
    loop: true,
  },
  {
    name: "anxiousThoughts",
    files: ["/sounds/doll/anxious_thoughts.ogg"],
    bus: "body",
    volume: 0.8,
    pitchVariation: 0.15,
  },
  {
    // P2's hand covering a sense (ears, eyes or mouth)
    name: "coverWhoosh",
    files: ["/sounds/doll/whoosh.ogg"],
    bus: "body",
    volume: 0.35,
    pitchVariation: 0.08,
  },
  {
    name: "dollScream",
    files: ["/sounds/doll/scream.ogg"],
    bus: "body",
    volume: 1,
  },
  {
    name: "crying",
    files: ["/sounds/doll/crying.ogg"],
    bus: "body",
    volume: 1,
    loop: true,
  },
  {
    name: "tinnitusLoop",
    files: ["/sounds/doll/tinnitus_loop.ogg"],
    bus: "ui",
    volume: 0.15,
    loop: true,
  },
  {
    // grab or use pressed with nothing to act on
    name: "clickUi",
    files: ["/sounds/game/clickui.ogg"],
    bus: "ui",
    volume: 0.2,
  },
  {
    // Title menu: the selection moves (stick or mouse hover)
    name: "menuHover",
    files: ["/sounds/game/menu_hover.ogg"],
    bus: "ui",
    volume: 1.2,
  },
  {
    // Title menu: Play confirmed, over the fade to black
    name: "menuPlay",
    files: ["/sounds/game/menu_play.ogg"],
    bus: "ui",
    volume: 0.7,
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
    name: "victory",
    files: ["/sounds/game/victory.ogg"],
    bus: "ui",
    volume: 0.8,
  },
] as const satisfies readonly SoundDefinition[];

export type SoundName = (typeof sounds)[number]["name"];

export default sounds;
