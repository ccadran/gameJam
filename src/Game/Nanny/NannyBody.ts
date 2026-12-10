import * as THREE from "three";
import Experience from "../../Experience/Experience";

const HIP_HEIGHT = 0.95;

export default class NannyBody {
  public instance = new THREE.Group();

  private scene: THREE.Scene;
  private upper = new THREE.Group();
  private material: THREE.MeshStandardMaterial;
  private geometries: THREE.BufferGeometry[] = [];

  constructor(height: number) {
    this.scene = new Experience().scene;
    this.material = new THREE.MeshStandardMaterial({
      color: "#1a1614",
      roughness: 0.9,
    });

    this.setMeshes(height);
    this.scene.add(this.instance);
  }

  private setMeshes(height: number): void {
    const headRadius = 0.12;
    const torsoLength = height - HIP_HEIGHT - headRadius * 2 - 0.25;

    const skirt = new THREE.CylinderGeometry(0.16, 0.26, HIP_HEIGHT, 12);
    skirt.translate(0, HIP_HEIGHT / 2, 0);
    const torso = new THREE.CapsuleGeometry(0.16, torsoLength, 4, 12);
    torso.translate(0, torsoLength / 2 + 0.1, 0);
    const head = new THREE.SphereGeometry(headRadius, 12, 8);
    head.translate(0, height - HIP_HEIGHT - headRadius, 0);
    this.geometries.push(skirt, torso, head);

    this.instance.add(this.createMesh(skirt));
    this.upper.position.y = HIP_HEIGHT;
    this.upper.add(this.createMesh(torso), this.createMesh(head));
    this.instance.add(this.upper);
  }

  private createMesh(geometry: THREE.BufferGeometry): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.castShadow = true;
    return mesh;
  }

  public setPose(position: THREE.Vector3, yaw: number, lean: number): void {
    this.instance.position.copy(position);
    this.instance.rotation.y = yaw;
    this.upper.rotation.x = -lean;
  }

  public setHighlight(color: THREE.ColorRepresentation | null): void {
    this.material.emissive.set(color ?? 0x000000);
    this.material.emissiveIntensity = color === null ? 0 : 0.8;
  }

  public destroy(): void {
    this.scene.remove(this.instance);
    for (const geometry of this.geometries) geometry.dispose();
    this.material.dispose();
  }
}
