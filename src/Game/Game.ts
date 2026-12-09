import Experience from "../Experience/Experience";
import World from "./World/World";

export default class Game {
  private world: World | null = null;
  private unsubscribeReady: () => void;

  constructor() {
    const resources = new Experience().resources;

    this.unsubscribeReady = resources.on("ready", () => {
      this.world = new World();
    });
  }

  public reset(): void {
    this.world?.reset();
  }

  public update(): void {
    this.world?.update();
  }

  public destroy(): void {
    this.unsubscribeReady();
    this.world?.destroy();
    this.world = null;
  }
}
