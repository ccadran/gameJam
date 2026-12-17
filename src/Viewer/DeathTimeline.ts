import type DeathCameraTrack from "../Game/Sequences/DeathCameraTrack";
import type { CameraKey } from "../Game/Sequences/DeathCameraTrack";

const PAD = 14;
const HEIGHT = 150;
const ANALYSIS_Y = 22;
const ANALYSIS_H = 12;
const KEY_Y = 118;
const KEY_SIZE = 7;
const CURVE_TOP = 50;
const CURVE_BOTTOM = 106;

export type Clearance = 0 | 1 | 2;

export interface TimelineCurve {
  label: string;
  color: string;
  values: Float32Array;
  min: number;
  max: number;
}

interface Callbacks {
  getTime: () => number;
  setTime: (time: number) => void;
  onSelect: (key: CameraKey | null) => void;
  onChange: () => void;
}

// Timeline strip of the death playground: scrub the clip, move camera
// keyframes, and read where the camera is too close to or inside her body.
export default class DeathTimeline {
  public duration = 1;
  public grabTime = 0;
  public pullDuration = 0;
  public selected: CameraKey | null = null;
  // One value per sampled frame: 0 clear, 1 too close, 2 inside her
  public clearance: Uint8Array | null = null;
  public curves: TimelineCurve[] = [];
  // One value per sampled frame: 1 where a hand is in the camera view
  public handsInView: Uint8Array | null = null;
  public frameRate = 30;

  private canvas = document.createElement("canvas");
  private context: CanvasRenderingContext2D;
  private dragging: "scrub" | CameraKey | null = null;

  private container: HTMLElement;
  private track: DeathCameraTrack;
  private callbacks: Callbacks;

  constructor(
    container: HTMLElement,
    track: DeathCameraTrack,
    callbacks: Callbacks
  ) {
    this.container = container;
    this.track = track;
    this.callbacks = callbacks;
    this.context = this.canvas.getContext("2d") as CanvasRenderingContext2D;
    this.canvas.style.width = "100%";
    this.canvas.style.height = `${HEIGHT}px`;
    this.canvas.style.display = "block";
    this.canvas.style.touchAction = "none";
    container.appendChild(this.canvas);

    this.canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    this.canvas.addEventListener("pointermove", (e) => this.onMove(e));
    this.canvas.addEventListener("pointerup", () => (this.dragging = null));
    this.canvas.addEventListener("dblclick", (e) => this.onDoubleClick(e));
    window.addEventListener("keydown", (e) => this.onKey(e));
  }

  public select(key: CameraKey | null): void {
    this.selected = key;
    this.callbacks.onSelect(key);
  }

  public draw(): void {
    const dpr = Math.min(window.devicePixelRatio, 2);
    const width = this.container.clientWidth;
    if (this.canvas.width !== Math.round(width * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = HEIGHT * dpr;
    }
    const c = this.context;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, width, HEIGHT);
    c.fillStyle = "#1c1c22";
    c.fillRect(0, 0, width, HEIGHT);

    this.drawGrab(c, width);
    this.drawTicks(c, width);
    this.drawClearance(c, width);
    this.drawCurves(c, width);
    this.drawKeys(c, width);

    const x = this.timeToX(this.callbacks.getTime(), width);
    c.strokeStyle = "#ffffff";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, HEIGHT);
    c.stroke();
  }

  private timeToX(time: number, width: number): number {
    return PAD + (time / this.duration) * (width - PAD * 2);
  }

  private xToTime(x: number): number {
    const width = this.container.clientWidth;
    const t = ((x - PAD) / (width - PAD * 2)) * this.duration;
    return Math.min(this.duration, Math.max(0, t));
  }

  private drawGrab(c: CanvasRenderingContext2D, width: number): void {
    const a = this.timeToX(this.grabTime, width);
    const b = this.timeToX(this.grabTime + this.pullDuration, width);
    c.fillStyle = "rgba(80,140,255,0.25)";
    c.fillRect(a, 0, Math.max(2, b - a), HEIGHT);
    c.fillStyle = "#8ab4ff";
    c.font = "10px monospace";
    c.fillText("grab", a + 3, 10);
  }

  private drawTicks(c: CanvasRenderingContext2D, width: number): void {
    c.font = "10px monospace";
    c.fillStyle = "#888";
    c.strokeStyle = "#333";
    for (let t = 0; t <= this.duration; t += 0.5) {
      const x = this.timeToX(t, width);
      c.beginPath();
      c.moveTo(x, ANALYSIS_Y + ANALYSIS_H + 2);
      c.lineTo(x, KEY_Y + 14);
      c.stroke();
      if (Number.isInteger(t)) c.fillText(`${t}s`, x + 2, HEIGHT - 4);
    }
  }

  private drawClearance(c: CanvasRenderingContext2D, width: number): void {
    c.fillStyle = "#888";
    c.font = "10px monospace";
    c.fillText(
      "camera vs her body (green ok, orange too close, red inside)  |  hands in view (purple, row below)",
      PAD,
      ANALYSIS_Y - 4
    );
    this.drawHands(c, width);
    c.fillStyle = "#2a2a32";
    c.fillRect(PAD, ANALYSIS_Y, width - PAD * 2, ANALYSIS_H);
    const flags = this.clearance;
    if (!flags) return;
    const step = (width - PAD * 2) / (flags.length - 1);
    const colors = ["#3fa66b", "#e0a030", "#e04040"];
    for (let i = 0; i < flags.length; i++) {
      c.fillStyle = colors[flags[i]];
      c.fillRect(PAD + i * step - step / 2, ANALYSIS_Y, step + 0.5, ANALYSIS_H);
    }
  }

  private drawHands(c: CanvasRenderingContext2D, width: number): void {
    const flags = this.handsInView;
    if (!flags) return;
    const step = (width - PAD * 2) / (flags.length - 1);
    c.fillStyle = "#b060e0";
    for (let i = 0; i < flags.length; i++) {
      if (flags[i])
        c.fillRect(
          PAD + i * step - step / 2,
          ANALYSIS_Y + ANALYSIS_H + 1,
          step + 0.5,
          4
        );
    }
  }

  private drawCurves(c: CanvasRenderingContext2D, width: number): void {
    c.font = "10px monospace";
    let labelX = PAD;
    for (const curve of this.curves) {
      const n = curve.values.length;
      c.strokeStyle = curve.color;
      c.lineWidth = 1;
      c.beginPath();
      for (let i = 0; i < n; i++) {
        const x = PAD + (i / (n - 1)) * (width - PAD * 2);
        const u = (curve.values[i] - curve.min) / (curve.max - curve.min);
        const y = CURVE_BOTTOM - u * (CURVE_BOTTOM - CURVE_TOP);
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
      c.fillStyle = curve.color;
      c.fillText(curve.label, labelX, CURVE_TOP - 4);
      labelX += 150;
    }
  }

  private drawKeys(c: CanvasRenderingContext2D, width: number): void {
    for (const key of this.track.keys) {
      const x = this.timeToX(key.time, width);
      c.fillStyle = key === this.selected ? "#ffd24a" : "#d0c4b2";
      c.beginPath();
      c.moveTo(x, KEY_Y - KEY_SIZE);
      c.lineTo(x + KEY_SIZE, KEY_Y);
      c.lineTo(x, KEY_Y + KEY_SIZE);
      c.lineTo(x - KEY_SIZE, KEY_Y);
      c.closePath();
      c.fill();
    }
  }

  private pointer(e: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private keyAt(x: number, y: number): CameraKey | null {
    if (Math.abs(y - KEY_Y) > KEY_SIZE + 4) return null;
    const width = this.container.clientWidth;
    for (const key of this.track.keys) {
      if (Math.abs(this.timeToX(key.time, width) - x) <= KEY_SIZE + 2)
        return key;
    }
    return null;
  }

  private onDown(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    const { x, y } = this.pointer(e);
    const key = this.keyAt(x, y);
    if (key) {
      this.select(key);
      this.dragging = key;
      this.callbacks.setTime(key.time);
      return;
    }
    this.dragging = "scrub";
    this.callbacks.setTime(this.xToTime(x));
  }

  private onMove(e: PointerEvent): void {
    if (!this.dragging) return;
    const { x } = this.pointer(e);
    const time = this.xToTime(x);
    if (this.dragging === "scrub") {
      this.callbacks.setTime(time);
      return;
    }
    this.dragging.time = Math.round(time * 100) / 100;
    this.track.sort();
    this.callbacks.setTime(this.dragging.time);
    this.callbacks.onSelect(this.dragging);
    this.callbacks.onChange();
  }

  private onDoubleClick(e: PointerEvent | MouseEvent): void {
    const { x, y } = this.pointer(e as PointerEvent);
    if (this.keyAt(x, y)) return;
    const key = this.track.add(Math.round(this.xToTime(x) * 100) / 100);
    this.select(key);
    this.callbacks.onChange();
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.selected) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    this.track.remove(this.selected);
    this.select(null);
    this.callbacks.onChange();
  }
}
