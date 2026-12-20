import type { TacticalShotCategory } from '@aeroshuttle/shared';
import { useEffect, useRef, useState } from 'react';
import type { TouchInputController, TouchVisualState } from '../input/TouchInputController.js';
import type { HapticStyle } from '../platform/NativeBridge.js';
import { UnifiedMoveJoystick } from './UnifiedMoveJoystick.js';

export interface TouchControlsOverlayProps {
  controller: TouchInputController;
  isServeTurn: boolean;
  isServePhase?: boolean;
  modalLocked?: boolean;
  canRenderChargeBar?: boolean;
  onUnlockAudio: () => void;
  onTriggerHaptic?: (style: HapticStyle) => void;
}

const DRAG_HINT_STORAGE_KEY = 'aeroshuttle.touchDragHintCount.v1';

function readDragHintCount(): number {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  try {
    const raw = Number(window.localStorage.getItem(DRAG_HINT_STORAGE_KEY) || '0');
    return Number.isFinite(raw) ? raw : 0;
  } catch {
    return 0;
  }
}

function incrementDragHintCount(): number {
  const next = readDragHintCount() + 1;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(DRAG_HINT_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

function visualStatesEqual(a: TouchVisualState, b: TouchVisualState): boolean {
  return (
    a.joystickActive === b.joystickActive &&
    a.joystickDistRatio === b.joystickDistRatio &&
    a.showOuterLungeRing === b.showOuterLungeRing &&
    a.splitFeedbackActive === b.splitFeedbackActive &&
    a.splitFeedbackId === b.splitFeedbackId &&
    a.lungeFeedbackActive === b.lungeFeedbackActive &&
    a.lungeFeedbackId === b.lungeFeedbackId &&
    a.activeShotCategory === b.activeShotCategory &&
    Math.abs(a.chargeLevel - b.chargeLevel) < 0.008 &&
    a.inCancelZone === b.inCancelZone &&
    a.joystickOrigin?.x === b.joystickOrigin?.x &&
    a.joystickOrigin?.y === b.joystickOrigin?.y &&
    a.joystickKnob?.x === b.joystickKnob?.x &&
    a.joystickKnob?.y === b.joystickKnob?.y
  );
}

const INITIAL_VISUAL: TouchVisualState = {
  joystickActive: false,
  joystickOrigin: null,
  joystickKnob: null,
  joystickDistRatio: 0,
  showOuterLungeRing: false,
  splitFeedbackActive: false,
  splitFeedbackId: 0,
  splitFeedbackOrigin: null,
  lungeFeedbackActive: false,
  lungeFeedbackId: 0,
  lungeFeedbackOrigin: null,
  activeShotCategory: null,
  chargeLevel: 0,
  inCancelZone: false,
  aimTarget: { x: 0, y: 0, z: 4.2 },
};

function ShotGlyphSvg({ kind }: { kind: 'jump' | 'attack' | 'clear' | 'net' | 'flick' | 'high_serve' | 'short_serve' }) {
  switch (kind) {
    case 'jump':
      return (
        <svg className="touch-btn-svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 4l-4 4h2.5v7h3V8H16l-4-4zM6 19h12" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'attack':
    case 'flick':
      return (
        <svg className="touch-btn-svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 5l13 13M18 11v7h-7M8 4l2 2" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'clear':
    case 'high_serve':
      return (
        <svg className="touch-btn-svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 17c4-9 10-11 16-6M16 7l4 4-4.5 1" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'net':
    case 'short_serve':
      return (
        <svg className="touch-btn-svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3 16h18M7 11c3-4 7-4 10 0M15 9l2 2-2.5 1" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}

function CircularChargeRing({ active, progress }: { active: boolean; progress: number }) {
  if (!active) return null;
  const r = 30;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, progress));
  const strokeColor = clamped >= 0.95 ? '#f97316' : clamped >= 0.45 ? '#facc15' : '#34d399';
  return (
    <svg className="touch-charge-ring" viewBox="0 0 68 68" aria-hidden="true">
      <circle cx="34" cy="34" r={r} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="3.5" />
      <circle
        cx="34"
        cy="34"
        r={r}
        fill="none"
        stroke={strokeColor}
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - clamped)}
        transform="rotate(-90 34 34)"
      />
    </svg>
  );
}

export function TouchControlsOverlay({
  controller,
  isServeTurn,
  isServePhase = false,
  modalLocked = false,
  canRenderChargeBar = true,
  onUnlockAudio,
  onTriggerHaptic,
}: TouchControlsOverlayProps) {
  const [vis, setVis] = useState<TouchVisualState>(INITIAL_VISUAL);
  const [dragHintCount, setDragHintCount] = useState<number>(() => readDragHintCount());
  const cancelZoneRef = useRef<HTMLDivElement | null>(null);
  const prevVisRef = useRef<TouchVisualState>(INITIAL_VISUAL);

  // Only show serve-3-button arc during our own serve turn; both SERVE_OPPONENT & IN_RALLY show all 4 play buttons
  const isServeSelf = isServePhase && isServeTurn;

  useEffect(() => {
    if (modalLocked || !canRenderChargeBar) {
      controller.resetAll();
      setVis(INITIAL_VISUAL);
      prevVisRef.current = INITIAL_VISUAL;
      if (modalLocked) {
        return;
      }
    }
    const forceClearShot = () => {
      controller.resetAll();
      setVis(INITIAL_VISUAL);
      prevVisRef.current = INITIAL_VISUAL;
    };
    const onVisChange = () => {
      if (document.hidden) forceClearShot();
    };
    window.addEventListener('blur', forceClearShot);
    document.addEventListener('visibilitychange', onVisChange);

    let raf = 0;
    const sync = () => {
      const next = controller.getVisualState();
      if (!visualStatesEqual(prevVisRef.current, next)) {
        prevVisRef.current = next;
        setVis(next);
      }
      raf = requestAnimationFrame(sync);
    };
    raf = requestAnimationFrame(sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('blur', forceClearShot);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [controller, modalLocked, canRenderChargeBar]);

  const checkCancelZoneHit = (clientX: number, clientY: number): boolean | undefined => {
    const el = cancelZoneRef.current;
    if (!el) return undefined;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return undefined;
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return true;
    }
    return undefined;
  };

  const handleShotDown =
    (category: TacticalShotCategory) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (modalLocked) return;
      e.preventDefault();
      e.stopPropagation();
      onUnlockAudio();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
      setDragHintCount(incrementDragHintCount());
      controller.beginShot(e.pointerId, category, e.clientX, e.clientY);
    };

  const handleShotMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (modalLocked) return;
    controller.moveShot(e.pointerId, e.clientX, e.clientY, checkCancelZoneHit(e.clientX, e.clientY));
  };

  const handleShotUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (modalLocked) return;
    const res = controller.endShot(e.pointerId);
    if (res.emitted) {
      onTriggerHaptic?.('medium');
    }
  };

  const handleCancelPointer = (e: React.PointerEvent<HTMLElement>) => {
    controller.cancelPointer(e.pointerId);
  };

  const showOnboardingText = dragHintCount <= 3;
  // M7.8 P1-1: Bind cancel chip strictly to single source of truth (never orphan when not charging / dead-ball)
  const showCancelChip = Boolean(
    canRenderChargeBar && !modalLocked && vis.activeShotCategory !== null,
  );

  return (
    <div
      className={`touch-overlay-root ${modalLocked ? 'touch-overlay-locked' : ''}`}
      data-modal-locked={modalLocked ? 'true' : 'false'}
    >
      {/* Left 3-in-1 Floating Smart Move / Split-Step / Lunge Joystick */}
      <UnifiedMoveJoystick
        controller={controller}
        visualState={vis}
        onUnlockAudio={onUnlockAudio}
        onTriggerHaptic={onTriggerHaptic}
      />

      {/* Right-Hand 3-Button Hold-to-Charge + Drag-to-Aim Cluster & Airborne Jump */}
      <div className="touch-right-cluster">
        {showCancelChip && (
          <div
            ref={cancelZoneRef}
            data-testid="touch-cancel-chip"
            className={`${
              showOnboardingText ? 'touch-cancel-zone' : 'touch-cancel-chip'
            } ${vis.inCancelZone ? 'touch-cancel-zone-active' : ''}`}
          >
            {showOnboardingText
              ? vis.inCancelZone
                ? '✕ 放開以取消'
                : '拖曳調整落點 · 上滑至此取消'
              : '✕ 取消'}
          </div>
        )}

        <div className={`touch-right-grid ${isServeSelf ? 'touch-right-grid-serve' : ''}`}>
          {!isServeSelf && (
            <button
              type="button"
              className="touch-btn touch-btn-glass touch-btn-jump"
              data-testid="touch-jump-btn"
              onPointerDown={(e) => {
                if (modalLocked) return;
                e.preventDefault();
                e.stopPropagation();
                onUnlockAudio();
                controller.triggerJump();
                onTriggerHaptic?.('medium');
              }}
            >
              <ShotGlyphSvg kind="jump" />
              <span className="touch-btn-main">起跳</span>
            </button>
          )}

          <button
            type="button"
            className={`touch-btn touch-btn-glass touch-btn-shot touch-shot-attack ${
              vis.activeShotCategory === 'ATTACK' ? 'touch-btn-charging' : ''
            } ${isServeSelf ? 'touch-serve-slot-a' : ''}`}
            onPointerDown={handleShotDown('ATTACK')}
            onPointerMove={handleShotMove}
            onPointerUp={handleShotUp}
            onPointerCancel={handleCancelPointer}
          >
            <CircularChargeRing
              active={vis.activeShotCategory === 'ATTACK'}
              progress={vis.chargeLevel}
            />
            <ShotGlyphSvg kind={isServeSelf ? 'flick' : 'attack'} />
            <span className="touch-btn-main">{isServeSelf ? '平快發' : '攻擊'}</span>
          </button>

          <button
            type="button"
            className={`touch-btn touch-btn-glass touch-btn-shot touch-shot-clear ${
              vis.activeShotCategory === 'CLEAR_LIFT' ? 'touch-btn-charging' : ''
            } ${isServeSelf ? 'touch-serve-slot-b' : ''}`}
            onPointerDown={handleShotDown('CLEAR_LIFT')}
            onPointerMove={handleShotMove}
            onPointerUp={handleShotUp}
            onPointerCancel={handleCancelPointer}
          >
            <CircularChargeRing
              active={vis.activeShotCategory === 'CLEAR_LIFT'}
              progress={vis.chargeLevel}
            />
            <ShotGlyphSvg kind={isServeSelf ? 'high_serve' : 'clear'} />
            <span className="touch-btn-main">{isServeSelf ? '高遠發' : '高遠/挑'}</span>
          </button>

          <button
            type="button"
            className={`touch-btn touch-btn-glass touch-btn-shot touch-shot-net ${
              vis.activeShotCategory === 'TRANSITION_NET' ? 'touch-btn-charging' : ''
            } ${isServeSelf ? 'touch-serve-slot-c' : ''}`}
            onPointerDown={handleShotDown('TRANSITION_NET')}
            onPointerMove={handleShotMove}
            onPointerUp={handleShotUp}
            onPointerCancel={handleCancelPointer}
          >
            <CircularChargeRing
              active={vis.activeShotCategory === 'TRANSITION_NET'}
              progress={vis.chargeLevel}
            />
            <ShotGlyphSvg kind={isServeSelf ? 'short_serve' : 'net'} />
            <span className="touch-btn-main">{isServeSelf ? '網前短' : '過渡/小'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
