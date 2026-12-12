import type { Vec3 } from '@aeroshuttle/shared';
import * as THREE from 'three';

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

const _swingNorm = new THREE.Vector3();
const _zUnit = new THREE.Vector3(0, 0, 1);
const _tangentA = new THREE.Vector3();
const _tangentB = new THREE.Vector3();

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

const IMPACT_POOL_CAP = 16;
const SCUFF_POOL_CAP = 16;
const SPARK_POOL_CAP = 32;
const RIPPLE_POOL_CAP = 8;

/**
 * Fixed-capacity pre-allocated Three.js pool for racket hit shockwaves, golden sparks,
 * court ground landing ripples, and shoe scuff marks (Zero-GC runtime).
 */
export class ImpactVfxPool {
  private readonly root = new THREE.Group();
  private readonly sharedRingGeo = new THREE.RingGeometry(0.12, 0.2, 24);
  private readonly sharedScuffGeo = new THREE.CircleGeometry(0.14, 16);
  private readonly sharedSparkGeo = new THREE.SphereGeometry(0.022, 6, 6);
  private readonly impactPool: ObjectPool<RingVfxSlot>;
  private readonly scuffPool: ObjectPool<RingVfxSlot>;
  private readonly sparkPool: ObjectPool<SparkVfxSlot>;
  private readonly ripplePool: ObjectPool<RingVfxSlot>;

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

    scene.add(this.root);
  }

  public spawnHitPulse(
    pos: Vec3,
    isSweetSpot: boolean,
    isFrame: boolean,
    swingNormal?: Vec3,
  ): void {
    if (swingNormal && Math.hypot(swingNormal.x, swingNormal.y, swingNormal.z) > 1e-4) {
      _swingNorm.set(swingNormal.x, swingNormal.y, swingNormal.z).normalize();
    } else {
      _swingNorm.set(0, 0, pos.z < 0 ? 1 : -1);
    }

    const { item } = this.impactPool.acquire();
    item.ageSec = 0;
    item.durationSec = 0.16; // crisp 160 ms expansion & fade
    item.startScale = 0.48;
    item.endScale = isSweetSpot ? 2.85 : 1.7;
    item.alignedToSwing = true;
    item.mat.color.setHex(isFrame ? 0xef4444 : isSweetSpot ? 0xf59e0b : 0xf8fafc);
    item.mat.opacity = isSweetSpot ? 0.95 : 0.8;
    item.mesh.position.set(pos.x, Math.max(0.05, pos.y), pos.z);
    item.mesh.quaternion.setFromUnitVectors(_zUnit, _swingNorm);
    item.mesh.scale.setScalar(item.startScale);
    item.mesh.visible = true;

    // 8-14 directional sparks bursting along swing direction
    if (!isFrame) {
      _tangentA.set(1, 0, 0);
      if (Math.abs(_swingNorm.dot(_tangentA)) > 0.9) {
        _tangentA.set(0, 1, 0);
      }
      _tangentA.crossVectors(_swingNorm, _tangentA).normalize();
      _tangentB.crossVectors(_swingNorm, _tangentA).normalize();

      const sparkCount = isSweetSpot ? 14 : 8;
      for (let i = 0; i < sparkCount; i++) {
        const { item: sp } = this.sparkPool.acquire();
        const angle = (i / sparkCount) * Math.PI * 2 + 0.18;
        const speed = (isSweetSpot ? 3.2 : 2.1) + (i % 3) * 0.85;
        const fwdBias = isSweetSpot ? 1.8 : 1.0;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        sp.ageSec = 0;
        sp.durationSec = 0.18;
        sp.mat.color.setHex(isSweetSpot ? (i % 2 === 0 ? 0xfef08a : 0xf97316) : 0xe2e8f0);
        sp.mat.opacity = isSweetSpot ? 0.96 : 0.78;
        sp.vel.set(
          _tangentA.x * c * speed + _tangentB.x * s * speed + _swingNorm.x * fwdBias,
          _tangentA.y * c * speed + _tangentB.y * s * speed + _swingNorm.y * fwdBias + 0.55,
          _tangentA.z * c * speed + _tangentB.z * s * speed + _swingNorm.z * fwdBias,
        );
        sp.mesh.position.set(pos.x, Math.max(0.08, pos.y), pos.z);
        sp.mesh.scale.setScalar(isSweetSpot ? 1.15 : 0.85);
        sp.mesh.visible = true;
      }
    }
  }

  public spawnGroundRipple(pos: Vec3, inBounds: boolean): void {
    const { item } = this.ripplePool.acquire();
    item.ageSec = 0;
    item.durationSec = 0.45;
    item.startScale = 0.35;
    item.endScale = 2.5;
    item.mat.color.setHex(inBounds ? 0x4ade80 : 0xf87171);
    item.mat.opacity = 0.88;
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
  }

  public dispose(): void {
    this.sharedRingGeo.dispose();
    this.sharedScuffGeo.dispose();
    this.sharedSparkGeo.dispose();
    this.impactPool.forAll((item) => item.mat.dispose());
    this.scuffPool.forAll((item) => item.mat.dispose());
    this.sparkPool.forAll((item) => item.mat.dispose());
    this.ripplePool.forAll((item) => item.mat.dispose());
    this.root.parent?.remove(this.root);
  }
}
