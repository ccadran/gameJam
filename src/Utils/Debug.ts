import { Pane } from "tweakpane";
import EventEmitter from "./EventEmitter";

export default class Debug extends EventEmitter<{ visibilityChange: boolean }> {
  active: boolean;
  ui: Pane | null = null;
  acousticsUi: Pane | null = null;
  private readonly pane: Pane | null = null;

  constructor(disabled = false) {
    super();
    const mode = window.location.hash;
    this.active = mode === "#debug";
    if (disabled) return;
    const acousticsOnly = mode === "#acoustics";

    this.pane = new Pane({
      title: acousticsOnly ? "Acoustics" : "Debug",
    });
    if (acousticsOnly) this.acousticsUi = this.pane;
    else this.ui = this.pane;
    this.pane.hidden = !this.active && !acousticsOnly;
    window.addEventListener("keydown", this.onKeyDown);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.pane) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, [contenteditable]")) return;

    if (event.key.toLowerCase() === "h") {
      this.pane.hidden = !this.pane.hidden;
      this.trigger("visibilityChange", !this.pane.hidden);
    }
  };

  destroy(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    this.pane?.dispose();
  }
}
