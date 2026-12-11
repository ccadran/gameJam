import type { FolderApi } from "tweakpane";
import Experience from "../Experience/Experience";
import type InputSource from "./InputSource";
import type { RawInput } from "./InputState";

interface Calibration {
  rest: number;
  covered: number;
}

const BAUD_RATE = 115200;
// The Arduino speaks the Axis launcher protocol, so the same sketch works on the Mac and on the cabinet
const MESSAGE_PREFIX = "type:alternative";

// Reads P2's Arduino straight from the USB port (Chrome/Edge only), without the cabinet
export default class SerialSource implements InputSource {
  public readonly raw: RawInput = {
    move: { x: 0, y: 0 },
    look: { x: 0, y: 0 },
    grab: false,
    use: false,
    ears: 0,
    mouth: 0,
    eyes: 0,
  };

  // Last values received, as the Arduino sends them
  public readonly data = {
    oreilleDroite: 0,
    oreilleGauche: 0,
    bouche: 0,
    yeux: 0,
  };

  public bothEars = true;

  // bouche is a distance in mm, yeux a light level from 0 to 1023
  public readonly calibration: Record<"mouth" | "eyes", Calibration> = {
    mouth: { rest: 150, covered: 30 },
    eyes: { rest: 600, covered: 100 },
  };

  public status = "disconnected";
  public controller = "";

  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<string> | null = null;
  private debugFolder: FolderApi | null = null;

  constructor() {
    this.setDebug();
  }

  public static isSupported(): boolean {
    return navigator.serial !== undefined;
  }

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui) return;

    this.debugFolder = ui.addFolder({ title: "Arduino", expanded: true });
    this.debugFolder
      .addButton({ title: "connect Arduino" })
      .on("click", () => this.connect());
    this.debugFolder.addBinding(this, "status", { readonly: true });
    this.debugFolder.addBinding(this, "controller", { readonly: true });

    for (const key of Object.keys(this.data) as (keyof typeof this.data)[]) {
      this.debugFolder.addBinding(this.data, key, {
        readonly: true,
        format: (value: number) => value.toFixed(0),
      });
    }

    this.debugFolder.addBinding(this, "bothEars", { label: "both ears" });
    for (const sense of ["mouth", "eyes"] as const) {
      const folder = this.debugFolder.addFolder({ title: sense });
      folder.addBinding(this.calibration[sense], "rest", {
        min: 0,
        max: 1023,
        step: 1,
      });
      folder.addBinding(this.calibration[sense], "covered", {
        min: 0,
        max: 1023,
        step: 1,
      });
    }
  }

  private async connect(): Promise<void> {
    if (this.port || !navigator.serial) return;

    try {
      this.port = await navigator.serial.requestPort();
      await this.port.open({ baudRate: BAUD_RATE });
    } catch (error) {
      this.port = null;
      this.status = `error: ${(error as Error).message}`;
      return;
    }

    this.status = "waiting for data";
    await this.ping();
    this.read();
  }

  private async ping(): Promise<void> {
    const writer = this.port?.writable?.getWriter();
    if (!writer) return;
    await writer.write(new TextEncoder().encode("type:ping\n"));
    writer.releaseLock();
  }

  private async read(): Promise<void> {
    const readable = this.port?.readable;
    if (!readable) return;

    this.reader = readable
      .pipeThrough(
        new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>
      )
      .getReader();
    let buffer = "";

    try {
      while (true) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) this.parseLine(line.trim());
      }
    } catch (error) {
      this.status = `error: ${(error as Error).message}`;
    }

    await this.disconnect();
  }

  // "type:alternative__oreilleDroite:1__oreilleGauche:0__bouche:120__yeux:540"
  private parseLine(line: string): void {
    if (line.startsWith("type:ready")) {
      this.controller = line.split("controller:")[1] ?? "";
      return;
    }
    if (!line.startsWith(MESSAGE_PREFIX)) return;

    for (const pair of line.split("__")) {
      const [key, value] = pair.split(":");
      if (!(key in this.data)) continue;
      const number = Number(value);
      if (Number.isFinite(number)) {
        this.data[key as keyof typeof this.data] = number;
      }
    }
    this.status = "receiving";
  }

  private normalize(value: number, { rest, covered }: Calibration): number {
    if (rest === covered) return 0;
    return Math.min(Math.max((value - rest) / (covered - rest), 0), 1);
  }

  public update(): void {
    if (!this.port) return;

    const right = this.data.oreilleDroite === 1;
    const left = this.data.oreilleGauche === 1;
    this.raw.ears = Number(this.bothEars ? right && left : right || left);
    this.raw.mouth = this.normalize(this.data.bouche, this.calibration.mouth);
    this.raw.eyes = this.normalize(this.data.yeux, this.calibration.eyes);
  }

  private async disconnect(): Promise<void> {
    if (!this.status.startsWith("error")) this.status = "disconnected";
    this.controller = "";
    this.raw.ears = 0;
    this.raw.mouth = 0;
    this.raw.eyes = 0;

    const port = this.port;
    const reader = this.reader;
    this.port = null;
    this.reader = null;
    await reader?.cancel().catch(() => {});
    await port?.close().catch(() => {});
  }

  public destroy(): void {
    void this.disconnect();
    this.debugFolder?.dispose();
  }
}
