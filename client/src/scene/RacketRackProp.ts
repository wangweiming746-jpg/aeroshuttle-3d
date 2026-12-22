import {
  DEFAULT_RACKET_MODEL_ID,
  RACKET_MODEL_ORDER,
  type ArcadeWeaponId,
  type RacketModelId,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { buildArcadeWeaponMesh } from './ArcadeWeaponBuilder.js';
import { buildProRacketMesh, type ProRacketBuildResult } from './ProRacketBuilder.js';

export type InspectItemKind = 'PRO_RACKET' | 'ARCADE_WEAPON';

export const RACKET_RACK_WORLD_POS = { x: -4.6, y: 0, z: -3.6 } as const;

/**
 * Physical 3D Courtside Racket Rack Workshop mounted inside the Living Arena main scene
 * (zero secondary WebGLRenderer needed). Holds all 4 real Pro rackets in side slots plus
 * a spotlighted center turntable for 360° interactive inspection of rackets or Arcade weapons.
 */
export class RacketRackProp {
  public readonly root = new THREE.Group();
  private readonly turntablePivot = new THREE.Group();
  private readonly displayRackets: ProRacketBuildResult[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private inspectedBuild: ProRacketBuildResult | null = null;
  private inspectedKey = '';
  private yaw = 0.55;
  private pitch = 0.14;
  private autoRotate = true;

  constructor(scene: THREE.Scene) {
    this.root.name = 'living_arena_racket_rack';
    this.root.position.set(RACKET_RACK_WORLD_POS.x, RACKET_RACK_WORLD_POS.y, RACKET_RACK_WORLD_POS.z);
    this.root.rotation.y = Math.PI * 0.28;

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x3b281c, roughness: 0.62, metalness: 0.08 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.36, metalness: 0.78 });
    const padMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.42, metalness: 0.4 });
    const accentMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 });
    this.disposables.push(woodMat, steelMat, padMat, accentMat);

    // Base platform & wooden back frame
    const baseGeo = new THREE.BoxGeometry(1.75, 0.12, 0.68);
    const base = new THREE.Mesh(baseGeo, woodMat);
    base.position.set(0, 0.06, 0);
    base.receiveShadow = true;
    const postGeo = new THREE.BoxGeometry(0.06, 1.48, 0.06);
    const leftPost = new THREE.Mesh(postGeo, steelMat);
    leftPost.position.set(-0.78, 0.8, -0.22);
    const rightPost = new THREE.Mesh(postGeo, steelMat);
    rightPost.position.set(0.78, 0.8, -0.22);
    const topBarGeo = new THREE.BoxGeometry(1.64, 0.06, 0.08);
    const topBar = new THREE.Mesh(topBarGeo, woodMat);
    topBar.position.set(0, 1.5, -0.22);
    const midBar = new THREE.Mesh(topBarGeo, steelMat);
    midBar.position.set(0, 0.42, -0.18);
    this.root.add(base, leftPost, rightPost, topBar, midBar);
    this.disposables.push(baseGeo, postGeo, topBarGeo);

    // Mount the 4 real rackets standing inside rack slots
    const slotXs = [-0.62, -0.21, 0.21, 0.62];
    for (let i = 0; i < RACKET_MODEL_ORDER.length; i++) {
      const built = buildProRacketMesh(RACKET_MODEL_ORDER[i], { detail: 'full', castShadow: false });
      built.group.position.set(slotXs[i], 0.16, -0.14);
      built.group.rotation.set(-0.16, 0.08 * (i - 1.5), 0);
      this.root.add(built.group);
      this.displayRackets.push(built);
    }

    // Forward illuminated inspection pedestal / turntable
    const pedGeo = new THREE.CylinderGeometry(0.32, 0.36, 0.72, 24);
    const pedestal = new THREE.Mesh(pedGeo, padMat);
    pedestal.position.set(0, 0.36, 0.56);
    const haloGeo = new THREE.TorusGeometry(0.31, 0.012, 8, 32);
    const halo = new THREE.Mesh(haloGeo, accentMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 0.725, 0.56);
    this.root.add(pedestal, halo);
    this.disposables.push(pedGeo, haloGeo);

    // Dedicated warm-white showcase light above turntable
    const rackSpot = new THREE.PointLight(0xfff7ed, 3.2, 5.2, 1.5);
    rackSpot.position.set(0, 2.05, 1.15);
    this.root.add(rackSpot);

    this.turntablePivot.position.set(0, 1.18, 0.56);
    this.root.add(this.turntablePivot);

    this.setInspectedItem('PRO_RACKET', DEFAULT_RACKET_MODEL_ID);
    scene.add(this.root);
  }

  public setInspectedItem(kind: InspectItemKind, id: RacketModelId | ArcadeWeaponId): void {
    const key = `${kind}:${id}`;
    if (key === this.inspectedKey) return;
    this.inspectedKey = key;
    if (this.inspectedBuild) {
      this.turntablePivot.remove(this.inspectedBuild.group);
      this.inspectedBuild.dispose();
      this.inspectedBuild = null;
    }
    const built =
      kind === 'ARCADE_WEAPON'
        ? buildArcadeWeaponMesh(id as ArcadeWeaponId, { detail: 'full', castShadow: false })
        : buildProRacketMesh(id as RacketModelId, { detail: 'full', castShadow: false });
    built.group.position.set(0, -0.34, 0);
    this.turntablePivot.add(built.group);
    this.inspectedBuild = built;
  }

  public rotateBy(deltaYaw: number, deltaPitch: number): void {
    this.autoRotate = false;
    this.yaw += deltaYaw;
    this.pitch = Math.max(-0.55, Math.min(0.65, this.pitch + deltaPitch));
  }

  public setAutoRotate(enabled: boolean): void {
    this.autoRotate = enabled;
  }

  public triggerPluckFlash(): void {
    this.inspectedBuild?.setStringFlash(0.95);
  }

  public getInspectAngles(): { yaw: number; pitch: number } {
    return { yaw: this.yaw, pitch: this.pitch };
  }

  public update(dt: number): void {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    if (this.autoRotate) {
      this.yaw += safeDt * 0.65;
    }
    this.turntablePivot.rotation.set(this.pitch, this.yaw, -0.18);
  }

  public dispose(): void {
    this.root.parent?.remove(this.root);
    if (this.inspectedBuild) {
      this.inspectedBuild.dispose();
      this.inspectedBuild = null;
    }
    for (const r of this.displayRackets) {
      r.dispose();
    }
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
