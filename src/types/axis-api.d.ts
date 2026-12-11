declare module "axis-api" {
  type AxisEvent = "exit:attempted" | "exit:canceled" | "exit:completed";
  type AxisButtonEventName = "keydown" | "keyup";

  export interface AxisButtonEvent {
    key: string;
    id: number;
  }

  type AlternativeControllerEvent = "message" | "connected" | "disconnected";

  export interface AxisAlternativeController {
    readonly isConnected: boolean;
    readonly data: Record<string, string>;
    addEventListener(
      name: AlternativeControllerEvent,
      listener: (event: { data: Record<string, string> }) => void
    ): void;
    removeEventListener(
      name: AlternativeControllerEvent,
      listener: (event: { data: Record<string, string> }) => void
    ): void;
  }

  interface AxisJoystick {
    readonly position: { x: number; y: number };
  }

  interface Axis {
    readonly ipcRenderer: unknown;
    readonly joystick1: AxisJoystick;
    readonly joystick2: AxisJoystick;
    getAlternativeController(name: string): AxisAlternativeController;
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
