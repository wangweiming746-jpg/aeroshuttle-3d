import {
  RACKET_MODEL_ORDER,
  getRacketSpec,
  type RacketModelId,
} from '@aeroshuttle/shared';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { buildProRacketMesh, type ProRacketBuildResult } from '../scene/ProRacketBuilder.js';

export interface ProRacketShowcaseProps {
  racketId: RacketModelId;
  stringTensionLbs?: number;
  compact?: boolean;
  onSelectRacket?: (id: RacketModelId) => void;
}

/**
 * Reusable 360° rotatable 3D racket showcase container.
 * Ready to be mounted directly inside the M9 physical Racket Wall Workshop.
 */
export function ProRacketShowcase({
  racketId,
  stringTensionLbs = 26,
  compact = false,
  onSelectRacket,
}: ProRacketShowcaseProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const racketRef = useRef<ProRacketBuildResult | null>(null);
  const yawRef = useRef<number>(0.45);
  const pitchRef = useRef<number>(0.18);
  const draggingRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const [webglReady, setWebglReady] = useState<boolean>(true);
  const spec = getRacketSpec(racketId);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof window === 'undefined') return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setWebglReady(false);
      return;
    }

    const w = Math.max(host.clientWidth, 200);
    const h = Math.max(host.clientHeight, compact ? 116 : 168);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w / h, 0.05, 10);
    camera.position.set(0, 0.36, 1.38);
    camera.lookAt(0, 0.36, 0);

    const hemi = new THREE.HemisphereLight(0xf1f5f9, 0x1e293b, 1.2);
    const key = new THREE.DirectionalLight(0xfffcf2, 1.85);
    key.position.set(1.6, 2.2, 2.0);
    const rim = new THREE.DirectionalLight(0x7dd3fc, 1.0);
    rim.position.set(-1.6, 1.0, -1.5);
    scene.add(hemi, key, rim);

    const turntable = new THREE.Group();
    scene.add(turntable);

    const built = buildProRacketMesh(racketId, { detail: 'full', castShadow: false });
    built.group.position.y = -0.34;
    turntable.add(built.group);
    racketRef.current = built;

    let raf = 0;
    let lastMs = performance.now();
    const loop = (nowMs: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (nowMs - lastMs) / 1000);
      lastMs = nowMs;
      if (!draggingRef.current.active) {
        yawRef.current += dt * 0.72;
      }
      turntable.rotation.set(pitchRef.current, yawRef.current, -0.22);
      renderer?.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      racketRef.current?.dispose();
      racketRef.current = null;
      renderer?.dispose();
      renderer?.domElement.remove();
    };
  }, [racketId, compact]);

  return (
    <div
      className={`pro-racket-showcase-wrap ${compact ? 'pro-racket-showcase-compact' : ''}`}
      data-testid="pro-racket-showcase"
      data-racket-id={spec.id}
      data-racket-brand={spec.brand}
    >
      <div
        ref={hostRef}
        className="pro-racket-showcase-canvas"
        onPointerDown={(e) => {
          draggingRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current.active) return;
          const dx = e.clientX - draggingRef.current.lastX;
          const dy = e.clientY - draggingRef.current.lastY;
          draggingRef.current.lastX = e.clientX;
          draggingRef.current.lastY = e.clientY;
          yawRef.current += dx * 0.014;
          pitchRef.current = Math.max(-0.55, Math.min(0.65, pitchRef.current + dy * 0.008));
        }}
        onPointerUp={() => {
          draggingRef.current.active = false;
        }}
        onPointerCancel={() => {
          draggingRef.current.active = false;
        }}
        onPointerLeave={() => {
          draggingRef.current.active = false;
        }}
      >
        {!webglReady && (
          <div className="pro-racket-fallback">
            <span>{spec.brand} · {spec.frameTypeLabel}</span>
          </div>
        )}
      </div>
      <div className="pro-racket-showcase-meta">
        <div className="pro-racket-meta-top">
          <span className="pro-racket-brand-tag">{spec.brand}</span>
          <span className="pro-racket-rarity">{spec.styleLabel}</span>
          <span className="pro-racket-tension-chip">{stringTensionLbs} lbs</span>
        </div>
        <div className="pro-racket-name">{spec.name}</div>
        <div className="pro-racket-specs">
          {spec.frameTypeLabel} · {spec.balanceLabel} · {spec.weightClass}
        </div>
        {onSelectRacket && (
          <div className="cam-row" style={{ marginTop: 4 }}>
            {RACKET_MODEL_ORDER.map((id) => {
              const s = getRacketSpec(id);
              return (
                <button
                  key={id}
                  type="button"
                  className={`btn btn-compact ${racketId === id ? 'btn-active' : ''}`}
                  onClick={() => onSelectRacket(id)}
                >
                  {s.displayLabel}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
