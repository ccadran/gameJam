import * as THREE from "three";
import type Experience from "../Experience/Experience";
import Doors from "../Game/Interactables/Doors";
import Player from "../Game/Player/Player";
import Collisions from "../Game/World/Collisions";
import Environment from "../Game/World/Environment";
import House from "../Game/World/House";
import HouseLights, { type HouseLight } from "../Game/World/HouseLights";
import LightRooms from "../Game/World/LightRooms";
import NannyBody from "../Game/Nanny/NannyBody";
import FloorVisibility from "../Game/World/FloorVisibility";
import LightPositionGizmo from "./LightPositionGizmo";
import {
  AMBIENT_MAX,
  DISTANCE_MAX,
  INTENSITY_MAX,
  SHADOW_RADIUS_MAX,
  readProfile,
  type AmbientSettings,
  type LampPosition,
  type LampSettings,
  type LightProfile,
} from "./lightProfile";
import { FLOORS, ROOMS, type LightingRoom } from "./rooms";
import "./lights.scss";

const STORAGE_KEY = "hush.lights.v1";
const WALL = /wall/i;
const NANNY = "nanny";
// Same as the light pool: the two bulbs of a sconce are edited as one lamp
const GROUP_RADIUS = 0.6;
const NANNY_STORAGE_KEY = "hush.lights.nanny.v1";
const NANNY_VIEW_DISTANCE = 2.5;
// Each shadow re-renders the scene 6 times when it updates and costs every lit pixel
const SHADOW_BUDGET = 4;
// Each shadow takes a texture unit: with 4 for the house materials and 1 for LightRooms, GPUs with 16 (Macs) fail past this
const SHADOW_RISK = 11;

const PANEL = `
  <header class="lights-header">
    <div><p>HUSH</p><h1>Éclairage</h1></div>
    <a href="#">Retour au jeu</a>
  </header>
  <div class="lights-workspace">
    <nav class="lights-tabs" aria-label="Vue des réglages">
      <button type="button" data-view="room" aria-pressed="true">Par pièce</button>
      <button type="button" data-view="overview" aria-pressed="false">Vue d’ensemble</button>
    </nav>
    <section class="lights-ambient" aria-label="Lumière ambiante">
      <h2>Ambiance globale</h2>
      <div class="lights-ambient-fields"></div>
      <p class="lights-shadow-count"></p>
      <p class="lights-fps" aria-live="off"></p>
    </section>
    <div class="lights-scroll">
      <div class="lights-room-picker">
        <label for="lights-room">Pièce</label>
        <div>
          <select id="lights-room"></select>
          <button type="button" data-room-step="-1" aria-label="Pièce précédente">‹</button>
          <button type="button" data-room-step="1" aria-label="Pièce suivante">›</button>
        </div>
      </div>
      <details class="lights-presets">
        <summary>Types de lumière</summary>
        <div class="lights-presets-list"></div>
      </details>
      <section class="lights-position" aria-label="Position de la lampe" hidden>
        <div class="lights-position-header">
          <h2></h2>
          <button type="button" data-aim>Viser</button>
        </div>
        <div class="lights-position-fields">
          <label class="lights-field"><span>X</span><input aria-label="Position X en mètres" type="number" step="0.05" data-axis="0"></label>
          <label class="lights-field"><span>Y</span><input aria-label="Position Y en mètres" type="number" step="0.05" data-axis="1"></label>
          <label class="lights-field"><span>Z</span><input aria-label="Position Z en mètres" type="number" step="0.05" data-axis="2"></label>
        </div>
        <p>Repère du jeu · Y vertical · Lumière omnidirectionnelle</p>
      </section>
      <section class="lights-content" aria-label="Réglages des lampes"></section>
    </div>
    <footer class="lights-footer">
      <button class="lights-primary" type="button" data-copy>Copier tous les réglages</button>
      <button type="button" data-reset>Réinitialiser</button>
      <details class="lights-exchange">
        <summary>Importer ou consulter le JSON</summary>
        <label for="lights-profile">JSON des réglages</label>
        <textarea id="lights-profile" rows="5" spellcheck="false"></textarea>
        <button type="button" data-import>Importer les réglages</button>
      </details>
      <p class="lights-status" role="status"></p>
    </footer>
  </div>
`;

export default class LightsEditor {
  private readonly root = document.createElement("aside");
  private readonly viewportHint = document.createElement("div");
  private readonly environment: Environment;
  private readonly house: House;
  private readonly houseLights: HouseLights;
  private readonly floorVisibility: FloorVisibility;
  private readonly lightRooms: LightRooms;
  private readonly doors: Doors;
  private readonly collisions: Collisions;
  private readonly player: Player;
  private readonly defaults: LightProfile;
  private readonly lights = new Map<string, HouseLight>();
  private readonly rooms: readonly LightingRoom[];
  private readonly roomSelect: HTMLSelectElement;
  private readonly content: HTMLElement;
  private readonly gizmo: LightPositionGizmo;
  private readonly positionInputs: readonly HTMLInputElement[];
  private readonly lightPosition = new THREE.Vector3();
  private profile: LightProfile;
  private roomIndex = 0;
  private overview = false;
  private isolated: string | null = null;
  private readonly groups = new Map<string, string[]>();
  private readonly switchedOff = new Set<string>();
  private selectedLamp: string | null = null;
  private readonly experience: Experience;
  private fpsLabel!: HTMLElement;
  private fpsTimer = 0;
  private readonly nanny: NannyBody;
  private showNanny = true;
  private readonly nannyPosition = new THREE.Vector3();
  private nannySpots: Record<string, LampPosition> = {};

  constructor(experience: Experience) {
    this.experience = experience;
    experience.renderer.dollVision.eyes.enabled = false;
    this.environment = new Environment();
    this.house = new House();
    this.houseLights = new HouseLights(
      this.house,
      this.environment.lights.ambientLight
    );
    this.floorVisibility = new FloorVisibility(this.house);
    // Lamps move and change here: their shadows follow every frame
    this.houseLights.settings.staticShadows = false;
    this.houseLights.setVisibility(
      (y) => this.floorVisibility.isVisibleAt(y),
      (y) => this.floorVisibility.floorAt(y)
    );
    this.collisions = new Collisions(this.house);
    // Before the doors swing their leaves: the room map seals each doorway from the hinge
    this.lightRooms = new LightRooms(this.house, this.collisions);
    this.doors = new Doors(this.house);
    this.player = new Player(this.collisions, this.house);
    this.nanny = new NannyBody(
      experience.scene,
      experience.resources.getGLTF("nanny")
    );
    this.houseLights.addDynamicCaster(this.nanny.instance, true);
    this.player.settings.bobHeight = 0;
    this.player.settings.bobSway = 0;
    this.player.settings.bobRoll = 0;
    this.player.settings.pitchLimit = 85;

    for (const light of this.houseLights.lights)
      this.lights.set(light.id, light);
    const assigned = new Set(ROOMS.flatMap((room) => Object.keys(room.lights)));
    const unassigned = [...this.lights.keys()].filter(
      (id) => !assigned.has(id)
    );
    this.rooms = unassigned.length
      ? [
          ...ROOMS,
          {
            ...ROOMS[0],
            id: "other",
            label: "Autres lampes",
            lights: Object.fromEntries(unassigned.map((id) => [id, id])),
          },
        ]
      : ROOMS;

    const ambient = this.environment.lights.ambientLight;
    this.defaults = {
      version: 1,
      ambient: {
        color: `#${ambient.color.getHexString()}`,
        intensity: ambient.intensity,
      },
      lights: Object.fromEntries(
        [...this.lights].map(([id, light]) => [
          id,
          {
            color: `#${light.instance.color.getHexString()}`,
            position: light.instance
              .getWorldPosition(this.lightPosition)
              .toArray(),
            intensity: light.intensity,
            distance: light.instance.distance,
            castShadow: light.instance.castShadow,
            shadowRadius: light.instance.shadow.radius,
            shadowIntensity: light.instance.shadow.intensity,
            flicker: light.flicker,
          },
        ])
      ),
      presets: {},
    };
    this.profile = structuredClone(this.defaults);
    const restored = this.restore();
    this.setGroups();
    try {
      this.nannySpots = JSON.parse(
        localStorage.getItem(NANNY_STORAGE_KEY) ?? "{}"
      ) as Record<string, LampPosition>;
    } catch {
      this.nannySpots = {};
    }

    this.root.className = "lights-panel";
    this.root.lang = "fr";
    this.root.setAttribute("aria-label", "Éditeur d’éclairage");
    this.root.innerHTML = PANEL;
    document.body.append(this.root);
    this.root.addEventListener("keydown", (event) => event.stopPropagation());

    this.viewportHint.className = "lights-viewport-hint";
    this.viewportHint.lang = "fr";
    this.viewportHint.textContent =
      "ZQSD / WASD pour se déplacer · Flèches pour regarder";
    experience.canvas.parentElement?.append(this.viewportHint);
    experience.canvas.setAttribute("aria-label", "Vue à hauteur du joueur");
    experience.canvas.tabIndex = 0;

    this.fpsLabel = this.ui(".lights-fps");
    this.roomSelect = this.ui("#lights-room");
    this.content = this.ui(".lights-content");
    this.positionInputs = [
      ...this.root.querySelectorAll<HTMLInputElement>("[data-axis]"),
    ];
    this.gizmo = new LightPositionGizmo(
      experience,
      (position) => this.moveSelection(position),
      () => this.saveSelection()
    );
    this.bindPanel();
    this.applyProfile();
    this.selectRoom(0);
    this.status(restored);
  }

  private setGroups(): void {
    const near = new THREE.Vector3();
    for (const room of this.rooms) {
      const ids = Object.keys(room.lights).filter((id) => this.lights.has(id));
      for (const id of ids) {
        if (this.groups.has(id)) continue;
        near.fromArray(this.profile.lights[id].position);
        const members = ids.filter(
          (other) =>
            !this.groups.has(other) &&
            near.distanceTo(
              this.lightPosition.fromArray(this.profile.lights[other].position)
            ) < GROUP_RADIUS
        );
        for (const member of members) this.groups.set(member, members);
      }
    }
  }

  private members(id: string): string[] {
    return this.groups.get(id) ?? [id];
  }

  // One entry per group, named after its bulbs
  private groupEntries(room: LightingRoom): [string, string][] {
    return Object.keys(room.lights)
      .filter((id) => this.lights.has(id) && this.members(id)[0] === id)
      .map((id) => [
        id,
        this.members(id)
          .map((member) => room.lights[member] ?? member)
          .join(" + "),
      ]);
  }

  private ui<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  private bindPanel(): void {
    this.root
      .querySelectorAll<HTMLButtonElement>("[data-view]")
      .forEach((button) => {
        button.addEventListener("click", () =>
          this.setOverview(button.dataset.view === "overview")
        );
      });
    for (const floor of FLOORS) {
      const group = document.createElement("optgroup");
      group.label = floor;
      this.rooms.forEach((room, index) => {
        if (room.floor === floor)
          group.append(new Option(room.label, String(index)));
      });
      this.roomSelect.append(group);
    }
    this.roomSelect.addEventListener("change", () =>
      this.selectRoom(Number(this.roomSelect.value))
    );
    this.root
      .querySelectorAll<HTMLButtonElement>("[data-room-step]")
      .forEach((button) => {
        button.addEventListener("click", () =>
          this.selectRoom(this.roomIndex + Number(button.dataset.roomStep))
        );
      });
    this.positionInputs.forEach((input, axis) => {
      input.addEventListener("input", () => {
        const selected = this.selectedPosition();
        if (!selected || !Number.isFinite(input.valueAsNumber)) return;
        const position: LampPosition = [...selected];
        position[axis] = input.valueAsNumber;
        this.moveSelection(position, input);
      });
      input.addEventListener("blur", () => this.updatePositionFields());
    });
    this.ui("[data-aim]").addEventListener("click", () => this.aimAtLamp());
    this.ui("[data-copy]").addEventListener("click", () => void this.copy());
    this.ui("[data-import]").addEventListener("click", () =>
      this.importProfile()
    );
    this.ui("[data-reset]").addEventListener("click", () => {
      if (
        !window.confirm(
          "Rétablir les réglages d’origine des lampes ? Les types enregistrés sont conservés."
        )
      )
        return;
      this.profile = {
        ...structuredClone(this.defaults),
        presets: this.profile.presets,
      };
      this.setIsolation(null);
      this.applyProfile();
      this.renderSettings();
      this.save("Réglages d’origine rétablis.");
    });
  }

  private selectRoom(index: number): void {
    this.roomIndex = THREE.MathUtils.clamp(index, 0, this.rooms.length - 1);
    const room = this.rooms[this.roomIndex];
    const position = new THREE.Vector3(...room.position);
    this.collisions.resolve(
      position,
      this.player.settings.radius,
      position.y + 0.05,
      position.y + this.player.settings.height
    );
    position.y =
      this.collisions.getFloorHeight(position.x, position.z, position.y) ??
      position.y;
    this.placeNanny(room, position);
    this.player.setPose(position, this.backOff(position, room.yaw));
    this.roomSelect.value = String(this.roomIndex);
    this.ui<HTMLButtonElement>('[data-room-step="-1"]').disabled =
      this.roomIndex === 0;
    this.ui<HTMLButtonElement>('[data-room-step="1"]').disabled =
      this.roomIndex === this.rooms.length - 1;
    this.setIsolation(null);
    this.selectLamp(null);
    this.renderSettings();
  }

  // Under the ceiling lamp when the room has one, else halfway to the wall in front of the view
  private placeNanny(room: LightingRoom, view: THREE.Vector3): void {
    const spot = this.nannySpots[room.id];
    if (spot) {
      this.nannyPosition.fromArray(spot);
      this.poseNanny(view);
      return;
    }
    const ceiling = Object.keys(room.lights).find(
      (id) => /suspendu|lustre/.test(id) && this.lights.has(id)
    );
    if (ceiling) {
      this.lights.get(ceiling)!.instance.getWorldPosition(this.nannyPosition);
    } else {
      const dx = -Math.sin(room.yaw);
      const dz = -Math.cos(room.yaw);
      const probeY = view.y + 1;
      let reach = 0;
      while (
        reach < 8 &&
        !this.collisions.blocksPoint(
          view.x + dx * (reach + 0.1),
          view.z + dz * (reach + 0.1),
          probeY,
          0.3,
          WALL
        )
      )
        reach += 0.1;
      const distance = Math.max(reach / 2, 1.2);
      this.nannyPosition.set(view.x + dx * distance, 0, view.z + dz * distance);
    }
    this.nannyPosition.y = view.y;
    this.poseNanny(view);
  }

  // On the floor under her position, facing the view
  private poseNanny(view: THREE.Vector3 = this.player.position): void {
    this.nannyPosition.y =
      this.collisions.getFloorHeight(
        this.nannyPosition.x,
        this.nannyPosition.z,
        this.nannyPosition.y + 0.5
      ) ?? this.nannyPosition.y;
    const yaw = Math.atan2(
      view.x - this.nannyPosition.x,
      view.z - this.nannyPosition.z
    );
    this.nanny.setPose(this.nannyPosition, yaw + Math.PI, 0);
    this.nanny.instance.visible = this.showNanny;
  }

  // A view right next to the nanny shows nothing of her shadows: step back, facing her
  private backOff(view: THREE.Vector3, yaw: number): number {
    if (!this.showNanny) return yaw;
    const dx = view.x - this.nannyPosition.x;
    const dz = view.z - this.nannyPosition.z;
    const distance = Math.hypot(dx, dz);
    if (distance >= NANNY_VIEW_DISTANCE || distance < 0.01) return yaw;
    const radius = this.player.settings.radius;
    let reach = distance;
    while (
      reach < NANNY_VIEW_DISTANCE &&
      !this.collisions.blocksPoint(
        this.nannyPosition.x + (dx / distance) * (reach + 0.1),
        this.nannyPosition.z + (dz / distance) * (reach + 0.1),
        view.y + 0.5,
        radius
      )
    )
      reach += 0.1;
    view.x = this.nannyPosition.x + (dx / distance) * reach;
    view.z = this.nannyPosition.z + (dz / distance) * reach;
    return Math.atan2(dx, dz);
  }

  private setOverview(overview: boolean): void {
    this.overview = overview;
    document.body.classList.toggle("lights-mode--overview", overview);
    this.ui(".lights-room-picker").hidden = overview;
    for (const button of this.root.querySelectorAll<HTMLButtonElement>(
      "[data-view]"
    )) {
      button.setAttribute(
        "aria-pressed",
        String((button.dataset.view === "overview") === overview)
      );
    }
    this.renderSettings();
  }

  private renderSettings(): void {
    const ambient = this.profile.ambient;
    this.ui(".lights-ambient-fields").replaceChildren(
      this.field(
        "Couleur ambiante",
        this.colorInput(ambient.color, (value) =>
          this.editAmbient("color", value)
        )
      ),
      this.field(
        "Intensité ambiante",
        this.numberInput(ambient.intensity, AMBIENT_MAX, (value) =>
          this.editAmbient("intensity", value)
        )
      )
    );
    this.renderPresets();
    this.content.replaceChildren();
    if (this.overview) this.renderOverview();
    else this.renderRoom(this.rooms[this.roomIndex]);
    this.updateStatusControls();
    this.updatePositionFields();
  }

  private renderRoom(room: LightingRoom): void {
    const heading = document.createElement("h2");
    heading.className = "lights-room-heading";
    heading.textContent = room.label;
    this.content.append(
      heading,
      this.field(
        "Nounou au centre",
        this.checkbox(this.showNanny, (value) => {
          this.showNanny = value;
          this.nanny.instance.visible = value;
          if (!value && this.selectedLamp === NANNY) this.selectLamp(null);
        })
      ),
      this.nannyActions()
    );
    const roomLamps = this.groupEntries(room).map(([id]) => id);
    const roomPresets = this.presetSelect(
      "Appliquer à toute la pièce…",
      (name) => roomLamps.forEach((id) => this.applyPreset(id, name))
    );
    if (roomPresets && roomLamps.length) this.content.append(roomPresets);
    let count = 0;
    for (const [id, label] of this.groupEntries(room)) {
      const card = document.createElement("fieldset");
      card.className = "lights-card";
      const title = document.createElement("legend");
      title.textContent = label;
      const fields = document.createElement("div");
      fields.className = "lights-lamp-fields";
      fields.append(
        ...this.lampFields(id).map(([name, control]) =>
          this.field(name, control)
        )
      );
      card.append(title, fields, this.lampActions(id));
      this.content.append(card);
      count++;
    }
    if (count === 0) {
      const empty = document.createElement("p");
      empty.className = "lights-empty";
      empty.textContent = "Aucune lampe attribuée à cette pièce.";
      this.content.append(empty);
    }
  }

  private renderOverview(): void {
    const table = document.createElement("table");
    table.className = "lights-table";
    const header = table.createTHead().insertRow();
    for (const label of [
      "Lampe",
      "Couleur",
      "Intensité",
      "Portée (m)",
      "Ombres",
      "Douceur",
      "Opacité (%)",
      "Scintillement",
      "Actions",
    ]) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = label;
      header.append(th);
    }
    for (const room of this.rooms) {
      const lamps = this.groupEntries(room);
      if (!lamps.length) continue;
      const group = table.createTBody();
      const heading = document.createElement("th");
      heading.colSpan = 9;
      heading.scope = "rowgroup";
      heading.textContent =
        room.floor === room.label
          ? room.label
          : `${room.floor} · ${room.label}`;
      group.insertRow().append(heading);
      for (const [id, label] of lamps) {
        const row = group.insertRow();
        const name = document.createElement("th");
        name.scope = "row";
        name.textContent = label;
        row.append(name);
        for (const [field, control] of this.lampFields(id)) {
          control.setAttribute(
            "aria-label",
            `${room.label}, ${label} — ${field}`
          );
          row.insertCell().append(control);
        }
        row.insertCell().append(this.lampActions(id));
      }
    }
    this.content.append(table);
  }

  private lampFields(id: string): [string, HTMLInputElement][] {
    const lamp = this.profile.lights[id];
    return [
      [
        "Couleur",
        this.colorInput(lamp.color, (value) =>
          this.editLamp(id, "color", value)
        ),
      ],
      [
        "Intensité",
        this.numberInput(lamp.intensity, INTENSITY_MAX, (value) =>
          this.editLamp(id, "intensity", value)
        ),
      ],
      [
        "Portée (m)",
        this.numberInput(lamp.distance, DISTANCE_MAX, (value) =>
          this.editLamp(id, "distance", value)
        ),
      ],
      [
        "Ombres",
        this.checkbox(lamp.castShadow, (value) =>
          this.editLamp(id, "castShadow", value)
        ),
      ],
      [
        "Douceur",
        this.numberInput(
          lamp.shadowRadius,
          SHADOW_RADIUS_MAX,
          (value) => this.editLamp(id, "shadowRadius", value),
          0.25
        ),
      ],
      [
        "Opacité (%)",
        this.numberInput(
          lamp.shadowIntensity * 100,
          100,
          (value) => this.editLamp(id, "shadowIntensity", value / 100),
          1
        ),
      ],
      [
        "Scintillement",
        this.checkbox(lamp.flicker, (value) =>
          this.editLamp(id, "flicker", value)
        ),
      ],
    ];
  }

  private field(title: string, control: HTMLInputElement): HTMLLabelElement {
    const label = document.createElement("label");
    label.className = "lights-field";
    const text = document.createElement("span");
    text.textContent = title;
    label.append(text, control);
    return label;
  }

  private colorInput(
    value: string,
    apply: (value: string) => void
  ): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "color";
    input.value = value;
    input.addEventListener("input", () => apply(input.value));
    return input;
  }

  private numberInput(
    value: number,
    max: number,
    apply: (value: number) => void,
    step = 0.05
  ): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    let lastValid = value;
    input.addEventListener("input", () => {
      const next = input.valueAsNumber;
      if (!Number.isFinite(next) || next < 0 || next > max) return;
      lastValid = next;
      apply(next);
    });
    input.addEventListener("blur", () => {
      input.value = String(lastValid);
    });
    return input;
  }

  private checkbox(
    value: boolean,
    apply: (value: boolean) => void
  ): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = value;
    input.addEventListener("change", () => apply(input.checked));
    return input;
  }

  private nannyActions(): HTMLElement {
    const actions = document.createElement("div");
    actions.className = "lights-lamp-actions";
    const move = document.createElement("button");
    move.type = "button";
    move.dataset.moveLamp = NANNY;
    move.textContent = "Déplacer la nounou";
    move.setAttribute("aria-pressed", String(this.selectedLamp === NANNY));
    move.addEventListener("click", () =>
      this.selectLamp(this.selectedLamp === NANNY ? null : NANNY)
    );
    const reset = document.createElement("button");
    reset.type = "button";
    reset.textContent = "Replacer";
    reset.addEventListener("click", () => {
      const room = this.rooms[this.roomIndex];
      delete this.nannySpots[room.id];
      this.saveNannySpots();
      this.placeNanny(room, this.player.position);
      if (this.selectedLamp === NANNY)
        this.gizmo.setPosition(this.nannyPosition.toArray());
      this.updatePositionFields();
    });
    actions.append(move, reset);
    return actions;
  }

  private saveSelection(): void {
    if (this.selectedLamp === NANNY) this.saveNannySpots();
    else this.save();
  }

  private saveNannySpots(): void {
    try {
      localStorage.setItem(NANNY_STORAGE_KEY, JSON.stringify(this.nannySpots));
    } catch {
      // The spots are only a viewing aid: losing them is harmless
    }
  }

  private lampActions(id: string): HTMLElement {
    const actions = document.createElement("div");
    actions.className = "lights-lamp-actions";
    const move = document.createElement("button");
    move.type = "button";
    move.dataset.moveLamp = id;
    move.textContent = "Déplacer";
    move.setAttribute("aria-pressed", String(this.selectedLamp === id));
    move.addEventListener("click", () =>
      this.selectLamp(this.selectedLamp === id ? null : id)
    );
    const save = document.createElement("button");
    save.type = "button";
    save.textContent = "Enregistrer comme type";
    save.addEventListener("click", () => this.savePreset(id));
    actions.append(this.switchButton(id), this.isolateButton(id), move, save);
    const apply = this.presetSelect("Appliquer un type…", (name) =>
      this.applyPreset(id, name)
    );
    if (apply) actions.append(apply);
    return actions;
  }

  private presetSelect(
    placeholder: string,
    onPick: (name: string) => void
  ): HTMLSelectElement | null {
    const names = Object.keys(this.profile.presets);
    if (!names.length) return null;
    const select = document.createElement("select");
    select.className = "lights-preset-select";
    select.setAttribute("aria-label", placeholder);
    select.append(new Option(placeholder, ""));
    for (const name of names) select.append(new Option(name, name));
    select.addEventListener("change", () => {
      if (select.value) onPick(select.value);
    });
    return select;
  }

  private renderPresets(): void {
    const names = Object.keys(this.profile.presets);
    const list = this.ui(".lights-presets-list");
    if (!names.length) {
      const empty = document.createElement("p");
      empty.textContent =
        "Aucun type. Règle une lampe puis « Enregistrer comme type ».";
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(
      ...names.map((name) => {
        const row = document.createElement("div");
        row.className = "lights-preset";
        const label = document.createElement("span");
        label.textContent = name;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Supprimer";
        remove.addEventListener("click", () => {
          delete this.profile.presets[name];
          this.renderSettings();
          this.save(`Type « ${name} » supprimé.`);
        });
        row.append(label, remove);
        return row;
      })
    );
  }

  private savePreset(id: string): void {
    const name = window.prompt("Nom du type de lumière :")?.trim();
    if (!name) return;
    if (
      Object.hasOwn(this.profile.presets, name) &&
      !window.confirm(`Remplacer le type « ${name} » ?`)
    )
      return;
    const { position: _position, ...preset } = this.profile.lights[id];
    this.profile.presets[name] = preset;
    this.renderSettings();
    this.save(`Type « ${name} » enregistré.`);
  }

  private applyPreset(id: string, name: string): void {
    const preset = this.profile.presets[name];
    if (!preset) return;
    for (const member of this.members(id)) {
      Object.assign(this.profile.lights[member], preset);
      this.applyLamp(member);
    }
    this.updateStatusControls();
    this.renderSettings();
    this.save(`Type « ${name} » appliqué.`);
  }

  private selectLamp(id: string | null): void {
    this.selectedLamp = id;
    this.gizmo.select(this.selectedPosition(), id !== NANNY);
    const panel = this.ui(".lights-position");
    panel.hidden = id === null;
    if (id === NANNY) {
      this.nanny.instance.visible = this.showNanny = true;
      this.ui(".lights-position h2").textContent = "Nounou";
      panel.scrollIntoView({ block: "nearest" });
    } else if (id !== null) {
      const room = this.rooms.find((room) => Object.hasOwn(room.lights, id));
      this.ui(".lights-position h2").textContent = this.members(id)
        .map((member) => room?.lights[member] ?? member)
        .join(" + ");
      panel.scrollIntoView({ block: "nearest" });
    }
    for (const button of this.content.querySelectorAll<HTMLButtonElement>(
      "[data-move-lamp]"
    )) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.moveLamp === id)
      );
    }
    this.updatePositionFields();
  }

  private updatePositionFields(exclude?: HTMLInputElement): void {
    const position = this.selectedPosition();
    if (position === null) return;
    this.positionInputs.forEach((input, axis) => {
      if (input !== exclude)
        input.value = String(Number(position[axis].toFixed(3)));
    });
  }

  private selectedPosition(): LampPosition | null {
    if (this.selectedLamp === null) return null;
    if (this.selectedLamp === NANNY) return this.nannyPosition.toArray();
    return this.profile.lights[this.selectedLamp].position;
  }

  private moveSelection(
    position: LampPosition,
    input?: HTMLInputElement
  ): void {
    if (this.selectedLamp === null) return;
    if (this.selectedLamp === NANNY) {
      this.nannyPosition.fromArray(position);
      this.poseNanny();
      this.nannySpots[this.rooms[this.roomIndex].id] =
        this.nannyPosition.toArray();
    } else {
      const previous = this.profile.lights[this.selectedLamp].position;
      const offset = position.map((value, axis) => value - previous[axis]);
      for (const member of this.members(this.selectedLamp)) {
        const lamp = this.profile.lights[member];
        lamp.position = lamp.position.map(
          (value, axis) => value + offset[axis]
        ) as LampPosition;
        this.applyPosition(member);
      }
    }
    this.updatePositionFields(input);
    if (input) {
      this.gizmo.setPosition(this.selectedPosition()!);
      this.saveSelection();
    }
  }

  private applyPosition(id: string): void {
    const { instance } = this.lights.get(id)!;
    this.lightPosition.fromArray(this.profile.lights[id].position);
    instance.parent?.worldToLocal(this.lightPosition);
    instance.position.copy(this.lightPosition);
  }

  private aimAtLamp(): void {
    const selected = this.selectedPosition();
    if (selected === null) return;
    const [x, y, z] = selected;
    const { position, settings } = this.player;
    const dx = x - position.x;
    const dz = z - position.z;
    this.player.yaw = Math.atan2(-dx, -dz);
    this.player.pitch = Math.atan2(
      y - position.y - settings.eyeHeight,
      Math.hypot(dx, dz)
    );
  }

  private isolateButton(id: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.isolate = id;
    button.addEventListener("click", () =>
      this.setIsolation(this.isolated === id ? null : id)
    );
    return button;
  }

  private applyMuted(): void {
    const kept = this.isolated === null ? null : this.members(this.isolated);
    for (const [lightId, light] of this.lights)
      light.muted =
        this.switchedOff.has(lightId) ||
        (kept !== null && !kept.includes(lightId));
  }

  private switchButton(id: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    const render = () => {
      const off = this.switchedOff.has(id);
      button.textContent = off ? "Allumer" : "Éteindre";
      button.setAttribute("aria-pressed", String(off));
    };
    button.addEventListener("click", () => {
      const off = !this.switchedOff.has(id);
      for (const member of this.members(id))
        if (off) this.switchedOff.add(member);
        else this.switchedOff.delete(member);
      this.applyMuted();
      render();
    });
    render();
    return button;
  }

  private setIsolation(id: string | null): void {
    this.isolated = id;
    this.applyMuted();
    this.applyAmbient();
    this.updateStatusControls();
  }

  private updateStatusControls(): void {
    const count = Object.values(this.profile.lights).filter(
      (lamp) => lamp.castShadow
    ).length;
    const label = this.ui(".lights-shadow-count");
    label.textContent =
      (count === 1 ? "1 lampe avec ombres" : `${count} lampes avec ombres`) +
      (count > SHADOW_RISK
        ? ` : au-delà de ${SHADOW_RISK}, certains GPU (Mac) n’affichent plus la maison.`
        : count > SHADOW_BUDGET
          ? ` : au-delà de ${SHADOW_BUDGET}, coûteux sur la borne.`
          : "");
    label.classList.toggle("is-warning", count > SHADOW_BUDGET);
    for (const button of this.root.querySelectorAll<HTMLButtonElement>(
      "[data-isolate]"
    )) {
      const isolated = this.isolated === button.dataset.isolate;
      button.setAttribute("aria-pressed", String(isolated));
      button.textContent = isolated ? "Tout rallumer" : "Isoler";
    }
  }

  private editAmbient<K extends keyof AmbientSettings>(
    key: K,
    value: AmbientSettings[K]
  ): void {
    this.profile.ambient[key] = value;
    this.applyAmbient();
    this.save();
  }

  private editLamp<K extends keyof LampSettings>(
    id: string,
    key: K,
    value: LampSettings[K]
  ): void {
    for (const member of this.members(id)) {
      this.profile.lights[member][key] = value;
      this.applyLamp(member);
    }
    if (key === "castShadow") this.updateStatusControls();
    this.save();
  }

  private applyProfile(): void {
    this.applyAmbient();
    for (const id of this.lights.keys()) {
      this.applyLamp(id);
      this.applyPosition(id);
    }
    if (this.selectedLamp !== null) {
      this.gizmo.setPosition(this.selectedPosition()!);
    }
  }

  private applyAmbient(): void {
    const light = this.environment.lights.ambientLight;
    light.color.set(this.profile.ambient.color);
    light.intensity =
      this.isolated === null ? this.profile.ambient.intensity : 0;
  }

  private applyLamp(id: string): void {
    const light = this.lights.get(id)!;
    const settings = this.profile.lights[id];
    light.intensity = settings.intensity;
    light.instance.color.set(settings.color);
    if (light.instance.distance !== settings.distance)
      this.houseLights.setDistance(light, settings.distance);
    light.instance.castShadow = settings.castShadow;
    light.instance.shadow.radius = settings.shadowRadius;
    light.instance.shadow.intensity = settings.shadowIntensity;
    light.flicker = settings.flicker;
  }

  private restore(): string {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        this.profile = readProfile(saved, this.defaults);
        return "Réglages locaux restaurés.";
      }
      return "Sauvegarde automatique dans ce navigateur.";
    } catch {
      return "Réglages locaux indisponibles. L’export JSON reste accessible.";
    }
  }

  private status(message: string): void {
    const status = this.ui(".lights-status");
    if (status.textContent !== message) status.textContent = message;
  }

  private save(message = "Réglages sauvegardés dans ce navigateur."): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.profile));
      this.status(message);
    } catch {
      this.status(
        "Sauvegarde locale indisponible. Copie le JSON pour garder tes réglages."
      );
    }
  }

  private async copy(): Promise<void> {
    const json = JSON.stringify(this.profile, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      this.status("Réglages copiés.");
    } catch {
      const field = this.ui<HTMLTextAreaElement>("#lights-profile");
      this.ui<HTMLDetailsElement>(".lights-exchange").open = true;
      field.value = json;
      field.focus();
      field.select();
      this.status("JSON sélectionné. Utilise le raccourci de copie.");
    }
  }

  private importProfile(): void {
    try {
      this.profile = readProfile(
        this.ui<HTMLTextAreaElement>("#lights-profile").value,
        this.defaults
      );
    } catch (error) {
      this.status(
        error instanceof SyntaxError
          ? "JSON invalide."
          : (error as Error).message
      );
      return;
    }
    this.setIsolation(null);
    this.applyProfile();
    this.renderSettings();
    this.save("Réglages importés.");
  }

  public update(): void {
    this.fpsTimer -= this.experience.time.delta;
    if (this.fpsTimer <= 0) {
      this.fpsTimer = 0.25;
      const { fps, drawCalls } = this.experience.renderer.stats;
      this.fpsLabel.textContent = `${Math.round(fps)} FPS · ${drawCalls} draw calls`;
    }
    this.nanny.animate("idle", 0, this.experience.time.delta);
    this.houseLights.update();
    if (!this.gizmo.dragging) this.player.update(false);
    this.floorVisibility.update();
    this.houseLights.updateView();
  }

  public destroy(): void {
    this.gizmo.destroy();
    this.player.destroy();
    this.nanny.destroy();
    this.doors.destroy();
    this.houseLights.destroy();
    this.floorVisibility.destroy();
    this.lightRooms.destroy();
    this.house.destroy();
    this.environment.destroy();
    this.viewportHint.remove();
    this.root.remove();
  }
}
