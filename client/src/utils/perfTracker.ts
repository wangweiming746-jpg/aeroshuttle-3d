import type * as THREE from 'three';

export interface PerfMetrics {
  fps: number;
  onePercentLowMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  jsHeapUsedMb: number | null;
  jsHeapLimitMb: number | null;
}

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize: number;
    totalJSHeapSize: number;
    jsHeapSizeLimit: number;
  };
}

const WINDOW_FRAMES = 120;

/**
 * Zero-allocation frame-time ring buffer & Three.js renderer.info telemetry tracker.
 */
export class PerfTracker {
  private readonly frameMsRing = new Float32Array(WINDOW_FRAMES);
  private readonly sortedScratch = new Float32Array(WINDOW_FRAMES);
  private head = 0;
  private count = 0;
  private currentFps = 60;

  public recordFrame(frameMs: number, fps: number): void {
    this.currentFps = fps;
    this.frameMsRing[this.head] = Math.max(0.1, Math.min(250, frameMs));
    this.head = (this.head + 1) % WINDOW_FRAMES;
    if (this.count < WINDOW_FRAMES) {
      this.count += 1;
    }
  }

  public getMetrics(renderer: THREE.WebGLRenderer): PerfMetrics {
    let onePercentLowMs = 16.7;
    if (this.count > 0) {
      for (let i = 0; i < this.count; i++) {
        this.sortedScratch[i] = this.frameMsRing[i];
      }
      // Subarray view only (no allocation) sorted in-place
      const view = this.sortedScratch.subarray(0, this.count);
      view.sort();
      const idx99 = Math.min(this.count - 1, Math.floor(this.count * 0.99));
      onePercentLowMs = Number(view[idx99].toFixed(2));
    }

    const perfMem =
      typeof performance !== 'undefined' ? (performance as PerformanceWithMemory).memory : undefined;
    const jsHeapUsedMb = perfMem ? Number((perfMem.usedJSHeapSize / (1024 * 1024)).toFixed(1)) : null;
    const jsHeapLimitMb = perfMem ? Number((perfMem.jsHeapSizeLimit / (1024 * 1024)).toFixed(0)) : null;

    return {
      fps: this.currentFps,
      onePercentLowMs,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      jsHeapUsedMb,
      jsHeapLimitMb,
    };
  }
}
