export default class Eyelids {
  private root: HTMLElement;
  private left = -1;
  private right = -1;

  constructor() {
    const root = document.getElementById("eyelids");
    if (!root) throw new Error(`Element "#eyelids" not found`);

    this.root = root;
    this.set(1, 1);
  }

  // 0 = closed, 1 = fully open; hidden once both are open so the browser
  // stops compositing it
  public set(left: number, right: number): void {
    if (left === this.left && right === this.right) return;

    this.left = left;
    this.right = right;
    const open = left >= 1 && right >= 1;
    this.root.style.visibility = open ? "hidden" : "visible";
    if (open) return;

    this.setEye("left", left);
    this.setEye("right", right);
  }

  // A slow start reads as a slit between heavy lids, the steep end clears the
  // whole screen
  private setEye(side: "left" | "right", openness: number): void {
    const burst = openness ** 4;
    const style = this.root.style;
    style.setProperty(`--${side}-rx`, `${24 + 150 * burst}vw`);
    style.setProperty(`--${side}-ry`, `${40 * openness + 160 * burst}vh`);
  }
}
