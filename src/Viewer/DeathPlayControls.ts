import * as THREE from "three";

const ARENA_RADIUS = 9.5;
const EYE_HEIGHT = 1.1;
const MAX_PITCH = THREE.MathUtils.degToRad(45);
const FORM_FIELDS = ["INPUT", "TEXTAREA", "SELECT"];

// The doll and the nanny on the floor of the death playground: the doll is
// driven with the keyboard (physical ZQSD / WASD, arrows to look), the nanny
// walks straight to it. Facing -Z is yaw 0 for both.
export default class DeathPlayControls {
  public readonly settings = {
    chase: true,
    dollSpeed: 1.2,
    nannySpeed: 1.5,
    nannyTurnRate: 3,
    lookRate: 1.8,
  };

  public readonly doll = new THREE.Vector3();
  public dollYaw = 0;
  public dollPitch = 0;
  public readonly nanny = new THREE.Vector3();
  public nannyYaw = 0;
  public nannyMoving = false;

  private readonly keys = new Set<string>();
  private readonly euler = new THREE.Euler(0, 0, 0, "YXZ");

  constructor() {
    window.addEventListener("keydown", (e) => {
      if (!FORM_FIELDS.includes((e.target as HTMLElement).tagName))
        this.keys.add(e.code);
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => this.keys.clear());
  }

  public reset(): void {
    this.doll.set(0, 0, 4);
    this.dollYaw = 0;
    this.dollPitch = 0;
    this.nanny.set(0, 0, 0);
    this.nannyYaw = Math.PI;
    this.nannyMoving = false;
  }

  public pressed(code: string): boolean {
    return this.keys.has(code);
  }

  public moveDoll(delta: number): void {
    const s = this.settings;
    const turn =
      Number(this.pressed("ArrowLeft")) - Number(this.pressed("ArrowRight"));
    const tilt =
      Number(this.pressed("ArrowUp")) - Number(this.pressed("ArrowDown"));
    this.dollYaw += turn * s.lookRate * delta;
    this.dollPitch = THREE.MathUtils.clamp(
      this.dollPitch + tilt * s.lookRate * delta,
      -MAX_PITCH,
      MAX_PITCH
    );

    const forward = Number(this.pressed("KeyW")) - Number(this.pressed("KeyS"));
    const strafe = Number(this.pressed("KeyD")) - Number(this.pressed("KeyA"));
    const length = Math.hypot(forward, strafe);
    if (length === 0) return;
    const step = (s.dollSpeed * delta) / length;
    const sin = Math.sin(this.dollYaw);
    const cos = Math.cos(this.dollYaw);
    this.doll.x += (-sin * forward + cos * strafe) * step;
    this.doll.z += (-cos * forward - sin * strafe) * step;
    const radius = Math.hypot(this.doll.x, this.doll.z);
    if (radius > ARENA_RADIUS) this.doll.multiplyScalar(ARENA_RADIUS / radius);
  }

  // She turns on the spot while the doll is far off her heading, then walks
  public moveNanny(delta: number): void {
    const s = this.settings;
    const wanted = this.yawTowardsDoll();
    const error =
      THREE.MathUtils.euclideanModulo(
        wanted - this.nannyYaw + Math.PI,
        Math.PI * 2
      ) - Math.PI;
    const turn = s.nannyTurnRate * delta;
    this.nannyYaw += THREE.MathUtils.clamp(error, -turn, turn);
    this.nannyMoving = Math.abs(error) < Math.PI / 3;
    if (!this.nannyMoving) return;
    this.nanny.x += -Math.sin(this.nannyYaw) * s.nannySpeed * delta;
    this.nanny.z += -Math.cos(this.nannyYaw) * s.nannySpeed * delta;
  }

  public distance(): number {
    return Math.hypot(this.doll.x - this.nanny.x, this.doll.z - this.nanny.z);
  }

  public yawTowardsDoll(): number {
    return Math.atan2(
      -(this.doll.x - this.nanny.x),
      -(this.doll.z - this.nanny.z)
    );
  }

  public dollPose(position: THREE.Vector3, quaternion: THREE.Quaternion): void {
    position.set(this.doll.x, EYE_HEIGHT, this.doll.z);
    quaternion.setFromEuler(this.euler.set(this.dollPitch, this.dollYaw, 0));
  }
}
