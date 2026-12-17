import * as THREE from "three";
import type { AttackBody } from "../Nanny/NannyBody";
import DeathCameraTrack from "./DeathCameraTrack";

const FORWARD = new THREE.Vector3(0, 0, -1);
const MAX_PITCH = THREE.MathUtils.degToRad(85);

const wrapAngle = (angle: number): number =>
  Math.atan2(Math.sin(angle), Math.cos(angle));

// The doll's camera while the nanny holds it, as a pure function of the attack time. Everything is
// in her own frame (x right, y up, she faces -Z): it starts as the doll's own view,
// then until `grabTime` stays there, then eases into the pose her hands give it (the keyframes
// offset it from her hands), and is always kept out of her dress, chest and head. The same maths
// as the death playground (`DeathPlayground`), without its caching: keep them in sync.
export default class DeathCamera {
  public readonly settings = {
    // Attack time at which she takes the doll, and how long the camera takes to join her hands
    grabTime: 0.2,
    pullDuration: 0.6,
    dressRadius: 0.55,
    chestRadius: 0.3,
    headRadius: 0.35,
  };

  public readonly track = new DeathCameraTrack();

  private readonly startPosition = new THREE.Vector3();
  private readonly startQuaternion = new THREE.Quaternion();
  private readonly heldPosition = new THREE.Vector3();
  private readonly heldQuaternion = new THREE.Quaternion();
  private readonly offset = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly push = new THREE.Vector3();
  private readonly front = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly euler = new THREE.Euler();

  // `startDistance`: how far in front of her the doll stands when the attack starts.
  // `freezeTime`: the attack time from which the keyframes stop (the clip is held there)
  public pose(
    time: number,
    body: AttackBody,
    eyeHeight: number,
    startDistance: number,
    freezeTime: number,
    position: THREE.Vector3,
    quaternion: THREE.Quaternion
  ): void {
    const s = this.settings;
    this.startPosition.set(0, eyeHeight, -startDistance);
    this.euler.set(0, Math.PI, 0, "YXZ");
    this.startQuaternion.setFromEuler(this.euler);

    position.copy(this.startPosition);
    quaternion.copy(this.startQuaternion);
    const x = (time - s.grabTime) / Math.max(s.pullDuration, 1e-3);
    if (x <= 0) return;

    const weight = THREE.MathUtils.smootherstep(x, 0, 1);
    this.heldPose(time, body, freezeTime);
    position.lerp(this.heldPosition, weight);
    quaternion.slerp(this.heldQuaternion, weight);
    this.keepOutOfBody(position, body);
  }

  private heldPose(time: number, body: AttackBody, freezeTime: number): void {
    this.track.evaluate(Math.min(time, freezeTime), this.offset, this.look);
    this.offset.z = -this.offset.z;
    this.heldPosition.copy(body.hands).add(this.offset);
    this.look.add(body.head);
    this.keepOutOfBody(this.heldPosition, body);
    this.orient(this.heldPosition, this.look, this.heldQuaternion);
  }

  private keepOutOfBody(position: THREE.Vector3, body: AttackBody): void {
    const s = this.settings;
    // The dress is a cylinder that fades out towards the chest, and the camera leaves it the way
    // she faces: radially, a camera above her hips would be thrown to her back as it crosses the
    // axis.
    const dressRadius =
      s.dressRadius *
      (1 -
        THREE.MathUtils.smoothstep(
          position.y,
          body.chest.y - 0.4,
          body.chest.y
        ));
    this.push.subVectors(position, body.hips);
    this.push.y = 0;
    const outside = this.push.lengthSq() - dressRadius * dressRadius;
    if (outside < 0) {
      this.front.copy(FORWARD);
      const along = this.push.dot(this.front);
      position.addScaledVector(
        this.front,
        -along + Math.sqrt(along * along - outside)
      );
    }
    this.pushOutOfSphere(position, body.chest, s.chestRadius, false);
    this.pushOutOfSphere(position, body.head, s.headRadius, true);
  }

  // Out of the sphere along a fixed way, never radially: with the hands overhead the camera
  // passes through the head's centre, where a radial push would throw it to the back of her head
  // in a single frame. Above the sphere's centre it leaves upwards (over her head, next to her
  // hands), below it, the way she faces.
  private pushOutOfSphere(
    position: THREE.Vector3,
    center: THREE.Vector3,
    radius: number,
    overHead: boolean
  ): void {
    this.push.subVectors(position, center);
    const outside = this.push.lengthSq() - radius * radius;
    if (outside >= 0) return;
    this.front.copy(FORWARD);
    if (overHead) {
      const up = THREE.MathUtils.smoothstep(this.push.y, -0.1, 0.15);
      this.front.lerp(this.up.set(0, 1, 0), up).normalize();
    }
    const along = this.push.dot(this.front);
    position.addScaledVector(
      this.front,
      -along + Math.sqrt(along * along - outside)
    );
  }

  // Yaw and pitch only, never roll. Looking nearly straight up, the yaw of the gaze is unstable
  // (a lookAt flips there), so it eases towards "facing her".
  private orient(
    position: THREE.Vector3,
    target: THREE.Vector3,
    quaternion: THREE.Quaternion
  ): void {
    this.view.subVectors(target, position).normalize();
    const horizontal = Math.hypot(this.view.x, this.view.z);
    const pitch = Math.min(Math.atan2(this.view.y, horizontal), MAX_PITCH);
    const gazeYaw = Math.atan2(-this.view.x, -this.view.z);
    const towardsHer = Math.PI;
    const weight = THREE.MathUtils.smoothstep(horizontal, 0.45, 0.95);
    const yaw = towardsHer + wrapAngle(gazeYaw - towardsHer) * weight;
    this.euler.set(pitch, yaw, 0, "YXZ");
    quaternion.setFromEuler(this.euler);
  }
}
