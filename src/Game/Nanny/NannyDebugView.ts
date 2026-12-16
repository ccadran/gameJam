import * as THREE from "three";
import Experience from "../../Experience/Experience";
import type NavGraph from "./NavGraph";

const RING_SEGMENTS = 64;

export default class NannyDebugView {
  private scene: THREE.Scene;
  private group = new THREE.Group();
  private links: THREE.LineSegments;
  private hearingRing: THREE.LineLoop;
  private killRing: THREE.LineLoop;
  private unsubscribeDebugCamera: () => void;

  constructor(graph: NavGraph) {
    const experience = new Experience();
    this.scene = experience.scene;

    this.links = this.createLinks(graph);
    this.hearingRing = this.createRing("#ffd400");
    this.killRing = this.createRing("#ff2020");
    this.group.add(this.links, this.hearingRing, this.killRing);
    this.scene.add(this.group);

    const camera = experience.camera;
    this.group.visible = camera.useDebugCamera;
    this.unsubscribeDebugCamera = camera.on("debugCameraChange", (active) => {
      this.group.visible = active;
    });
  }

  private createLinks(graph: NavGraph): THREE.LineSegments {
    const positions: number[] = [];
    const colors: number[] = [];
    const open = new THREE.Color("#30c0ff");
    const gated = new THREE.Color("#ff8020");
    graph.waypoints.forEach((waypoint, index) => {
      for (const link of waypoint.links) {
        if (link.to < index) continue;
        const to = graph.waypoints[link.to].position;
        positions.push(waypoint.position.x, waypoint.position.y + 0.05);
        positions.push(waypoint.position.z, to.x, to.y + 0.05, to.z);
        const color = link.gate ? gated : open;
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
      }
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3)
    );
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    return new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false })
    );
  }

  private createRing(color: THREE.ColorRepresentation): THREE.LineLoop {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < RING_SEGMENTS; i++) {
      const angle = (i / RING_SEGMENTS) * Math.PI * 2;
      points.push(new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)));
    }

    return new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color, depthTest: false })
    );
  }

  public update(
    position: THREE.Vector3,
    hearingRadius: number,
    killRadius: number
  ): void {
    if (!this.group.visible) return;

    this.placeRing(this.hearingRing, position, hearingRadius);
    this.placeRing(this.killRing, position, killRadius);
  }

  private placeRing(
    ring: THREE.LineLoop,
    position: THREE.Vector3,
    radius: number
  ): void {
    ring.position.set(position.x, position.y + 0.05, position.z);
    ring.scale.setScalar(radius);
  }

  public destroy(): void {
    this.unsubscribeDebugCamera();
    this.scene.remove(this.group);
    for (const line of [this.links, this.hearingRing, this.killRing]) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
  }
}
