import gsap from "gsap";
import {
  createEyeWrapPose,
  drawEyeWrap,
  EYE_WRAP_DEFAULTS,
  measureEyeWrap,
  paintBurlap,
  setEyeWrapTextures,
} from "./eyeWrap";

export default class EyeCoverOverlay {
  private readonly element: HTMLElement;
  private readonly state = { progress: 0 };
  private readonly pose = createEyeWrapPose();
  private readonly motion: gsap.core.Tween;

  constructor(element: HTMLElement) {
    this.element = element;
    const left = document.createElement("canvas");
    const right = document.createElement("canvas");
    paintBurlap(left, false, EYE_WRAP_DEFAULTS.holes);
    paintBurlap(right, true, EYE_WRAP_DEFAULTS.holes);
    setEyeWrapTextures(element, left, right);

    this.motion = gsap.to(this.state, {
      progress: 1,
      duration: EYE_WRAP_DEFAULTS.closeDuration,
      ease: "power2.inOut",
      paused: true,
      onUpdate: this.draw,
    });
    this.draw();
    window.addEventListener("resize", this.draw);
  }

  public setCovered(covered: boolean, exhausted: boolean): void {
    if (covered) {
      this.motion.timeScale(1).play();
      return;
    }

    const duration = exhausted ? 0.15 : EYE_WRAP_DEFAULTS.releaseDuration;
    this.motion.timeScale(EYE_WRAP_DEFAULTS.closeDuration / duration).reverse();
  }

  public reset(): void {
    this.motion.pause(0);
    this.draw();
  }

  public destroy(): void {
    window.removeEventListener("resize", this.draw);
    this.motion.kill();
  }

  private draw = (): void => {
    this.element.hidden = this.state.progress === 0;
    if (this.element.hidden) return;
    measureEyeWrap(
      this.state.progress,
      window.innerWidth / window.innerHeight,
      EYE_WRAP_DEFAULTS,
      this.pose
    );
    drawEyeWrap(this.element, this.pose);
  };
}
