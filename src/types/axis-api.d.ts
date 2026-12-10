declare module "axis-api" {
  type AxisEvent = "exit:attempted" | "exit:canceled" | "exit:completed";

  interface Axis {
    registerKeys(
      keyboardKeys: string | string[],
      key: string,
      id: number
    ): void;
    addEventListener(name: AxisEvent, listener: () => void): void;
    removeEventListener(name: AxisEvent, listener: () => void): void;
  }

  export const Axis: Axis;
}
