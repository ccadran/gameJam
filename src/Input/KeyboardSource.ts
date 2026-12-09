import type InputSource from "./InputSource";
import type { RawInput } from "./InputState";

// KeyboardEvent.code is the physical key, so the layout (AZERTY/QWERTY) doesn't matter:
// "KeyW" is Z on AZERTY, "Digit1" is the top-row 1 key.
const BINDINGS = {
  forward: ["KeyW"],
  backward: ["KeyS"],
  left: ["KeyA"],
  right: ["KeyD"],
  lookUp: ["ArrowUp"],
  lookDown: ["ArrowDown"],
  lookLeft: ["ArrowLeft"],
  lookRight: ["ArrowRight"],
  grab: ["KeyE"],
  use: ["KeyF"],
  ears: ["Digit1"],
  mouth: ["Digit2"],
  eyes: ["Digit3"],
} as const;

type Action = keyof typeof BINDINGS;

export default class KeyboardSource implements InputSource {
  public readonly raw: RawInput = {
    move: { x: 0, y: 0 },
    look: { x: 0, y: 0 },
    grab: false,
    use: false,
    ears: 0,
    mouth: 0,
    eyes: 0,
  };

  private held = new Set<string>();

  constructor() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, [contenteditable]")) return;

    this.held.add(event.code);
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  // keyup is never received while the window is unfocused, so keys would stay stuck
  private onBlur = (): void => {
    this.held.clear();
  };

  private isHeld(action: Action): boolean {
    return BINDINGS[action].some((code) => this.held.has(code));
  }

  private axis(negative: Action, positive: Action): number {
    return Number(this.isHeld(positive)) - Number(this.isHeld(negative));
  }

  public update(): void {
    this.raw.move.x = this.axis("left", "right");
    this.raw.move.y = this.axis("backward", "forward");
    this.raw.look.x = this.axis("lookLeft", "lookRight");
    this.raw.look.y = this.axis("lookDown", "lookUp");
    this.raw.grab = this.isHeld("grab");
    this.raw.use = this.isHeld("use");
    this.raw.ears = Number(this.isHeld("ears"));
    this.raw.mouth = Number(this.isHeld("mouth"));
    this.raw.eyes = Number(this.isHeld("eyes"));
  }

  public destroy(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.held.clear();
  }
}
