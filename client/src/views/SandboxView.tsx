import { BWF_COURT, type FootworkAssistMode } from '@aeroshuttle/shared';
import { useEffect, useRef, useState } from 'react';
import { formatAssistModeLabel } from '../assist/footworkAssist.js';
import {
  DEFAULT_LAUNCHER_PARAMS,
  SHOT_PRESETS,
  TIME_SCALES,
  type CameraMode,
  type LauncherParams,
  type ShotPreset,
  type TimeScale,
} from '../sandbox/launcherConfig.js';
import type { SandboxTelemetry } from '../sandbox/sandboxController.js';
import { PerformancePanel } from '../components/PerformancePanel.js';
import { AeroShuttleViewport, type ViewportVisualSettings } from '../scene/AeroShuttleViewport.js';
import {
  type GraphicsQualityTier,
  QUALITY_TIER_LABELS,
  loadGraphicsQuality,
  saveGraphicsQuality,
} from '../scene/GraphicsQualityManager.js';
import type { SmartCameraTelemetry } from '../scene/cameraRig.js';
import type { PerfMetrics } from '../utils/perfTracker.js';

const INITIAL_TELEMETRY: SandboxTelemetry = {
  isRunning: false,
  isPaused: false,
  timeScale: 1,
  flightTime: 0,
  speedMs: DEFAULT_LAUNCHER_PARAMS.speed,
  speedKmh: DEFAULT_LAUNCHER_PARAMS.speed * 3.6,
  heightM: DEFAULT_LAUNCHER_PARAMS.launchHeight,
  position: {
    x: DEFAULT_LAUNCHER_PARAMS.launchX,
    y: DEFAULT_LAUNCHER_PARAMS.launchHeight,
    z: DEFAULT_LAUNCHER_PARAMS.launchZ,
  },
  peakHeight: DEFAULT_LAUNCHER_PARAMS.launchHeight,
  alignmentAngleDeg: DEFAULT_LAUNCHER_PARAMS.flipStartReversed ? 170 : 0,
  flipTime90Ms: null,
  flipTime20Ms: null,
  netCollision: null,
  groundImpact: null,
  trailPointCount: 0,
  ghostCount: 0,
};

interface SliderConfig {
  key: keyof LauncherParams;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
}

const SLIDERS: SliderConfig[] = [
  { key: 'speed', label: '初速 Speed', unit: 'm/s', min: 5, max: 125, step: 1 },
  { key: 'elevationDeg', label: '仰角 Elevation', unit: '°', min: -25, max: 85, step: 0.5 },
  { key: 'azimuthDeg', label: '水平偏角 Azimuth', unit: '°', min: -35, max: 35, step: 0.5 },
  { key: 'launchHeight', label: '擊球高度 Y', unit: 'm', min: 0.4, max: 3.1, step: 0.05 },
  { key: 'launchX', label: '發射位置 X', unit: 'm', min: -2.8, max: 2.8, step: 0.05 },
  { key: 'launchZ', label: '發射位置 Z', unit: 'm', min: -6.5, max: -0.4, step: 0.05 },
  { key: 'spinRadPerSec', label: '切擊旋轉 Spin', unit: 'rad/s', min: -60, max: 60, step: 1 },
  { key: 'windZ', label: '順逆風 Wind Z', unit: 'm/s', min: -6, max: 6, step: 0.2 },
  { key: 'windX', label: '側風 Wind X', unit: 'm/s', min: -4, max: 4, step: 0.2 },
];

export interface SandboxViewProps {
  onSwitchMode: (mode: 'match' | 'lobby') => void;
}

export function SandboxView({ onSwitchMode }: SandboxViewProps) {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<AeroShuttleViewport | null>(null);

  const [params, setParams] = useState<LauncherParams>(DEFAULT_LAUNCHER_PARAMS);
  const [activePresetId, setActivePresetId] = useState<string>('high-clear');
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [timeScale, setTimeScale] = useState<TimeScale>(1);
  const [visuals, setVisuals] = useState<ViewportVisualSettings>({
    showTrail: true,
    showAfterimages: true,
    showHistory: false,
    shuttleScale: 1.5,
  });
  const [telemetry, setTelemetry] = useState<SandboxTelemetry>(INITIAL_TELEMETRY);
  const [camTelemetry, setCamTelemetry] = useState<SmartCameraTelemetry>({
    shuttleHeightM: 2.1,
    fovDeg: 52,
    shuttleNdcX: 0,
    shuttleNdcY: 0,
    playerFeetNdcY: -0.5,
    pullBackM: 0,
    pitchDeg: -10,
  });
  const [assistMode, setAssistMode] = useState<FootworkAssistMode>('standard');
  const [fps, setFps] = useState<number>(60);
  const [panelCollapsed, setPanelCollapsed] = useState<boolean>(false);
  const [showPerfPanel, setShowPerfPanel] = useState<boolean>(false);
  const [perfMetrics, setPerfMetrics] = useState<PerfMetrics | null>(null);
  const [qualityTier, setQualityTier] = useState<GraphicsQualityTier>(() => loadGraphicsQuality());

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    const viewport = new AeroShuttleViewport(host, {
      onTelemetry: (nextTelemetry, measuredFps, nextCam, nextPerf) => {
        setTelemetry(nextTelemetry);
        setFps(measuredFps);
        if (nextCam) setCamTelemetry(nextCam);
        if (nextPerf) setPerfMetrics(nextPerf);
      },
    });
    viewportRef.current = viewport;
    return () => {
      viewport.dispose();
      viewportRef.current = null;
    };
  }, []);

  const handleParamChange = <K extends keyof LauncherParams>(key: K, value: LauncherParams[K]) => {
    setActivePresetId('custom');
    setParams((prev) => {
      const updated = { ...prev, [key]: value };
      viewportRef.current?.updateParams({ [key]: value });
      return updated;
    });
  };

  const handleSelectPreset = (preset: ShotPreset) => {
    setActivePresetId(preset.id);
    setParams({ ...preset.params });
    if (preset.recommendedTimeScale) {
      setTimeScale(preset.recommendedTimeScale);
      viewportRef.current?.setTimeScale(preset.recommendedTimeScale);
    }
    if (preset.recommendedCamera) {
      setCameraMode(preset.recommendedCamera);
      viewportRef.current?.setCameraMode(preset.recommendedCamera);
    }
    viewportRef.current?.fire(preset.params);
  };

  const handleCameraChange = (mode: CameraMode) => {
    setCameraMode(mode);
    viewportRef.current?.setCameraMode(mode);
  };

  const handleTimeScaleChange = (scale: TimeScale) => {
    setTimeScale(scale);
    viewportRef.current?.setTimeScale(scale);
  };

  const handleVisualToggle = <K extends keyof ViewportVisualSettings>(
    key: K,
    value: ViewportVisualSettings[K],
  ) => {
    setVisuals((prev) => {
      const updated = { ...prev, [key]: value };
      viewportRef.current?.setVisualSettings({ [key]: value });
      return updated;
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        viewportRef.current?.fire();
      } else if (e.code === 'KeyP') {
        viewportRef.current?.togglePause();
      } else if (e.code === 'KeyR') {
        viewportRef.current?.reset();
      } else if (e.code === 'Digit1') {
        handleCameraChange('chase');
      } else if (e.code === 'Digit2') {
        handleCameraChange('broadcast');
      } else if (e.code === 'Digit3') {
        handleCameraChange('side');
      } else if (e.code === 'Digit4') {
        handleCameraChange('inspect');
      } else if (e.code === 'KeyC') {
        const order: CameraMode[] = ['chase', 'broadcast', 'side', 'inspect'];
        const current = viewportRef.current?.getCameraMode() ?? 'chase';
        handleCameraChange(order[(order.indexOf(current) + 1) % order.length]);
      } else if (e.code === 'ArrowRight') {
        viewportRef.current?.stepSingleTick();
      } else if (e.code === 'KeyB') {
        const nextMode = viewportRef.current?.cycleAssistMode();
        if (nextMode) setAssistMode(nextMode);
      } else if (e.code === 'KeyO') {
        setShowPerfPanel((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const netLabel = telemetry.netCollision
    ? telemetry.netCollision.kind === 'net_cord'
      ? telemetry.netCollision.crossedOver
        ? '擦網翻過 (NET CORD)'
        : '擊中網帶反彈 (TAPE)'
      : telemetry.netCollision.kind === 'post'
        ? '擊中網柱 (POST)'
        : '擊中網面反彈 (MESH)'
    : '未觸網';

  return (
    <div className="viewport-root">
      <div className="canvas-host" ref={canvasHostRef} />

      <div className="hud-card hud-top-left">
        <div className="brand-row">
          <span className="brand-title">AEROSHUTTLE // M2 發球機沙盒</span>
          <span className="fps-badge">{fps} FPS</span>
        </div>
        <div className="cam-row">
          <button
            type="button"
            className="btn"
            onClick={() => onSwitchMode('lobby')}
          >
            返回大廳
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onSwitchMode('match')}
          >
            切回 AI 對打
          </button>
          <button
            type="button"
            className={`btn ${cameraMode === 'chase' ? 'btn-active' : ''}`}
            onClick={() => handleCameraChange('chase')}
          >
            追尾 [1]
          </button>
          <button
            type="button"
            className={`btn ${cameraMode === 'broadcast' ? 'btn-active' : ''}`}
            onClick={() => handleCameraChange('broadcast')}
          >
            轉播 [2]
          </button>
          <button
            type="button"
            className={`btn ${cameraMode === 'side' ? 'btn-active' : ''}`}
            onClick={() => handleCameraChange('side')}
          >
            側面 [3]
          </button>
          <button
            type="button"
            className={`btn ${cameraMode === 'inspect' ? 'btn-active' : ''}`}
            onClick={() => handleCameraChange('inspect')}
            title="1.0x 原尺寸 360° 近距特寫檢視球托、16 根羽毛與雙綁線環（滑鼠左鍵拖曳旋轉）"
          >
            羽球特寫 [4]
          </button>
          <button
            type="button"
            className={`btn ${assistMode !== 'off' ? 'btn-active' : ''}`}
            onClick={() => {
              const nextMode = viewportRef.current?.cycleAssistMode();
              if (nextMode) setAssistMode(nextMode);
            }}
          >
            輔助：{formatAssistModeLabel(assistMode)} [B]
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const order: GraphicsQualityTier[] = ['HIGH', 'BALANCED', 'POWER_SAVER'];
              const next = order[(order.indexOf(qualityTier) + 1) % order.length];
              setQualityTier(next);
              saveGraphicsQuality(next);
              viewportRef.current?.setGraphicsQuality(next);
            }}
            title="切換 3 段行動端 / 桌面 GPU 畫質分級"
          >
            畫質：{QUALITY_TIER_LABELS[qualityTier]}
          </button>
          <button type="button" className="btn" onClick={() => setPanelCollapsed((v) => !v)}>
            {panelCollapsed ? '展開' : '收合'}
          </button>
        </div>
      </div>

      <div className="hud-card hud-top-right">
        <div className="panel-heading">
          <span>240 Hz RK4 即時物理遙測</span>
          <span>
            BWF {BWF_COURT.COURT_LENGTH.toFixed(1)}×{BWF_COURT.DOUBLES_WIDTH.toFixed(1)}m
          </span>
        </div>
        <div className="telemetry-grid">
          <div className="metric-item">
            <span className="metric-label">即時速度</span>
            <span className="metric-value">
              {telemetry.speedMs.toFixed(2)} m/s ({telemetry.speedKmh.toFixed(0)} km/h)
            </span>
          </div>
          <div className="metric-item">
            <span className="metric-label">飛行時間</span>
            <span className="metric-value">{telemetry.flightTime.toFixed(3)} s</span>
          </div>
          <div className="metric-item">
            <span className="metric-label">當前高度 / 最高點</span>
            <span className="metric-value">
              {telemetry.heightM.toFixed(2)} / {telemetry.peakHeight.toFixed(2)} m
            </span>
          </div>
          <div className="metric-item">
            <span className="metric-label">球托－速度夾角</span>
            <span className="metric-value">{telemetry.alignmentAngleDeg.toFixed(1)}°</span>
          </div>
          <div className="metric-item">
            <span className="metric-label">翻轉過 90°</span>
            <span className="metric-value">
              {telemetry.flipTime90Ms !== null ? `${telemetry.flipTime90Ms.toFixed(2)} ms` : '—'}
            </span>
          </div>
          <div className="metric-item">
            <span className="metric-label">收斂 ≤ 20°</span>
            <span className="metric-value">
              {telemetry.flipTime20Ms !== null ? `${telemetry.flipTime20Ms.toFixed(2)} ms` : '—'}
            </span>
          </div>
          <div className="metric-item">
            <span className="metric-label">智慧鏡頭 FOV / y_NDC</span>
            <span className="metric-value">
              {camTelemetry.fovDeg.toFixed(1)}° / {camTelemetry.shuttleNdcY.toFixed(2)}
            </span>
          </div>
        </div>
        <div className="status-pill">
          <span className="metric-label">球網 CCD</span>
          <span>{netLabel}</span>
        </div>
        {telemetry.groundImpact ? (
          <div className="status-pill">
            <span className="metric-label">單打 / 雙打壓線</span>
            <span>
              <span className={telemetry.groundImpact.singlesCall.inBounds ? 'badge-in' : 'badge-out'}>
                單 {telemetry.groundImpact.singlesCall.inBounds ? 'IN' : 'OUT'} (
                {(telemetry.groundImpact.singlesCall.marginMeters * 1000).toFixed(0)}mm)
              </span>
              {' · '}
              <span className={telemetry.groundImpact.doublesCall.inBounds ? 'badge-in' : 'badge-out'}>
                雙 {telemetry.groundImpact.doublesCall.inBounds ? 'IN' : 'OUT'}
              </span>
            </span>
          </div>
        ) : (
          <div className="status-pill">
            <span className="metric-label">落點判定</span>
            <span>{telemetry.isRunning ? '飛行模擬中…' : '等待發射 [Space]'}</span>
          </div>
        )}
        <PerformancePanel
          visible={showPerfPanel}
          metrics={perfMetrics}
          onToggle={() => setShowPerfPanel((v) => !v)}
        />
      </div>

      {!panelCollapsed && (
        <div className="hud-card hud-left-drawer">
          <div className="panel-heading">
            <span>標準測試球路預設</span>
          </div>
          <div className="preset-list">
            {SHOT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`preset-btn ${activePresetId === preset.id ? 'preset-btn-active' : ''}`}
                onClick={() => handleSelectPreset(preset)}
              >
                <div className="preset-title">{preset.label}</div>
                <div className="preset-desc">{preset.description}</div>
              </button>
            ))}
          </div>

          <div className="panel-heading">
            <span>發球機物理參數</span>
          </div>
          <div className="slider-group">
            {SLIDERS.map((s) => {
              const val = params[s.key] as number;
              return (
                <label key={s.key} className="slider-row">
                  <div className="slider-label-row">
                    <span>{s.label}</span>
                    <span>
                      {val.toFixed(s.step < 1 ? 2 : 0)} {s.unit}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={val}
                    onChange={(e) => handleParamChange(s.key, Number(e.target.value))}
                  />
                </label>
              );
            })}
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={params.flipStartReversed}
                onChange={(e) => handleParamChange('flipStartReversed', e.target.checked)}
              />
              <span>起始反向 170°（觀察 20 ms 翻轉）</span>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={params.enableSkirtCompression}
                onChange={(e) => handleParamChange('enableSkirtCompression', e.target.checked)}
              />
              <span>高速裙口收縮氣動微調</span>
            </label>
          </div>
        </div>
      )}

      <div className="hud-card hud-bottom-bar">
        <div className="bar-group">
          <button type="button" className="btn btn-primary" onClick={() => viewportRef.current?.fire()}>
            發射 [Space]
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => viewportRef.current?.togglePause()}
            disabled={!telemetry.isRunning}
          >
            {telemetry.isPaused ? '繼續 [P]' : '暫停 [P]'}
          </button>
          <button type="button" className="btn" onClick={() => viewportRef.current?.stepSingleTick()}>
            單步 +1/240s [→]
          </button>
          <button type="button" className="btn" onClick={() => viewportRef.current?.reset(false)}>
            重置 [R]
          </button>
        </div>
        <div className="bar-divider" />
        <div className="bar-group">
          <span className="bar-label">慢動作倍率</span>
          {TIME_SCALES.map((scale) => (
            <button
              key={scale}
              type="button"
              className={`btn ${timeScale === scale ? 'btn-active' : ''}`}
              onClick={() => handleTimeScaleChange(scale)}
            >
              {scale}x
            </button>
          ))}
        </div>
        <div className="bar-divider" />
        <div className="bar-group">
          <button
            type="button"
            className={`btn ${visuals.showTrail ? 'btn-active' : ''}`}
            onClick={() => handleVisualToggle('showTrail', !visuals.showTrail)}
          >
            飛行軌跡
          </button>
          <button
            type="button"
            className={`btn ${visuals.showAfterimages ? 'btn-active' : ''}`}
            onClick={() => handleVisualToggle('showAfterimages', !visuals.showAfterimages)}
          >
            姿態殘影 ({telemetry.ghostCount})
          </button>
          <button
            type="button"
            className={`btn ${visuals.showHistory ? 'btn-active' : ''}`}
            onClick={() => handleVisualToggle('showHistory', !visuals.showHistory)}
          >
            對比前次軌跡
          </button>
          <span className="bar-label">
            {cameraMode === 'inspect' ? '特寫鎖定 1.0x' : '球體縮放'}
          </span>
          {([1.0, 1.5, 2.2] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              disabled={cameraMode === 'inspect'}
              className={`btn ${Math.abs(visuals.shuttleScale - sc) < 0.05 ? 'btn-active' : ''}`}
              onClick={() => handleVisualToggle('shuttleScale', sc)}
            >
              {sc.toFixed(1)}x
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
