import type Debug from "../../Utils/Debug";
import type { NannyState } from "./Nanny";

type Zone = "otherFloor" | "far" | "hearing" | "kill";

const ZONE_LABELS: Record<Zone, string> = {
  otherFloor: "different floor",
  far: "out of reach",
  hearing: "hearing radius",
  kill: "KILL RADIUS",
};

export default class NannyDebugHud {
  private root = document.createElement("div");
  private stateElement = document.createElement("div");
  private distanceElement = document.createElement("div");
  private screamElement = document.createElement("div");
  private stepElement = document.createElement("div");
  private alertElement = document.createElement("div");

  private shownState = "";
  private shownDistance = -1;
  private shownZone = "";
  private shownScream = -1;
  private shownAlert = false;
  private unsubscribeVisibility: () => void;

  constructor(debug: Debug) {
    this.root.className = "nanny-hud";
    this.stateElement.className = "nanny-hud__state";
    this.stepElement.className = "nanny-hud__step";
    this.stepElement.textContent = "step";
    this.alertElement.className = "nanny-hud__alert";
    this.alertElement.textContent = "SHE IS LISTENING, STAY SILENT";

    this.root.append(
      this.stateElement,
      this.distanceElement,
      this.screamElement,
      this.stepElement
    );
    this.setVisible(debug.ui?.hidden === false);
    this.unsubscribeVisibility = debug.on("visibilityChange", (visible) =>
      this.setVisible(visible)
    );
    document.body.append(this.root, this.alertElement);
  }

  private setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    this.alertElement.hidden = !visible;
  }

  public update(
    state: NannyState,
    distance: number,
    hearingRadius: number,
    killRadius: number,
    screamIn: number,
    playerOnDifferentFloor: boolean
  ): void {
    if (state !== this.shownState) {
      this.shownState = state;
      this.stateElement.textContent = state.toUpperCase();
      this.stateElement.dataset.state = state;
    }

    const zone: Zone = playerOnDifferentFloor
      ? "otherFloor"
      : distance <= killRadius
        ? "kill"
        : distance <= hearingRadius
          ? "hearing"
          : "far";
    const roundedDistance = Math.round(distance * 10) / 10;
    if (roundedDistance !== this.shownDistance || zone !== this.shownZone) {
      this.shownDistance = roundedDistance;
      this.shownZone = zone;
      this.distanceElement.textContent = `${roundedDistance.toFixed(1)} m · ${ZONE_LABELS[zone]}`;
      this.distanceElement.dataset.zone = zone === "otherFloor" ? "far" : zone;
    }

    const roundedScream =
      state === "patrol" ? Math.max(0, Math.ceil(screamIn)) : -2;
    if (roundedScream !== this.shownScream) {
      this.shownScream = roundedScream;
      this.screamElement.textContent =
        roundedScream === -2 ? "scream paused" : `scream in ${roundedScream} s`;
    }

    const alert = state === "listen" && zone === "kill";
    if (alert !== this.shownAlert) {
      this.shownAlert = alert;
      this.alertElement.classList.toggle("is-visible", alert);
    }
  }

  // Restarting a CSS animation needs a reflow between removing and adding the class
  public step(): void {
    if (this.root.hidden) return;
    this.stepElement.classList.remove("is-on");
    void this.stepElement.offsetWidth;
    this.stepElement.classList.add("is-on");
  }

  public destroy(): void {
    this.unsubscribeVisibility();
    this.root.remove();
    this.alertElement.remove();
  }
}
