import {
  DEFAULT_RACKET_MODEL_ID,
  RACKET_MODEL_ORDER,
  getArcadeWeaponSpec,
  getRacketSpec,
  type ArcadeWeaponId,
  type RacketModelId,
  type RacketRarity,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { buildArcadeWeaponMesh } from './ArcadeWeaponBuilder.js';
import { buildProRacketMesh, type ProRacketBuildResult } from './ProRacketBuilder.js';

export type InspectItemKind = 'PRO_RACKET' | 'ARCADE_WEAPON';

export const RACKET_RACK_WORLD_POS = { x: -4.6, y: 0, z: -3.6 } as const;

export const RARITY_SPOTLIGHT_HEX: Record<RacketRarity, number> = {
  COMMON: 0x64748b,
  RARE: 0x00e5ff,
  EPIC: 0xa855f7,
  LEGENDARY: 0xffb800,
};

/**
 * Physical 3D Courtside Racket Rack Workshop mounted inside the Living Arena main scene
 * (zero secondary WebGLRenderer needed). Holds all 4 real Pro rackets in side slots plus
 * a rarity-tinted spotlighted turntable tilted 15° for 360° interactive inspection.
 */
export class RacketRackProp {
  public readonly root = new THREE.Group();
  private readonly turntablePivot = new THREE.Group();
  private readonly displayRackets: ProRacketBuildResult[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly accentMat: THREE.MeshBasicMaterial;
  private readonly outerHaloMat: THREE.MeshBasicMaterial;
  private readonly rackSpot: THREE.PointLight;
  private inspectedBuild: ProRacketBuildResult | null = null;
  private inspectedKey = '';
  private yaw = 0.55;
  private pitch = 0.12;
  private floatClock = 0;
  private autoRotate = true;
  private spotlightHex = RARITY_SPOTLIGHT_HEX.COMMON;

  constructor(scene: THREE.Scene) {
    this.root.name = 'living_arena_racket_rack';
    this.root.position.set(RACKET_RACK_WORLD_POS.x, RACKET_RACK_WORLD_POS.y, RACKET_RACK_WORLD_POS.z);
    this.root.rotation.y = Math.PI * 0.28;

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x261d18, roughness: 0.62, metalness: 0.12 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.34, metalness: 0.82 });
    const padMat = new THREE.MeshStandardMaterial({ color: 0x090f1d, roughness: 0.35, metalness: 0.55 });
    this.accentMat = new THREE.MeshBasicMaterial({
      color: this.spotlightHex,
      transparent: true,
      opacity: 0.88,
    });
    this.outerHaloMat = new THREE.MeshBasicMaterial({
      color: this.spotlightHex,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
    });
    this.disposables.push(woodMat, steelMat, padMat, this.accentMat, this.outerHaloMat);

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

    // Forward illuminated inspection pedestal / turntable with concentric rarity glow rings
    const pedGeo = new THREE.CylinderGeometry(0.34, 0.4, 0.62, 28);
    const pedestal = new THREE.Mesh(pedGeo, padMat);
    pedestal.position.set(0, 0.31, 0.56);
    const haloGeo = new THREE.TorusGeometry(0.34, 0.015, 10, 40);
    const halo = new THREE.Mesh(haloGeo, this.accentMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 0.63, 0.56);
    const outerRingGeo = new THREE.RingGeometry(0.42, 0.58, 40);
    const outerRing = new THREE.Mesh(outerRingGeo, this.outerHaloMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.set(0, 0.02, 0.56);
    this.root.add(pedestal, halo, outerRing);
    this.disposables.push(pedGeo, haloGeo, outerRingGeo);

    // Dedicated rarity-tinted showcase light above turntable
    this.rackSpot = new THREE.PointLight(this.spotlightHex, 3.8, 5.8, 1.4);
    this.rackSpot.position.set(0, 2.15, 1.25);
    this.root.add(this.rackSpot);

    this.turntablePivot.position.set(0, 1.2, 0.56);
    this.root.add(this.turntablePivot);

    this.setInspectedItem('PRO_RACKET', DEFAULT_RACKET_MODEL_ID);
    scene.add(this.root);
  }

  public getSpotlightHex(): number {
    return this.spotlightHex;
  }

  public setInspectedItem(kind: InspectItemKind, id: RacketModelId | ArcadeWeaponId): void {
    const key = `${kind}:${id}`;
    if (key === this.inspectedKey) return;
    this.inspectedKey = key;

    // Tint spotlight & pedestal rings to match rarity or Arcade weapon accent
    if (kind === 'ARCADE_WEAPON') {
      const w = getArcadeWeaponSpec(id);
      this.spotlightHex = w ? Number(w.accentHex.replace('#', '0x')) : 0x00e5ff;
    } else {
      const r = getRacketSpec(id);
      this.spotlightHex = RARITY_SPOTLIGHT_HEX[r.rarity];
    }
    this.accentMat.color.setHex(this.spotlightHex);
    this.outerHaloMat.color.setHex(this.spotlightHex);
    this.rackSpot.color.setHex(this.spotlightHex);

    if (this.inspectedBuild) {
      this.turntablePivot.remove(this.inspectedBuild.group);
      this.inspectedBuild.dispose();
      this.inspectedBuild = null;
    }
    const built =
      kind === 'ARCADE_WEAPON'
        ? buildArcadeWeaponMesh(id as ArcadeWeaponId, { detail: 'full', castShadow: false })
        : buildProRacketMesh(id as RacketModelId, { detail: 'full', castShadow: false });
    // Scale up to fill ~70% of Armory stage height on the left open showcase
    built.group.scale.setScalar(1.28);
    built.group.position.set(0, -0.44, 0);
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
    this.floatClock += safeDt;
    if (this.autoRotate) {
      this.yaw += safeDt * 0.58;
    }
    this.turntablePivot.position.y = 1.2 + Math.sin(this.floatClock * 2.1) * 0.015;
    // 15° iconic floating showcase tilt (-0.262 rad)
    this.turntablePivot.rotation.set(this.pitch, this.yaw, -0.262);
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
