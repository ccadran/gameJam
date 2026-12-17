export interface Axis2D {
  x: number;
  y: number;
}

export interface ButtonState {
  pressed: boolean;
  justPressed: boolean;
}

export interface RawInput {
  move: Axis2D;
  look: Axis2D;
  grab: boolean;
  use: boolean;
  renderScale?: boolean;
  ears: number;
  mouth: number;
  eyes: number;
}

export interface InputState {
  move: Axis2D;
  look: Axis2D;
  grab: ButtonState;
  use: ButtonState;
  renderScale: ButtonState;
  ears: number;
  mouth: number;
  eyes: number;
}
