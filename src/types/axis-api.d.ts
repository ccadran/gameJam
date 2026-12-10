declare module "axis-api" {
  type AxisEvent = "exit:attempted" | "exit:canceled" | "exit:completed";
  type AxisButtonEventName = "keydown" | "keyup";

  export interface AxisButtonEvent {
    key: string;
    id: number;
  }

  interface AxisJoystick {
    readonly position: { x: number; y: number };
  }

  interface Axis {
    readonly ipcRenderer: unknown;
    readonly joystick1: AxisJoystick;
    readonly joystick2: AxisJoystick;
    registerKeys(
      keyboardKeys: string | string[],
      key: string,
      id: number
    ): void;
    addEventListener(name: AxisEvent, listener: () => void): void;
    addEventListener(
      name: AxisButtonEventName,
      listener: (event: AxisButtonEvent) => void
    ): void;
    removeEventListener(name: AxisEvent, listener: () => void): void;
    removeEventListener(
      name: AxisButtonEventName,
      listener: (event: AxisButtonEvent) => void
    ): void;
  }

  export const Axis: Axis;
}
