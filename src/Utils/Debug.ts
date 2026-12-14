import { Pane } from "tweakpane";

export default class Debug {
  active: boolean;
  ui: Pane | null = null;

  constructor() {
    this.active = window.location.hash === "#debug";

    // Always built so H can show it on any build; #debug only opens it at
    // start and turns on the debug-only helpers (camera, nanny HUD...)
    this.ui = new Pane({ title: "Debug" });
    this.ui.hidden = !this.active;
    window.addEventListener("keydown", this.onKeyDown);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, [contenteditable]")) return;

    if (this.ui && event.key.toLowerCase() === "h") {
      this.ui.hidden = !this.ui.hidden;
    }
  };

  destroy(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    this.ui?.dispose();
  }
}
