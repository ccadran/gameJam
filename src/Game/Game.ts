import Experience from "../Experience/Experience";
import type Resources from "../Utils/Resources";
import World from "./World/World";

export default class Game {
  private resources: Resources;
  private world: World | null = null;

  constructor() {
    this.resources = new Experience().resources;

    this.resources.on("ready", () => {
      this.start();
    });
  }

  private start(): void {
    this.world = new World();
  }

  public reset(): void {
    this.world?.destroy();
    this.start();
  }

  public update(): void {
    this.world?.update();
  }

  public destroy(): void {
    this.resources.off("ready");
    this.world?.destroy();
    this.world = null;
  }
}
