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

interface RingVfxSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  ageSec: number;
  durationSec: number;
  startScale: number;
  endScale: number;
}

const IMPACT_POOL_CAP = 16;
const SCUFF_POOL_CAP = 16;

/**
 * Fixed-capacity pre-allocated Three.js pool for racket hit shockwave pulses & court shoe scuff marks.
 */
export class ImpactVfxPool {
  private readonly root = new THREE.Group();
  private readonly sharedRingGeo = new THREE.RingGeometry(0.12, 0.2, 24);
  private readonly sharedScuffGeo = new THREE.CircleGeometry(0.14, 16);
  private readonly impactPool: ObjectPool<RingVfxSlot>;
  private readonly scuffPool: ObjectPool<RingVfxSlot>;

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
      return { mesh, mat, ageSec: 0, durationSec: 0.3, startScale: 0.6, endScale: 2.2 };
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
      return { mesh, mat, ageSec: 0, durationSec: 0.7, startScale: 0.8, endScale: 1.25 };
    });

    scene.add(this.root);
  }

  public spawnHitPulse(pos: Vec3, isSweetSpot: boolean, isFrame: boolean): void {
    const { item } = this.impactPool.acquire();
    item.ageSec = 0;
    item.durationSec = 0.28;
    item.startScale = 0.45;
    item.endScale = isSweetSpot ? 2.4 : 1.5;
    item.mat.color.setHex(isFrame ? 0xef4444 : isSweetSpot ? 0x4ade80 : 0xfbbf24);
    item.mat.opacity = 0.85;
    item.mesh.position.set(pos.x, Math.max(0.05, pos.y), pos.z);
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
      if (billboardCamera) {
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
  }

  public dispose(): void {
    this.sharedRingGeo.dispose();
    this.sharedScuffGeo.dispose();
    this.impactPool.forAll((item) => item.mat.dispose());
    this.scuffPool.forAll((item) => item.mat.dispose());
    this.root.parent?.remove(this.root);
  }
}
