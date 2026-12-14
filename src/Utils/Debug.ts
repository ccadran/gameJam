import { Pane } from "tweakpane";
import EventEmitter from "./EventEmitter";

export default class Debug extends EventEmitter<{ visibilityChange: boolean }> {
  active: boolean;
  ui: Pane | null = null;

  constructor() {
    super();
    this.active = window.location.hash === "#debug";

    // Always built so H can show it on any build; #debug only opens it at
    // start and turns on debug-only behavior such as starting in orbit view.
    this.ui = new Pane({ title: "Debug" });
    this.ui.hidden = !this.active;
    window.addEventListener("keydown", this.onKeyDown);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, [contenteditable]")) return;

    if (this.ui && event.key.toLowerCase() === "h") {
      this.ui.hidden = !this.ui.hidden;
      this.trigger("visibilityChange", !this.ui.hidden);
    }
  };

  destroy(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    this.ui?.dispose();
  }
}
