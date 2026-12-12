import type { PerfMetrics } from '../utils/perfTracker.js';

export interface PerformancePanelProps {
  visible: boolean;
  metrics: PerfMetrics | null;
  onToggle: () => void;
}

export function PerformancePanel({ visible, metrics, onToggle }: PerformancePanelProps) {
  if (!visible) {
    return (
      <button
        type="button"
        className="btn btn-compact perf-toggle-pill"
        onClick={onToggle}
        title="開啟效能監控面板 [O]"
      >
        效能監控 [O]
      </button>
    );
  }

  const m = metrics ?? {
    fps: 60,
    onePercentLowMs: 16.7,
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    jsHeapUsedMb: null,
    jsHeapLimitMb: null,
  };

  return (
    <div className="hud-card perf-panel-card">
      <div className="panel-heading">
        <span>效能與記憶體監控 [O]</span>
        <button type="button" className="btn btn-compact" onClick={onToggle}>
          收合
        </button>
      </div>
      <div className="telemetry-grid">
        <div className="metric-item">
          <span className="metric-label">FPS / 1% Low 耗時</span>
          <span className="metric-value">
            {m.fps} / {m.onePercentLowMs.toFixed(1)} ms
          </span>
        </div>
        <div className="metric-item">
          <span className="metric-label">Draw Calls / Tris</span>
          <span className="metric-value">
            {m.drawCalls} / {m.triangles.toLocaleString()}
          </span>
        </div>
        <div className="metric-item">
          <span className="metric-label">Geo / Textures</span>
          <span className="metric-value">
            {m.geometries} / {m.textures}
          </span>
        </div>
        <div className="metric-item">
          <span className="metric-label">JS Heap 使用量</span>
          <span className="metric-value">
            {m.jsHeapUsedMb !== null
              ? `${m.jsHeapUsedMb.toFixed(1)} / ${m.jsHeapLimitMb ?? '?'} MB`
              : '瀏覽器未提供'}
          </span>
        </div>
      </div>
    </div>
  );
}
