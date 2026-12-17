import type { FolderApi } from "tweakpane";
import Experience from "../Experience/Experience";
import AxisControllerSource from "./AxisControllerSource";
import AxisSource from "./AxisSource";
import type InputSource from "./InputSource";
import type { ButtonState, InputState } from "./InputState";
import KeyboardSource from "./KeyboardSource";
import SerialSource from "./SerialSource";

export default class InputManager {
  public readonly state: InputState = {
    move: { x: 0, y: 0 },
    look: { x: 0, y: 0 },
    grab: { pressed: false, justPressed: false },
    use: { pressed: false, justPressed: false },
    renderScale: { pressed: false, justPressed: false },
    ears: 0,
    mouth: 0,
    eyes: 0,
  };

  private sources: InputSource[];
  private debugFolder: FolderApi | null = null;

  constructor() {
    this.sources = [
      new KeyboardSource(),
      new AxisSource(),
      new AxisControllerSource(),
    ];
    if (SerialSource.isSupported()) this.sources.push(new SerialSource());

    this.setDebug();
  }

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui) return;

    this.debugFolder = ui.addFolder({ title: "Input", expanded: false });
    this.debugFolder.addBinding(this.state.move, "x", {
      label: "move x",
      readonly: true,
    });
    this.debugFolder.addBinding(this.state.move, "y", {
      label: "move y",
      readonly: true,
    });
    this.debugFolder.addBinding(this.state.look, "x", {
      label: "look x",
      readonly: true,
    });
    this.debugFolder.addBinding(this.state.look, "y", {
      label: "look y",
      readonly: true,
    });
    this.debugFolder.addBinding(this.state.grab, "pressed", {
      label: "grab",
      readonly: true,
    });
    this.debugFolder.addBinding(this.state.use, "pressed", {
      label: "use",
      readonly: true,
    });
    for (const sense of ["ears", "mouth", "eyes"] as const) {
      this.debugFolder.addBinding(this.state, sense, {
        readonly: true,
        view: "graph",
        min: 0,
        max: 1,
      });
    }
  }

  private updateButton(button: ButtonState, pressed: boolean): void {
    button.justPressed = pressed && !button.pressed;
    button.pressed = pressed;
  }

  public update(): void {
    let moveX = 0;
    let moveY = 0;
    let moveMagnitude = 0;
    let lookX = 0;
    let lookY = 0;
    let lookMagnitude = 0;
    let grab = false;
    let use = false;
    let renderScale = false;
    let ears = 0;
    let mouth = 0;
    let eyes = 0;

    for (const source of this.sources) {
      source.update();
      const raw = source.raw;

      const magnitude = raw.move.x * raw.move.x + raw.move.y * raw.move.y;
      if (magnitude > moveMagnitude) {
        moveMagnitude = magnitude;
        moveX = raw.move.x;
        moveY = raw.move.y;
      }

      const lookLength = raw.look.x * raw.look.x + raw.look.y * raw.look.y;
      if (lookLength > lookMagnitude) {
        lookMagnitude = lookLength;
        lookX = raw.look.x;
        lookY = raw.look.y;
      }

      grab ||= raw.grab;
      use ||= raw.use;
      renderScale ||= raw.renderScale === true;
      ears = Math.max(ears, raw.ears);
      mouth = Math.max(mouth, raw.mouth);
      eyes = Math.max(eyes, raw.eyes);
    }

    this.state.move.x = moveX;
    this.state.move.y = moveY;
    this.state.look.x = lookX;
    this.state.look.y = lookY;
    this.updateButton(this.state.grab, grab);
    this.updateButton(this.state.use, use);
    this.updateButton(this.state.renderScale, renderScale);
    this.state.ears = ears;
    this.state.mouth = mouth;
    this.state.eyes = eyes;
  }

  public destroy(): void {
    for (const source of this.sources) source.destroy();
    this.debugFolder?.dispose();
  }
}
