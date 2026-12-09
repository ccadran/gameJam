import { Pane } from "tweakpane";

export default class Debug {
  ui: Pane;

  constructor() {
    this.ui = new Pane({ title: "Debug" });

    window.addEventListener("keydown", this.onKeyDown);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, [contenteditable]")) return;

    if (event.key.toLowerCase() === "h") {
      this.ui.hidden = !this.ui.hidden;
    }
  };

  destroy(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    this.ui.dispose();
  }
}
