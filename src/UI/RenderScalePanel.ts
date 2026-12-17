import type Sizes from "../Utils/Sizes";
import "./render-scale-panel.scss";

const MIN_RATIO = 0.5;
const MAX_RATIO = 2;
const RATIO_STEPS_PER_UNIT = 10;
const STICK_PRESS = 0.5;
const STICK_RELEASE = 0.3;
const FPS_SAMPLE_MS = 500;

export default class RenderScalePanel {
  private readonly sizes: Sizes;
  private readonly panel = document.createElement("section");
  private readonly fps = document.createElement("output");
  private readonly ratio: HTMLOutputElement;
  private readonly fpsValue = document.createTextNode("— FPS · ");
  private readonly details = document.createTextNode("");
  private readonly hint = document.createElement("small");
  private readonly unsubscribeResize: () => void;
  private stickArmed = false;
  private fpsStartedAt = 0;
  private frames = 0;
  private lastFps = -1;

  constructor(sizes: Sizes) {
    this.sizes = sizes;
    this.panel.className = "render-scale-panel";
    this.panel.hidden = true;
    this.panel.setAttribute("aria-label", "Résolution de rendu");
    this.panel.innerHTML = `
      <div class="render-scale-panel__card">
        <h2>Résolution de rendu</h2>
        <output class="render-scale-panel__ratio"></output>
        <p>Joystick gauche ou Q / D pour ajuster</p>
        <p>I côté droit ou P pour fermer</p>
        <p>Mode test · nourrice immobile · sans mort</p>
      </div>
    `;
    this.ratio = this.panel.querySelector("output")!;
    this.fps.className = "render-scale-fps";
    this.fps.hidden = true;
    this.fps.setAttribute("aria-live", "off");
    this.hint.textContent = "Réglage · I côté droit / P";
    this.fps.append(this.fpsValue, this.details, this.hint);
    document.body.append(this.panel, this.fps);
    this.unsubscribeResize = sizes.on("resize", this.updateRatio);
  }

  public get active(): boolean {
    return !this.panel.hidden;
  }

  public showFps(now: number): void {
    if (!this.fps.hidden) return;
    this.fps.hidden = false;
    this.fpsStartedAt = now;
    this.frames = 0;
    this.updateRatio();
  }

  public showTestMode(): void {
    this.hint.textContent = "Test sans mort · I côté droit / P";
  }

  public open(): void {
    this.stickArmed = false;
    this.panel.hidden = false;
  }

  public close(): void {
    this.panel.hidden = true;
  }

  public updateStick(x: number): void {
    const magnitude = Math.abs(x);
    if (magnitude <= STICK_RELEASE) {
      this.stickArmed = true;
    } else if (this.stickArmed && magnitude >= STICK_PRESS) {
      this.stickArmed = false;
      this.adjust(x > 0);
    }
  }

  private adjust(increase: boolean): void {
    const current = this.sizes.pixelRatio;
    const steps = current * RATIO_STEPS_PER_UNIT;
    const next = increase ? Math.floor(steps) + 1 : Math.ceil(steps) - 1;
    const maximum = Math.min(MAX_RATIO, window.devicePixelRatio);
    const target = Math.min(
      maximum,
      Math.max(MIN_RATIO, next / RATIO_STEPS_PER_UNIT)
    );
    if (target === current) return;
    this.sizes.maxPixelRatio = target;
    this.sizes.resize();
  }

  private updateRatio = (): void => {
    if (this.fps.hidden) return;
    const value = this.sizes.pixelRatio.toLocaleString("fr-FR", {
      maximumFractionDigits: 2,
    });
    this.ratio.textContent = `×${value}`;
    this.details.textContent = `×${value}`;
  };

  public updateFps(now: number): void {
    if (this.fps.hidden) return;
    const elapsed = now - this.fpsStartedAt;
    this.frames++;
    if (elapsed < FPS_SAMPLE_MS) return;
    const fps = Math.round((this.frames * 1000) / elapsed);
    this.fpsStartedAt = now;
    this.frames = 0;
    if (fps === this.lastFps) return;
    this.lastFps = fps;
    this.fpsValue.textContent = `${fps} FPS · `;
  }

  public destroy(): void {
    this.unsubscribeResize();
    this.panel.remove();
    this.fps.remove();
  }
}
