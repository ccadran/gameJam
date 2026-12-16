import type { FolderApi } from "tweakpane";
import type { RawInput } from "./InputState";

export const FACE_CONTROLLER_NAME = "controleur-visage";

type FieldValue = string | number | undefined;

// Turns the face controller's raw readings (both transports send the same
// fields) into P2's senses, without per-room calibration.
export default class FaceController {
  public readonly data = {
    oreilleDroite: 0,
    oreilleGauche: 0,
    bouche: 0,
    yeux: 0,
  };

  public readonly settings = {
    bothEars: true,
    // bouche is a distance in mm: fully covered at or below coveredMm
    mouthCoveredMm: 50,
    mouthRestMm: 150,
    // yeux is a light level (0-1023), compared to the room's own light
    eyesCoveredRatio: 0.3,
    // Fraction of the gap to the new reading closed per message (~60/s), so
    // the ambient follows the room slowly but not a hand moving in
    ambientFollow: 0.005,
  };

  public ambient = -1;
  public receiving = false;

  public ingest(fields: Record<string, FieldValue>): void {
    for (const key of Object.keys(this.data) as (keyof typeof this.data)[]) {
      const value = Number(fields[key]);
      if (fields[key] !== undefined && Number.isFinite(value)) {
        this.data[key] = value;
      }
    }
    this.receiving = true;
    this.updateAmbient();
  }

  private updateAmbient(): void {
    const light = this.data.yeux;
    if (this.ambient < 0) {
      this.ambient = light;
      return;
    }
    if (light >= this.ambient * this.settings.eyesCoveredRatio) {
      this.ambient += (light - this.ambient) * this.settings.ambientFollow;
    }
  }

  public write(raw: RawInput): void {
    if (!this.receiving) return;

    const s = this.settings;
    const right = this.data.oreilleDroite === 1;
    const left = this.data.oreilleGauche === 1;
    raw.ears = Number(s.bothEars ? right && left : right || left);

    raw.mouth = this.ramp(this.data.bouche, s.mouthRestMm, s.mouthCoveredMm);

    const coveredLight = this.ambient * s.eyesCoveredRatio;
    raw.eyes = this.ramp(this.data.yeux, this.ambient, coveredLight);
  }

  public clear(raw: RawInput): void {
    this.receiving = false;
    this.ambient = -1;
    raw.ears = 0;
    raw.mouth = 0;
    raw.eyes = 0;
  }

  // 0 at `rest`, 1 at `covered` or beyond
  private ramp(value: number, rest: number, covered: number): number {
    if (rest === covered) return 0;
    return Math.min(Math.max((value - rest) / (covered - rest), 0), 1);
  }

  public addDebug(folder: FolderApi): void {
    for (const key of Object.keys(this.data) as (keyof typeof this.data)[]) {
      folder.addBinding(this.data, key, {
        readonly: true,
        format: (value: number) => value.toFixed(0),
      });
    }
    folder.addBinding(this, "ambient", {
      label: "eyes ambient",
      readonly: true,
      format: (value: number) => value.toFixed(0),
    });

    const settings = folder.addFolder({ title: "settings", expanded: false });
    const s = this.settings;
    settings.addBinding(s, "bothEars", { label: "both ears" });
    settings.addBinding(s, "mouthCoveredMm", { min: 0, max: 500, step: 1 });
    settings.addBinding(s, "mouthRestMm", { min: 0, max: 2000, step: 1 });
    settings.addBinding(s, "eyesCoveredRatio", { min: 0, max: 1 });
    settings.addBinding(s, "ambientFollow", { min: 0, max: 0.1 });
  }
}
