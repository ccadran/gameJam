import * as THREE from "three";
import NannyBody, { type NannyClip } from "../Game/Nanny/NannyBody";

// Replays the nanny's in-game behaviours on her real NannyBody, with the same
// movement and body maths as Nanny.move / updateBody, without the house or the AI.
// Values mirror Nanny.settings defaults; keep them in sync when tuning the game.

type Step =
  | { kind: "idle"; duration: number }
  | { kind: "walk"; duration: number; speed: number; turn?: number }
  | {
      kind: "goto";
      distance: number;
      speed: number;
      turn: number;
      clip?: NannyClip;
    }
  | { kind: "listen"; duration: number }
  | { kind: "scream"; duration: number }
  | { kind: "capture"; turn: number; hold: number };

export const NANNY_SEQUENCES = {
  patrol: "Patrol (walk, arc turn, pause, pivot)",
  scream: "Scream while patrolling",
  investigate: "Investigate then listen",
  investigateRun: "Investigate running (run clip, not in game yet)",
  capture: "Listen then capture from behind",
} as const;
export type NannySequence = keyof typeof NANNY_SEQUENCES;

const DEG = THREE.MathUtils.DEG2RAD;
const WALKING_SPEED = 0.05;
const INVESTIGATE_APPROACH_RATE = 1.25;
const CAPTURE_MAX_TURN_TIME = 0.3;
const CAPTURE_TURN_THRESHOLD = 8 * DEG;
const CAPTURE_LEAN_TIME = 0.22;
const CAPTURE_LEAN_ANGLE = 35 * DEG;

export default class NannySequences {
  public readonly settings = {
    patrolSpeed: 0.7,
    investigateSpeed: 1.4,
    // Only used by the running sequence: the game doesn't play the run clip yet
    runSpeed: 2.3,
    turnSpeed: 160,
    turnAcceleration: 5,
    arcTurn: 0.35,
    pivotStride: 0.25,
    twistAmount: 0.6,
    twistMax: 50,
    twistSpeed: 5,
    leanAngle: 25,
    leanSpeed: 3,
    listenDuration: 2.1,
    listenDistance: 1.2,
    // Length of sounds/nanny/scream.ogg, which times the scream in game
    screamDuration: 2.93,
    loop: true,
  };

  public current: NannySequence | null = null;
  public stepLabel = "";
  // Metres she moved this frame, for the viewer's moving floor
  public readonly moved = new THREE.Vector2();

  private body: NannyBody;
  private steps: Step[] = [];
  private stepIndex = 0;
  private stepTime = 0;
  private stepStartYaw = 0;
  private remaining = 0;
  private position = new THREE.Vector3();
  private yaw = 0;
  private speed = 0;
  private yawVelocity = 0;
  private turn = 0;
  private lean = 0;
  private twist = 0;

  constructor(body: NannyBody) {
    this.body = body;
  }

  public play(name: NannySequence): void {
    this.current = name;
    this.steps = this.build(name);
    this.yaw = 0;
    this.speed = 0;
    this.yawVelocity = 0;
    this.lean = 0;
    this.twist = 0;
    this.body.reset();
    this.startStep(0);
  }

  public stop(): void {
    this.current = null;
    this.stepLabel = "";
    this.body.reset();
  }

  private build(name: NannySequence): Step[] {
    const s = this.settings;
    const patrol = s.patrolSpeed;
    switch (name) {
      case "patrol":
        return [
          { kind: "idle", duration: 1 },
          { kind: "walk", duration: 3, speed: patrol },
          { kind: "walk", duration: 3, speed: patrol, turn: 90 },
          { kind: "idle", duration: 1.2 },
          { kind: "walk", duration: 4, speed: patrol, turn: -160 },
        ];
      case "scream":
        return [
          { kind: "walk", duration: 2.5, speed: patrol },
          { kind: "scream", duration: s.screamDuration },
          { kind: "walk", duration: 2.5, speed: patrol },
        ];
      case "investigate":
        return [
          { kind: "walk", duration: 2, speed: patrol },
          { kind: "goto", distance: 5, speed: s.investigateSpeed, turn: 120 },
          { kind: "listen", duration: s.listenDuration },
          { kind: "walk", duration: 3, speed: patrol, turn: 180 },
        ];
      case "investigateRun":
        return [
          { kind: "walk", duration: 2, speed: patrol },
          {
            kind: "goto",
            distance: 6,
            speed: s.runSpeed,
            turn: 120,
            clip: "run",
          },
          { kind: "listen", duration: s.listenDuration },
          { kind: "walk", duration: 3, speed: patrol, turn: 180 },
        ];
      case "capture":
        return [
          { kind: "walk", duration: 1.5, speed: patrol },
          { kind: "listen", duration: 1 },
          { kind: "capture", turn: 150, hold: 1 },
        ];
    }
  }

  private startStep(index: number): void {
    if (index >= this.steps.length) {
      if (!this.settings.loop || !this.current) return this.stop();
      // Loops from where she stands, instead of snapping back
      this.steps = this.build(this.current);
      index = 0;
    }
    this.stepIndex = index;
    this.stepTime = 0;
    this.stepStartYaw = this.yaw;
    const step = this.steps[index];
    this.remaining = step.kind === "goto" ? step.distance : 0;
    this.stepLabel = `${index + 1}/${this.steps.length} ${step.kind}`;
  }

  public update(delta: number): void {
    this.moved.set(0, 0);
    if (!this.current) return;

    const step = this.steps[this.stepIndex];
    this.stepTime += delta;
    let clip: NannyClip | null = null;
    let captureLean = 0;
    let listening = false;

    switch (step.kind) {
      case "idle":
        this.stand();
        if (this.stepTime >= step.duration) this.next();
        break;
      case "walk":
        this.move(
          step.speed,
          this.stepStartYaw + (step.turn ?? 0) * DEG,
          delta
        );
        if (this.stepTime >= step.duration) this.next();
        break;
      case "goto": {
        const s = this.settings;
        // In game she slows near the noise so she can turn tightly enough
        const distance = this.remaining + s.listenDistance;
        const speed = Math.min(
          step.speed,
          distance * INVESTIGATE_APPROACH_RATE
        );
        this.remaining -= this.move(
          speed,
          this.stepStartYaw + step.turn * DEG,
          delta
        );
        // Back to the walk once she slows down for the noise
        if (step.clip && speed > s.patrolSpeed) clip = step.clip;
        if (this.remaining <= 0) this.next();
        break;
      }
      case "listen":
        this.stand();
        listening = true;
        clip = "listen";
        if (this.stepTime >= step.duration) this.next();
        break;
      case "scream":
        this.stand();
        break;
      case "capture": {
        this.stand();
        listening = true;
        clip = "listen";
        const angle = step.turn * DEG;
        const turnTime =
          Math.abs(angle) > CAPTURE_TURN_THRESHOLD
            ? (Math.abs(angle) / Math.PI) * CAPTURE_MAX_TURN_TIME
            : 0;
        const turnProgress =
          turnTime === 0
            ? 1
            : THREE.MathUtils.smoothstep(this.stepTime, 0, turnTime);
        this.yaw = this.stepStartYaw + angle * turnProgress;
        captureLean =
          CAPTURE_LEAN_ANGLE *
          THREE.MathUtils.smoothstep(
            this.stepTime - turnTime,
            0,
            CAPTURE_LEAN_TIME
          );
        if (this.stepTime >= turnTime + CAPTURE_LEAN_TIME + step.hold)
          this.next();
        break;
      }
    }

    const scream =
      step.kind === "scream"
        ? {
            elapsed: Math.min(this.stepTime, step.duration),
            duration: step.duration,
          }
        : null;
    this.updateBody(delta, clip, listening, captureLean, scream);
    if (scream && this.stepTime >= scream.duration) this.next();
  }

  private next(): void {
    this.startStep(this.stepIndex + 1);
  }

  private stand(): void {
    this.speed = 0;
    this.turn = 0;
    this.yawVelocity = 0;
  }

  // Same steering as Nanny.move, towards a heading instead of a waypoint
  private move(speed: number, heading: number, delta: number): number {
    const s = this.settings;
    const turn =
      THREE.MathUtils.euclideanModulo(
        heading - this.yaw + Math.PI,
        Math.PI * 2
      ) - Math.PI;
    this.turn = turn;
    const maxTurnSpeed = s.turnSpeed * DEG;
    const wantedTurnSpeed = THREE.MathUtils.clamp(
      turn * 3,
      -maxTurnSpeed,
      maxTurnSpeed
    );
    this.yawVelocity = THREE.MathUtils.damp(
      this.yawVelocity,
      wantedTurnSpeed,
      s.turnAcceleration,
      delta
    );
    this.yaw += THREE.MathUtils.clamp(
      this.yawVelocity * delta,
      -Math.abs(turn),
      Math.abs(turn)
    );
    const alignment = THREE.MathUtils.clamp(
      (Math.cos(turn) + s.arcTurn) / (1 + s.arcTurn),
      0,
      1
    );
    const step = speed * alignment * delta;
    this.moved.set(-Math.sin(this.yaw) * step, -Math.cos(this.yaw) * step);
    this.speed = delta > 0 ? step / delta : 0;
    return step;
  }

  // Same as Nanny.updateBody
  private updateBody(
    delta: number,
    forcedClip: NannyClip | null,
    listening: boolean,
    captureLean: number,
    scream: { elapsed: number; duration: number } | null
  ): void {
    const s = this.settings;
    this.lean = THREE.MathUtils.damp(
      this.lean,
      listening ? 1 : 0,
      s.leanSpeed,
      delta
    );
    const twistLimit = s.twistMax * DEG;
    const twistTarget =
      THREE.MathUtils.clamp(this.turn, -twistLimit, twistLimit) * s.twistAmount;
    this.twist = THREE.MathUtils.damp(
      this.twist,
      twistTarget,
      s.twistSpeed,
      delta
    );
    const stepping = this.speed + Math.abs(this.yawVelocity) * s.pivotStride;
    const clip =
      forcedClip ?? (stepping > WALKING_SPEED ? "walk" : ("idle" as NannyClip));
    this.body.animate(clip, stepping, delta);
    if (scream) this.body.applyScream(scream.elapsed, scream.duration);
    this.body.setPose(
      this.position,
      this.yaw,
      this.lean * s.leanAngle * DEG + captureLean,
      this.twist
    );
  }
}
