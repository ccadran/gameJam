import type { RawInput } from "./InputState";

export default interface InputSource {
  readonly raw: RawInput;
  update(): void;
  destroy(): void;
}
