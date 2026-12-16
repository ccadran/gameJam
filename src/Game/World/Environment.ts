import Lights from "./Lights";

export default class Environment {
  public readonly lights = new Lights();

  public destroy(): void {
    this.lights.destroy();
  }
}
