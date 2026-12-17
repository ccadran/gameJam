import { Axis, type AxisAlternativeController } from "axis-api";
import type { FolderApi } from "tweakpane";
import Experience from "../Experience/Experience";
import FaceController, { FACE_CONTROLLER_NAME } from "./FaceController";
import type InputSource from "./InputSource";
import type { RawInput } from "./InputState";

// P2's Arduino on the cabinet: the launcher owns the serial port and forwards
// its lines through axis-api
export default class AxisControllerSource implements InputSource {
  public readonly raw: RawInput = {
    move: { x: 0, y: 0 },
    look: { x: 0, y: 0 },
    grab: false,
    use: false,
    ears: 0,
    mouth: 0,
    eyes: 0,
    brightness: false,
  };

  public readonly face = new FaceController();
  public status = "disconnected";

  private controller: AxisAlternativeController;
  private debugFolder: FolderApi | null = null;

  constructor() {
    this.controller = Axis.getAlternativeController(FACE_CONTROLLER_NAME);
    this.controller.addEventListener("message", this.onMessage);
    this.controller.addEventListener("connected", this.onConnected);
    this.controller.addEventListener("disconnected", this.onDisconnected);
    if (this.controller.isConnected) this.status = "connected";

    this.setDebug();
  }

  private setDebug(): void {
    const ui = new Experience().debug.ui;
    if (!ui) return;

    this.debugFolder = ui.addFolder({
      title: "Arduino (cabinet)",
      expanded: false,
    });
    this.debugFolder.addBinding(this, "status", { readonly: true });
    this.face.addDebug(this.debugFolder);
  }

  private onMessage = (event: { data: Record<string, string> }): void => {
    this.face.ingest(event.data);
    this.status = "receiving";
  };

  private onConnected = (): void => {
    this.status = "connected";
  };

  private onDisconnected = (): void => {
    this.status = "disconnected";
    this.face.clear(this.raw);
  };

  public update(): void {
    this.face.write(this.raw);
  }

  public destroy(): void {
    this.controller.removeEventListener("message", this.onMessage);
    this.controller.removeEventListener("connected", this.onConnected);
    this.controller.removeEventListener("disconnected", this.onDisconnected);
    this.face.clear(this.raw);
    this.debugFolder?.dispose();
  }
}
