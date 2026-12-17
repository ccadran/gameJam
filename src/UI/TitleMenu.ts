import Experience from "../Experience/Experience";
import type { InputState } from "../Input/InputState";
import EventEmitter from "../Utils/EventEmitter";
import NoiseDissolve from "./NoiseDissolve";

export type TitleAction = "play";

type TitleView = "menu" | "credits" | "quit";

export const TITLE_INTROS = ["noise", "rise", "flicker", "none"] as const;
export type TitleIntro = (typeof TITLE_INTROS)[number];

// Seconds the logo and the menu take to come in, after INTRO_DELAY (the screen itself fades in
// over 0.6 s)
const INTRO_DURATION = 1.6;
const INTRO_DELAY = 0.4;

// A stick tilted past PRESS moves the selection once; it must come back under RELEASE first
const STICK_PRESS = 0.5;
const STICK_RELEASE = 0.3;

// The needle left of the selected item. Sizes in vw like the rest of the title; `gap` is the
// space before the first letter, `middle` the height of its point in the text box, from its top
// (a bit under the middle, on the lowercase letters' body), and `tip` its swing in degrees on a
// move. needle.webp is 5.93:1, its point at the right end, centred vertically (it tips around it)
const NEEDLE = {
  width: 2.1,
  height: 2.1 / 5.93,
  gap: 0.5,
  middle: 0.56,
  tip: 7,
};

// The title's views under the logo: the menu (Play, Credits, Quit), the credits (Back) and the
// quit confirmation (No, Yes). Driven by either stick and the grab / use buttons, or by the
// mouse on a computer (hover selects, click confirms). `selected` fires when the players move
// the selection (stick or hover),
// not when a view opens with its default item; `navigated` when they open or leave a view
// (Credits, Quit, Back, No).
export default class TitleMenu extends EventEmitter<{
  selected: void;
  navigated: void;
}> {
  private input: InputState;
  private panel: HTMLElement;
  private items: Record<TitleView, HTMLElement[]>;
  private view: TitleView = "menu";
  private selected = 0;
  private stickArmed = true;
  // A click is only recorded here and handled in update(), like a button press
  private clicked = false;
  private views: HTMLElement;
  private screen: HTMLElement;
  // On Play the logo and the menu dissolve through noise (dissolve())
  private noise: NoiseDissolve;
  private marker: HTMLElement;
  private textRange = document.createRange();
  // Placed in update(), once the item is laid out and again when the font has loaded
  private markerDirty = true;
  private markerY: number | null = null;
  private tipAnimation: Animation | null = null;
  private brand: HTMLElement;
  private introAnimations: Animation[] = [];
  private introTween: gsap.core.Tween | null = null;
  private entering = false;
  public intro: TitleIntro = "rise";

  constructor() {
    super();
    this.input = new Experience().input.state;
    const panel = document.getElementById("title-panel");
    if (!panel) throw new Error('Element "#title-panel" not found');

    this.panel = panel;
    this.views = this.query(".title-views");
    this.brand = this.query(".title-brand");
    const screen = panel.closest<HTMLElement>(".screen");
    if (!screen) throw new Error("Title menu: no .screen around #title-panel");
    this.screen = screen;
    this.noise = new NoiseDissolve(panel, 1.2);
    this.marker = this.query(".title-marker");
    this.marker.style.width = `${NEEDLE.width}vw`;
    this.marker.style.height = `${NEEDLE.height}vw`;
    this.marker.style.marginTop = `${-NEEDLE.height / 2}vw`;
    void document.fonts.ready.then(() => {
      this.markerDirty = true;
    });
    this.items = {
      menu: this.queryItems(".title-menu"),
      credits: this.queryItems(".title-credits"),
      quit: this.queryItems(".title-quit"),
    };
    this.allItems().forEach((item) =>
      item.addEventListener("pointerenter", this.onPointerEnter)
    );
    this.panel.addEventListener("click", this.onClick);
    this.reset();
  }

  private query(selector: string): HTMLElement {
    const element = this.panel.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`Title menu: "${selector}" not found`);
    return element;
  }

  private queryItems(viewSelector: string): HTMLElement[] {
    const items = Array.from(
      this.panel.querySelectorAll<HTMLElement>(
        `${viewSelector} .title-menu__item`
      )
    );
    if (items.length === 0) {
      throw new Error(`Title menu: no item in "${viewSelector}"`);
    }
    return items;
  }

  private allItems(): HTMLElement[] {
    return [...this.items.menu, ...this.items.credits, ...this.items.quit];
  }

  private onPointerEnter = (event: PointerEvent): void => {
    const index = this.items[this.view].indexOf(
      event.currentTarget as HTMLElement
    );
    if (index < 0 || index === this.selected) return;
    this.select(index);
    this.trigger("selected");
  };

  private onClick = (event: MouseEvent): void => {
    const item = (event.target as HTMLElement).closest(".title-menu__item");
    if (item) this.clicked = true;
  };

  public reset(): void {
    this.cancelIntro();
    this.noise.show();
    this.screen.classList.remove("is-leaving");
    this.setView("menu", 0);
    this.stickArmed = true;
    this.clicked = false;
  }

  // Returns the action the players confirmed this frame, if any
  public update(): TitleAction | null {
    if (this.markerDirty) this.placeMarker();
    if (this.entering) {
      this.clicked = false;
      this.stickArmed = false;
      return null;
    }

    const confirm =
      this.input.grab.justPressed || this.input.use.justPressed || this.clicked;
    this.clicked = false;

    const step = this.readStick();
    if (step !== 0) this.move(step);
    if (!confirm) return null;

    switch (this.items[this.view][this.selected].dataset.action) {
      case "play":
        return "play";
      case "credits":
        this.setView("credits", 0);
        this.trigger("navigated");
        return null;
      case "quit":
        // "No" first, so a hurried second press doesn't quit
        this.setView("quit", 0);
        this.trigger("navigated");
        return null;
      case "back":
        this.setView("menu", this.menuIndex("credits"));
        this.trigger("navigated");
        return null;
      case "stay":
        this.setView("menu", this.menuIndex("quit"));
        this.trigger("navigated");
        return null;
      case "leave":
        this.leave();
        return null;
      default:
        return null;
    }
  }

  // axis-api has no call to quit: only its exit overlay sends the launcher's "exit", on Home
  // pressed twice (open, then confirm), which Escape emulates on the cabinet as on a computer.
  // Both presses land in the same frame, so the overlay never shows. Sent from an element
  // (it bubbles up to axis-api's window listener) because the keyboard source expects
  // element targets
  private leave(): void {
    for (let i = 0; i < 2; i++) {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    }
  }

  private menuIndex(action: string): number {
    const index = this.items.menu.findIndex(
      (item) => item.dataset.action === action
    );
    if (index < 0) throw new Error(`Title menu: no "${action}" item`);
    return index;
  }

  // -1 (up), 1 (down) or 0, once per tilt, from whichever stick is pushed further
  private readStick(): number {
    const { move, look } = this.input;
    const y = Math.abs(move.y) >= Math.abs(look.y) ? move.y : look.y;

    if (Math.abs(y) < STICK_RELEASE) this.stickArmed = true;
    if (!this.stickArmed || Math.abs(y) < STICK_PRESS) return 0;

    this.stickArmed = false;
    return y > 0 ? -1 : 1;
  }

  private move(step: number): void {
    const count = this.items[this.view].length;
    if (count < 2) return;
    this.select((this.selected + step + count) % count);
    this.trigger("selected");
  }

  private select(index: number): void {
    this.items[this.view][this.selected].classList.remove("is-selected");
    this.selected = index;
    this.items[this.view][index].classList.add("is-selected");
    this.markerDirty = true;
  }

  // The mark stands `gap` short of the first letter. Measured on the text itself (not the item's
  // padded box), in vw
  private placeMarker(): void {
    this.textRange.selectNodeContents(this.items[this.view][this.selected]);
    const text = this.textRange.getBoundingClientRect();
    if (text.width === 0) return;

    const box = this.views.getBoundingClientRect();
    const vw = window.innerWidth / 100;
    const { width, gap, middle } = NEEDLE;
    const y = (text.top + text.height * middle - box.top) / vw;
    const x = (text.left - box.left) / vw - gap - width;
    this.views.style.setProperty("--marker-x", `${x}vw`);
    this.views.style.setProperty("--marker-y", `${y}vw`);

    if (this.markerY === null) {
      // Transition on only from the next frame: the first placement must not slide in
      requestAnimationFrame(() => this.views.classList.add("is-placed"));
    } else if (Math.abs(y - this.markerY) > 0.01) {
      this.tip(Math.sign(y - this.markerY));
    }
    this.markerY = y;
    this.markerDirty = false;
  }

  // Inertia: moved up or down (direction -1 / 1), the needle swings back around its point, past
  // and settles. Transform-only
  private tip(direction: number): void {
    const angle = NEEDLE.tip * direction;
    this.tipAnimation?.cancel();
    this.tipAnimation = this.marker.firstElementChild!.animate(
      [
        { transform: "none" },
        { transform: `rotate(${angle}deg)`, offset: 0.3 },
        { transform: `rotate(${-0.36 * angle}deg)`, offset: 0.65 },
        { transform: "none" },
      ],
      { duration: 650, easing: "ease-out" }
    );
  }

  private setView(view: TitleView, index: number): void {
    this.allItems().forEach((item) => item.classList.remove("is-selected"));
    this.view = view;
    this.selected = index;
    this.items[view][index].classList.add("is-selected");
    this.markerDirty = true;
    this.panel.classList.toggle("is-credits", view === "credits");
    this.panel.classList.toggle("is-quit", view === "quit");
  }

  // Plays the chosen entrance (transform / opacity only, except "noise"). The menu ignores the
  // players until it ends
  public enter(): void {
    this.cancelIntro();
    if (this.intro === "none") return;

    this.entering = true;
    this.screen.classList.add("is-entering");
    const done = (): void => {
      this.cancelIntro();
    };

    if (this.intro === "noise") {
      this.noise.hide();
      this.introTween = this.noise
        .to(1, INTRO_DURATION)
        .delay(INTRO_DELAY)
        .eventCallback("onComplete", done);
      return;
    }

    const timing = (delay: number, duration: number, easing: string) => ({
      delay: (INTRO_DELAY + delay) * 1000,
      duration: duration * 1000,
      easing,
      fill: "both" as const,
    });
    const rise = (element: HTMLElement, delay: number, duration: number) =>
      element.animate(
        [
          { opacity: 0, transform: "translateY(1.6vw)" },
          { opacity: 1, transform: "none" },
        ],
        timing(delay, duration, "cubic-bezier(0.16, 1, 0.3, 1)")
      );

    if (this.intro === "rise") {
      this.introAnimations = [
        rise(this.brand, 0, 1.0),
        rise(this.views, 0.5, 1.0),
      ];
    } else {
      // A lamp that catches: the logo stutters on, then the menu fades in beneath it
      this.introAnimations = [
        this.brand.animate(
          [
            { opacity: 0, offset: 0 },
            { opacity: 0.85, offset: 0.08 },
            { opacity: 0.1, offset: 0.16 },
            { opacity: 0.55, offset: 0.3 },
            { opacity: 0, offset: 0.38 },
            { opacity: 0.2, offset: 0.5 },
            { opacity: 0.9, offset: 0.62 },
            { opacity: 0.6, offset: 0.72 },
            { opacity: 1, offset: 1 },
          ],
          timing(0, 1.3, "linear")
        ),
        this.views.animate(
          [{ opacity: 0 }, { opacity: 1 }],
          timing(0.9, 0.7, "ease-out")
        ),
      ];
    }
    this.introAnimations[this.introAnimations.length - 1].onfinish = done;
  }

  private cancelIntro(): void {
    this.introTween?.kill();
    this.introTween = null;
    this.introAnimations.forEach((animation) => animation.cancel());
    this.introAnimations = [];
    this.entering = false;
    this.screen.classList.remove("is-entering");
    this.noise.show();
  }

  // Play: the logo and the menu dissolve, the grain fades (.is-leaving) at the same pace
  public dissolve(duration: number): void {
    this.screen.style.setProperty("--title-leave", `${duration}s`);
    this.screen.classList.add("is-leaving");
    this.noise.to(0, duration);
  }

  public destroy(): void {
    this.cancelIntro();
    this.noise.destroy();
    this.tipAnimation?.cancel();
    this.allItems().forEach((item) =>
      item.removeEventListener("pointerenter", this.onPointerEnter)
    );
    this.panel.removeEventListener("click", this.onClick);
  }
}
