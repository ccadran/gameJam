import { Axis, type AxisButtonEvent } from "axis-api";
import type InputSource from "./InputSource";
import type { RawInput } from "./InputState";

type Action = "grab" | "use" | "renderScale" | "ears" | "mouth" | "eyes";

// P1's buttons are group 2, on the right of the cabinet. Group 1 drives the
// senses only until P2's Arduino controller is wired.
const BINDINGS: Record<Action, { key: string; id: number }> = {
  grab: { key: "a", id: 2 },
  use: { key: "x", id: 2 },
  renderScale: { key: "i", id: 2 },
  ears: { key: "a", id: 1 },
  mouth: { key: "x", id: 1 },
  eyes: { key: "i", id: 1 },
};

const ACTIONS = Object.keys(BINDINGS) as Action[];

export default class AxisSource implements InputSource {
  public readonly raw: RawInput = {
    move: { x: 0, y: 0 },
    look: { x: 0, y: 0 },
    grab: false,
    use: false,
    renderScale: false,
    ears: 0,
    mouth: 0,
    eyes: 0,
  };

  private held: Record<Action, boolean> = {
    grab: false,
    use: false,
    renderScale: false,
    ears: false,
    mouth: false,
    eyes: false,
  };

  constructor() {
    Axis.addEventListener("keydown", this.onKeyDown);
    Axis.addEventListener("keyup", this.onKeyUp);
  }

  private setHeld(event: AxisButtonEvent, held: boolean): void {
    for (const action of ACTIONS) {
      const binding = BINDINGS[action];
      if (binding.key === event.key && binding.id === event.id) {
        this.held[action] = held;
      }
    }
  }

  private onKeyDown = (event: AxisButtonEvent): void => {
    this.setHeld(event, true);
  };

  private onKeyUp = (event: AxisButtonEvent): void => {
    this.setHeld(event, false);
  };

  public update(): void {
    const move = Axis.joystick1.position;
    const look = Axis.joystick2.position;
    this.raw.move.x = move.x;
    this.raw.move.y = move.y;
    this.raw.look.x = look.x;
    this.raw.look.y = look.y;
    this.raw.grab = this.held.grab;
    this.raw.use = this.held.use;
    this.raw.renderScale = this.held.renderScale;
    this.raw.ears = Number(this.held.ears);
    this.raw.mouth = Number(this.held.mouth);
    this.raw.eyes = Number(this.held.eyes);
  }

  public destroy(): void {
    Axis.removeEventListener("keydown", this.onKeyDown);
    Axis.removeEventListener("keyup", this.onKeyUp);
    for (const action of ACTIONS) this.held[action] = false;
  }
}
