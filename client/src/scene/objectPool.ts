import {
  getArcadeUltimateSpec,
  type ArcadeUltimateId,
  type Vec3,
} from '@aeroshuttle/shared';
import * as THREE from 'three';
import { applyShuttleOrientation, createShuttlecockGroup } from './ShuttlecockMesh.js';

/**
 * Traverses any Three.js Object3D subtree and disposes all geometries, materials, and textures.
 */
export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const anyObj = obj as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (anyObj.geometry) {
      anyObj.geometry.dispose();
    }
    if (anyObj.material) {
      const mats = Array.isArray(anyObj.material) ? anyObj.material : [anyObj.material];
      for (const m of mats) {
        const texOwner = m as THREE.Material & { map?: THREE.Texture | null };
        if (texOwner.map) {
          texOwner.map.dispose();
        }
        m.dispose();
      }
    }
  });
}

/**
 * Pre-allocated fixed-capacity Object Pool eliminating runtime allocations in hot render loops.
 */
export class ObjectPool<T> {
  private readonly items: T[];
  private readonly active: boolean[];
  private cursor = 0;

  constructor(capacity: number, factory: (index: number) => T) {
    const cap = Math.max(1, capacity);
    this.items = new Array<T>(cap);
    this.active = new Array<boolean>(cap);
    for (let i = 0; i < cap; i++) {
      this.items[i] = factory(i);
      this.active[i] = false;
    }
  }

  public acquire(): { item: T; slot: number } {
    for (let k = 0; k < this.items.length; k++) {
      const idx = (this.cursor + k) % this.items.length;
      if (!this.active[idx]) {
        this.active[idx] = true;
        this.cursor = (idx + 1) % this.items.length;
        return { item: this.items[idx], slot: idx };
      }
    }
    const idx = this.cursor;
    this.cursor = (idx + 1) % this.items.length;
    this.active[idx] = true;
    return { item: this.items[idx], slot: idx };
  }

  public release(slot: number): void {
    if (slot >= 0 && slot < this.active.length) {
      this.active[slot] = false;
    }
  }

  public forEachActive(fn: (item: T, slot: number) => void): void {
    for (let i = 0; i < this.items.length; i++) {
      if (this.active[i]) {
        fn(this.items[i], i);
      }
    }
  }

  public forAll(fn: (item: T, slot: number) => void): void {
    for (let i = 0; i < this.items.length; i++) {
      fn(this.items[i], i);
    }
  }

  public getCapacity(): number {
    return this.items.length;
  }
}

interface RingVfxSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  ageSec: number;
  durationSec: number;
  startScale: number;
  endScale: number;
  alignedToSwing: boolean;
}

interface SparkVfxSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  ageSec: number;
  durationSec: number;
}

interface StarburstSlot {
  group: THREE.Group;
  barA: THREE.Mesh;
  barB: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  ageSec: number;
  durationSec: number;
}

interface DustSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  ageSec: number;
  durationSec: number;
}

const IMPACT_POOL_CAP = 16;
const SCUFF_POOL_CAP = 16;
const SPARK_POOL_CAP = 32;
const RIPPLE_POOL_CAP = 8;
const STARBURST_POOL_CAP = 8;
const DUST_POOL_CAP = 48;

/**
 * Fixed-capacity pre-allocated Three.js pool for Pro-Tour sweet-spot smash shockwaves,
 * starburst flashes, directional streaks, court landing ripples, shoe scuff marks,
 * and zero-GC floor friction dust puffs.
 */
export class ImpactVfxPool {
  private readonly root = new THREE.Group();
  private readonly sharedRingGeo = new THREE.RingGeometry(0.12, 0.2, 24);
  private readonly sharedScuffGeo = new THREE.CircleGeometry(0.14, 16);
  private readonly sharedSparkGeo = new THREE.SphereGeometry(0.022, 6, 6);
  private readonly sharedBurstBarGeo = new THREE.PlaneGeometry(0.46, 0.036);
  private readonly sharedDustGeo = new THREE.SphereGeometry(0.048, 6, 6);
  private readonly impactPool: ObjectPool<RingVfxSlot>;
  private readonly scuffPool: ObjectPool<RingVfxSlot>;
  private readonly sparkPool: ObjectPool<SparkVfxSlot>;
  private readonly ripplePool: ObjectPool<RingVfxSlot>;
  private readonly starburstPool: ObjectPool<StarburstSlot>;
  private readonly dustPool: ObjectPool<DustSlot>;
  private readonly mirageShuttles: [THREE.Group, THREE.Group, THREE.Group];
  private realisticMode = false;

  constructor(scene: THREE.Scene) {
    this.impactPool = new ObjectPool<RingVfxSlot>(IMPACT_POOL_CAP, () => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sharedRingGeo, mat);
      mesh.visible = false;
      this.root.add(mesh);
      return { mesh, mat, ageSec: 0, durationSec: 0.16, startScale: 0.5, endScale: 2.2, alignedToSwing: false };
    });

    this.scuffPool = new ObjectPool<RingVfxSlot>(SCUFF_POOL_CAP, () => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sharedScuffGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.root.add(mesh);
      return { mesh, mat, ageSec: 0, durationSec: 0.7, startScale: 0.8, endScale: 1.25, alignedToSwing: false };
    });

    this.sparkPool = new ObjectPool<SparkVfxSlot>(SPARK_POOL_CAP, () => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sharedSparkGeo, mat);
      mesh.visible = false;
      this.root.add(mesh);
      return { mesh, mat, vel: new THREE.Vector3(), ageSec: 0, durationSec: 0.24 };
    });

    this.ripplePool = new ObjectPool<RingVfxSlot>(RIPPLE_POOL_CAP, () => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sharedRingGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.root.add(mesh);
      return { mesh, mat, ageSec: 0, durationSec: 0.42, startScale: 0.35, endScale: 2.6, alignedToSwing: false };
    });

    this.starburstPool = new ObjectPool<StarburstSlot>(STARBURST_POOL_CAP, () => {
      const group = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfffbeb,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const barA = new THREE.Mesh(this.sharedBurstBarGeo, mat);
      barA.rotation.z = Math.PI / 4;
      barA.visible = false;
      const barB = new THREE.Mesh(this.sharedBurstBarGeo, mat);
      barB.rotation.z = -Math.PI / 4;
      barB.visible = false;
      group.add(barA, barB);
      group.visible = false;
      this.root.add(group);
      return { group, barA, barB, mat, ageSec: 0, durationSec: 0.11 };
    });

    this.dustPool = new ObjectPool<DustSlot>(DUST_POOL_CAP, () => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sharedDustGeo, mat);
      mesh.visible = false;
      this.root.add(mesh);
      return { mesh, mat, vel: new THREE.Vector3(), ageSec: 0, durationSec: 0.38 };
    });

    const mirageA = createShuttlecockGroup({ ghost: true, opacity: 0.68 });
    const mirageB = createShuttlecockGroup({ ghost: true, opacity: 0.68 });
    const mirageC = createShuttlecockGroup({ ghost: true, opacity: 0.58 });
    mirageA.traverse((obj) => { obj.visible = false; });
    mirageB.traverse((obj) => { obj.visible = false; });
    mirageC.traverse((obj) => { obj.visible = false; });
    this.mirageShuttles = [mirageA, mirageB, mirageC];
    this.root.add(mirageA, mirageB, mirageC);

    scene.add(this.root);
  }

  public setRealisticMode(enabled: boolean): void {
    this.realisticMode = enabled;
    if (enabled) {
      this.impactPool.forAll((item, slot) => {
        item.mesh.visible = false;
        this.impactPool.release(slot);
      });
      this.starburstPool.forAll((item, slot) => {
        item.barA.visible = false;
        item.barB.visible = false;
        item.group.visible = false;
        this.starburstPool.release(slot);
      });
      this.sparkPool.forAll((item, slot) => {
        item.mesh.visible = false;
        this.sparkPool.release(slot);
      });
      for (const m of this.mirageShuttles) {
        m.traverse((obj) => { obj.visible = false; });
      }
    }
  }

  public isRealisticMode(): boolean {
    return this.realisticMode;
  }

  public syncMirageShuttles(
    positions: readonly Vec3[] | null,
    noseAxis: Vec3,
    spinAngle: number,
    scale: number,
  ): void {
    if (!positions || positions.length === 0 || this.realisticMode) {
      for (const m of this.mirageShuttles) {
        m.traverse((obj) => { obj.visible = false; });
      }
      return;
    }
    for (let i = 0; i < this.mirageShuttles.length; i++) {
      const m = this.mirageShuttles[i];
      if (i >= positions.length) {
        m.traverse((obj) => { obj.visible = false; });
        continue;
      }
      const p = positions[i];
      m.position.set(p.x, p.y, p.z);
      m.scale.setScalar(scale);
      applyShuttleOrientation(m, noseAxis, spinAngle);
      m.traverse((obj) => { obj.visible = true; });
    }
  }

  public spawnUltimateBurst(pos: Vec3, ultimateId: ArcadeUltimateId): void {
    if (this.realisticMode) return;
    const spec = getArcadeUltimateSpec(ultimateId);
    const { item: ring } = this.impactPool.acquire();
    ring.ageSec = 0;
    ring.durationSec = 0.44;
    ring.startScale = 0.55;
    ring.endScale = 4.6;
    ring.mat.color.setHex(spec.accentColor);
    ring.mat.opacity = 0.95;
    ring.mesh.position.set(pos.x, Math.max(0.25, pos.y), pos.z);
    ring.mesh.scale.setScalar(ring.startScale);
    ring.mesh.visible = true;

    const { item: outerRing } = this.impactPool.acquire();
    outerRing.ageSec = 0;
    outerRing.durationSec = 0.36;
    outerRing.startScale = 0.3;
    outerRing.endScale = 3.2;
    outerRing.mat.color.setHex(ultimateId === 'METEOR_SMASH' ? 0xa855f7 : 0xfef08a);
    outerRing.mat.opacity = 0.9;
    outerRing.mesh.position.set(pos.x, Math.max(0.25, pos.y), pos.z);
    outerRing.mesh.scale.setScalar(outerRing.startScale);
    outerRing.mesh.visible = true;

    const { item: burst } = this.starburstPool.acquire();
    burst.ageSec = 0;
    burst.durationSec = 0.16;
    burst.mat.color.setHex(ultimateId === 'METEOR_SMASH' ? 0xfef08a : spec.accentColor);
    burst.mat.opacity = 1.0;
    burst.group.position.set(pos.x, Math.max(0.25, pos.y), pos.z);
    burst.group.scale.setScalar(1.45);
    burst.barA.visible = true;
    burst.barB.visible = true;
    burst.group.visible = true;

    for (let i = 0; i < 10; i++) {
      const { item: sp } = this.sparkPool.acquire();
      const angle = (i / 10) * Math.PI * 2;
      sp.ageSec = 0;
      sp.durationSec = 0.36;
      sp.mat.color.setHex(i % 2 === 0 ? spec.accentColor : 0xa855f7);
      sp.mat.opacity = 0.98;
      sp.mesh.position.set(pos.x, Math.max(0.3, pos.y), pos.z);
      sp.mesh.scale.setScalar(1.35);
      sp.vel.set(Math.cos(angle) * 3.8, Math.sin(angle) * 2.8 + 1.2, Math.sin(angle * 2) * 1.5);
      sp.mesh.visible = true;
    }
  }

  public spawnHitPulse(
    pos: Vec3,
    isSweetSpot: boolean,
    _isFrame: boolean,
    _swingNormal?: Vec3,
    isHeavySmash = false,
  ): void {
    if (this.realisticMode) {
      return;
    }
    // M8 Pro-Tour Kinetic Realism: calm rallies stay clean; sweet-spot heavy smashes fire crisp ring + starburst + streaks
    if (!isSweetSpot || !isHeavySmash) {
      return;
    }
    const { item: ring } = this.impactPool.acquire();
    ring.ageSec = 0;
    ring.durationSec = 0.16;
    ring.startScale = 0.45;
    ring.endScale = 2.0;
    ring.mat.color.setHex(0xfde68a);
    ring.mat.opacity = 0.8;
    ring.mesh.position.set(pos.x, pos.y, pos.z);
    ring.mesh.scale.setScalar(ring.startScale);
    ring.mesh.visible = true;

    const { item: burst } = this.starburstPool.acquire();
    burst.ageSec = 0;
    burst.durationSec = 0.11;
    burst.mat.opacity = 0.92;
    burst.group.position.set(pos.x, pos.y, pos.z);
    burst.group.scale.setScalar(0.8);
    burst.barA.visible = true;
    burst.barB.visible = true;
    burst.group.visible = true;

    for (let i = 0; i < 6; i++) {
      const { item: sp } = this.sparkPool.acquire();
      const angle = (i / 6) * Math.PI * 2 + 0.3;
      sp.ageSec = 0;
      sp.durationSec = 0.2;
      sp.mat.color.setHex(i % 2 === 0 ? 0xfef08a : 0x7dd3fc);
      sp.mat.opacity = 0.92;
      sp.mesh.position.set(pos.x, pos.y, pos.z);
      sp.mesh.scale.setScalar(0.95);
      sp.vel.set(Math.cos(angle) * 2.6, Math.sin(angle) * 2.2 + 0.8, (i % 2 === 0 ? 1 : -1) * 0.9);
      sp.mesh.visible = true;
    }
  }

  public spawnFloorDust(pos: Vec3, count = 6, moveDir?: Vec3): void {
    const n = Math.max(4, Math.min(8, count));
    const dx = moveDir?.x ?? 0;
    const dz = moveDir?.z ?? 0;
    for (let i = 0; i < n; i++) {
      const { item: d } = this.dustPool.acquire();
      const ang = (i / n) * Math.PI * 2 + 0.25;
      d.ageSec = 0;
      d.durationSec = 0.34 + (i % 3) * 0.06;
      d.mat.opacity = 0.34;
      d.mesh.position.set(pos.x + Math.cos(ang) * 0.09, 0.04, pos.z + Math.sin(ang) * 0.09);
      d.mesh.scale.setScalar(0.75 + (i % 3) * 0.2);
      d.vel.set(Math.cos(ang) * 0.55 - dx * 0.25, 0.45 + (i % 2) * 0.2, Math.sin(ang) * 0.55 - dz * 0.25);
      d.mesh.visible = true;
    }
  }

  public getPoolDiagnostics(): {
    capacities: Record<string, number>;
    activeCounts: Record<string, number>;
  } {
    let activeImpact = 0;
    let activeStarburst = 0;
    let activeSpark = 0;
    let activeDust = 0;
    let activeScuff = 0;
    let activeRipple = 0;
    this.impactPool.forEachActive(() => { activeImpact += 1; });
    this.starburstPool.forEachActive(() => { activeStarburst += 1; });
    this.sparkPool.forEachActive(() => { activeSpark += 1; });
    this.dustPool.forEachActive(() => { activeDust += 1; });
    this.scuffPool.forEachActive(() => { activeScuff += 1; });
    this.ripplePool.forEachActive(() => { activeRipple += 1; });
    return {
      capacities: {
        impact: IMPACT_POOL_CAP,
        starburst: STARBURST_POOL_CAP,
        spark: SPARK_POOL_CAP,
        dust: DUST_POOL_CAP,
        scuff: SCUFF_POOL_CAP,
        ripple: RIPPLE_POOL_CAP,
      },
      activeCounts: {
        impact: activeImpact,
        starburst: activeStarburst,
        spark: activeSpark,
        dust: activeDust,
        scuff: activeScuff,
        ripple: activeRipple,
      },
    };
  }

  public spawnGroundRipple(pos: Vec3, inBounds: boolean): void {
    const { item } = this.ripplePool.acquire();
    item.ageSec = 0;
    item.durationSec = 0.38;
    item.startScale = 0.32;
    item.endScale = 1.45;
    item.mat.color.setHex(inBounds ? 0x4ade80 : 0xf87171);
    item.mat.opacity = 0.48;
    item.mesh.position.set(pos.x, 0.014, pos.z);
    item.mesh.scale.setScalar(item.startScale);
    item.mesh.visible = true;
  }

  public spawnShoeScuff(pos: Vec3, intensity = 0.7): void {
    const { item } = this.scuffPool.acquire();
    item.ageSec = 0;
    item.durationSec = 0.65;
    item.startScale = 0.7;
    item.endScale = 1.2 + intensity * 0.4;
    item.mat.opacity = Math.min(0.45, 0.2 + intensity * 0.2);
    item.mesh.position.set(pos.x, 0.006, pos.z);
    item.mesh.scale.set(item.startScale, item.startScale * 1.6, 1);
    item.mesh.visible = true;
  }

  public update(deltaSec: number, billboardCamera?: THREE.Camera): void {
    this.impactPool.forEachActive((item, slot) => {
      item.ageSec += deltaSec;
      const t = item.ageSec / item.durationSec;
      if (t >= 1) {
        item.mesh.visible = false;
        this.impactPool.release(slot);
        return;
      }
      const scale = item.startScale + (item.endScale - item.startScale) * t;
      item.mesh.scale.setScalar(scale);
      item.mat.opacity = (1 - t) * 0.8;
      if (billboardCamera && !item.alignedToSwing) {
        item.mesh.quaternion.copy(billboardCamera.quaternion);
      }
    });

    this.scuffPool.forEachActive((item, slot) => {
      item.ageSec += deltaSec;
      const t = item.ageSec / item.durationSec;
      if (t >= 1) {
        item.mesh.visible = false;
        this.scuffPool.release(slot);
        return;
      }
      const scale = item.startScale + (item.endScale - item.startScale) * t;
      item.mesh.scale.set(scale, scale * 1.6, 1);
      item.mat.opacity = (1 - t) * 0.35;
    });

    this.sparkPool.forEachActive((sp, slot) => {
      sp.ageSec += deltaSec;
      const t = sp.ageSec / sp.durationSec;
      if (t >= 1) {
        sp.mesh.visible = false;
        this.sparkPool.release(slot);
        return;
      }
      sp.mesh.position.addScaledVector(sp.vel, deltaSec);
      sp.vel.y -= 9.0 * deltaSec;
      sp.mesh.scale.setScalar(1 - t * 0.65);
      sp.mat.opacity = (1 - t) * 0.95;
    });

    this.ripplePool.forEachActive((item, slot) => {
      item.ageSec += deltaSec;
      const t = item.ageSec / item.durationSec;
      if (t >= 1) {
        item.mesh.visible = false;
        this.ripplePool.release(slot);
        return;
      }
      const scale = item.startScale + (item.endScale - item.startScale) * t;
      item.mesh.scale.setScalar(scale);
      item.mat.opacity = (1 - t) * 0.82;
    });

    this.starburstPool.forEachActive((b, slot) => {
      b.ageSec += deltaSec;
      const t = b.ageSec / b.durationSec;
      if (t >= 1) {
        b.barA.visible = false;
        b.barB.visible = false;
        b.group.visible = false;
        this.starburstPool.release(slot);
        return;
      }
      b.group.scale.setScalar(0.8 + t * 0.9);
      b.mat.opacity = (1 - t) * 0.92;
      if (billboardCamera) {
        b.group.quaternion.copy(billboardCamera.quaternion);
      }
    });

    this.dustPool.forEachActive((d, slot) => {
      d.ageSec += deltaSec;
      const t = d.ageSec / d.durationSec;
      if (t >= 1) {
        d.mesh.visible = false;
        this.dustPool.release(slot);
        return;
      }
      d.mesh.position.addScaledVector(d.vel, deltaSec);
      d.vel.multiplyScalar(Math.max(0, 1 - deltaSec * 4.5));
      d.mesh.scale.setScalar(0.75 + t * 1.15);
      d.mat.opacity = (1 - t) * 0.34;
    });
  }

  public dispose(): void {
    this.sharedRingGeo.dispose();
    this.sharedScuffGeo.dispose();
    this.sharedSparkGeo.dispose();
    this.sharedBurstBarGeo.dispose();
    this.sharedDustGeo.dispose();
    this.impactPool.forAll((item) => item.mat.dispose());
    this.scuffPool.forAll((item) => item.mat.dispose());
    this.sparkPool.forAll((item) => item.mat.dispose());
    this.ripplePool.forAll((item) => item.mat.dispose());
    this.starburstPool.forAll((item) => item.mat.dispose());
    this.dustPool.forAll((item) => item.mat.dispose());
    disposeObject3D(this.mirageShuttles[0]);
    disposeObject3D(this.mirageShuttles[1]);
    this.root.parent?.remove(this.root);
  }
}
