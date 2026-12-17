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
  brightness: boolean;
  ears: number;
  mouth: number;
  eyes: number;
}

export interface InputState {
  move: Axis2D;
  look: Axis2D;
  grab: ButtonState;
  use: ButtonState;
  brightness: ButtonState;
  // -1 or 1 for one frame when the stick is pushed down or up while brightness is held
  brightnessStep: number;
  ears: number;
  mouth: number;
  eyes: number;
}
