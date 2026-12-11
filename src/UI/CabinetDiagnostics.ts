import { Axis, type AxisButtonEvent } from "axis-api";
import { FACE_CONTROLLER_NAME } from "../Input/FaceController";

// Test build only: shows whether the cabinet launcher reaches the page.
export default class CabinetDiagnostics {
  private element = document.createElement("pre");
  private lastAxisButton = "none";
  private axisButtonCount = 0;
  private lastDomKey = "none";
  private lastError = "none";
  private interval: number;

  constructor() {
    this.element.id = "cabinet-diagnostics";
    document.body.appendChild(this.element);

    Axis.addEventListener("keydown", this.onAxisKeyDown);
    window.addEventListener("keydown", this.onDomKeyDown);
    window.addEventListener("error", this.onError);
    window.addEventListener("unhandledrejection", this.onRejection);

    this.interval = window.setInterval(this.render, 200);
    this.render();
  }

  private onAxisKeyDown = (event: AxisButtonEvent): void => {
    this.axisButtonCount++;
    this.lastAxisButton = `${event.key} (group ${event.id})`;
  };

  private onDomKeyDown = (event: KeyboardEvent): void => {
    this.lastDomKey = event.key;
  };

  private onError = (event: ErrorEvent): void => {
    this.lastError = event.message;
  };

  private onRejection = (event: PromiseRejectionEvent): void => {
    this.lastError = String(event.reason);
  };

  private render = (): void => {
    const windowWithNode = window as unknown as {
      __axis__?: unknown;
      require?: unknown;
    };
    const face = Axis.getAlternativeController(FACE_CONTROLLER_NAME);
    const j1 = Axis.joystick1.position;
    const j2 = Axis.joystick2.position;
    this.element.textContent = [
      `launcher IPC connected: ${Axis.ipcRenderer ? "YES" : "NO"}`,
      `preload ran (is-axis-machine): ${document.documentElement.classList.contains("is-axis-machine") ? "YES" : "NO"}`,
      `window.__axis__: ${windowWithNode.__axis__ ? "YES" : "NO"}`,
      `node integration (require): ${typeof windowWithNode.require}`,
      `axis buttons received: ${this.axisButtonCount}, last: ${this.lastAxisButton}`,
      `stick 1: ${j1.x.toFixed(2)}, ${j1.y.toFixed(2)}`,
      `stick 2: ${j2.x.toFixed(2)}, ${j2.y.toFixed(2)}`,
      `arduino ${FACE_CONTROLLER_NAME}: ${face.isConnected ? "connected" : "not connected"}`,
      `arduino data: ${JSON.stringify(face.data)}`,
      `last DOM key: ${this.lastDomKey}`,
      `last error: ${this.lastError}`,
      `user agent: ${navigator.userAgent}`,
    ].join("\n");
  };

  public destroy(): void {
    window.clearInterval(this.interval);
    Axis.removeEventListener("keydown", this.onAxisKeyDown);
    window.removeEventListener("keydown", this.onDomKeyDown);
    window.removeEventListener("error", this.onError);
    window.removeEventListener("unhandledrejection", this.onRejection);
    this.element.remove();
  }
}
