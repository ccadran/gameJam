import Experience from "../Experience/Experience";
import gsap from "gsap";
import type { InputState } from "../Input/InputState";
import EventEmitter from "../Utils/EventEmitter";
import NoiseDissolve from "./NoiseDissolve";

export type TitleAction = "play";

type TitleView = "menu" | "credits" | "quit";

// A stick tilted past PRESS moves the selection once; it must come back under RELEASE first
const STICK_PRESS = 0.5;
const STICK_RELEASE = 0.3;

// Entrance, in seconds (tunable in the "Title intro" debug folder): after `delay` (the screen
// itself fades in over 0.6 s) the logo fades in over `logo`, the menu items follow `itemsAt`
// later, one every `stagger`, then the halo and the needle come in `reveal` after the last item
// is in. Everything but the durations may be negative: an earlier start, a reversed stagger, a
// halo before the end, a delay that skips the start of the sequence
export const INTRO_DEFAULTS = {
  delay: 0.05,
  logo: 2.85,
  itemsAt: 0.5,
  item: 1,
  stagger: 0.16,
  reveal: -0.85,
};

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

// The halo's box around the selected item, in vw: it extends this far past the item's box
// (left, right, top and bottom), the falloff reaching zero inside it
const HALO = { left: 0.5, right: 5, vertical: 1.4 };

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
  private halo: HTMLElement;
  private haloFade: Animation | null = null;
  // Set when the selection changes: the halo fades in again where it lands
  private haloRestart = true;
  private textRange = document.createRange();
  // Placed in update(), once the item is laid out and again when the font has loaded
  private markerDirty = true;
  private markerY: number | null = null;
  private tipAnimation: Animation | null = null;
  private brand: HTMLElement;
  public introSettings = { ...INTRO_DEFAULTS };
  private intro: gsap.core.Timeline | null = null;
  private entering = false;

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
    const halo = screen.querySelector<HTMLElement>(".title-halo");
    if (!halo) throw new Error('Title menu: ".title-halo" not found');
    this.halo = halo;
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
    this.haloFade?.cancel();
    this.haloFade = null;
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
    this.haloRestart = true;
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
    this.placeHalo();
    this.markerDirty = false;
  }

  // Over the selected item's box, in vw. A new selection cuts it and fades it in again
  private placeHalo(): void {
    const box = this.items[this.view][this.selected].getBoundingClientRect();
    const vw = window.innerWidth / 100;
    const style = this.halo.style;
    if (this.haloRestart) {
      this.halo.classList.remove("is-on");
      void this.halo.offsetWidth;
      this.haloRestart = false;
    }
    style.left = `${box.left / vw - HALO.left}vw`;
    style.top = `${box.top / vw - HALO.vertical}vw`;
    style.width = `${box.width / vw + HALO.left + HALO.right}vw`;
    style.height = `${box.height / vw + 2 * HALO.vertical}vw`;
    this.halo.classList.add("is-on");
  }

  // On Play, from wherever the pulse is: a script animation wins over the CSS pulse
  private fadeHalo(duration: number): void {
    const from = getComputedStyle(this.halo).opacity;
    this.haloFade?.cancel();
    this.haloFade = this.halo.animate([{ opacity: from }, { opacity: 0 }], {
      duration: duration * 1000,
      easing: "ease",
      fill: "forwards",
    });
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
    this.haloRestart = true;
    this.panel.classList.toggle("is-credits", view === "credits");
    this.panel.classList.toggle("is-quit", view === "quit");
  }

  // The menu ignores the players until the entrance ends. Opacity only; the halo and the needle
  // stay hidden (.is-intro-hold) until the items are in
  public enter(): void {
    this.cancelIntro();
    this.entering = true;
    this.screen.classList.add("is-entering", "is-intro-hold");

    const items = this.items.menu;
    const t = this.introSettings;
    const count = items.length;
    const itemStart = (index: number): number =>
      t.itemsAt + (t.stagger >= 0 ? index : index - (count - 1)) * t.stagger;
    const starts = items.map((_, index) => itemStart(index));
    const itemsEnd = Math.max(...starts) + t.item;
    const revealAt = itemsEnd + t.reveal;
    // A timeline can't start before 0: everything is shifted by the earliest event
    const origin = Math.min(0, revealAt, ...starts);

    gsap.set([this.brand, items], { opacity: 0 });
    const timeline = gsap.timeline({ onComplete: () => this.cancelIntro() });
    timeline.to(
      this.brand,
      { opacity: 1, duration: t.logo, ease: "sine.inOut" },
      -origin
    );
    items.forEach((item, index) =>
      timeline.to(
        item,
        { opacity: 1, duration: t.item, ease: "sine.inOut" },
        starts[index] - origin
      )
    );
    timeline.call(
      () => this.screen.classList.remove("is-intro-hold"),
      undefined,
      revealAt - origin
    );
    timeline.to({}, { duration: 0.7 }, Math.max(revealAt, itemsEnd) - origin);
    if (t.delay >= 0) timeline.delay(t.delay);
    else timeline.time(-t.delay);
    this.intro = timeline;
  }

  private cancelIntro(): void {
    this.intro?.kill();
    this.intro = null;
    gsap.set([this.brand, this.items.menu], { clearProps: "opacity" });
    this.entering = false;
    this.screen.classList.remove("is-entering", "is-intro-hold");
  }

  // Play: the logo and the menu dissolve, the grain fades (.is-leaving) at the same pace
  public dissolve(duration: number): void {
    this.screen.style.setProperty("--title-leave", `${duration}s`);
    this.fadeHalo(duration);
    this.screen.classList.add("is-leaving");
    this.noise.to(0, duration);
  }

  public destroy(): void {
    this.cancelIntro();
    this.noise.destroy();
    this.tipAnimation?.cancel();
    this.haloFade?.cancel();
    this.allItems().forEach((item) =>
      item.removeEventListener("pointerenter", this.onPointerEnter)
    );
    this.panel.removeEventListener("click", this.onClick);
  }
}
