import type { TacticalShotCategory } from '@aeroshuttle/shared';
import { useEffect, useRef, useState } from 'react';
import type { TouchInputController, TouchVisualState } from '../input/TouchInputController.js';
import type { HapticStyle } from '../platform/NativeBridge.js';
import { UnifiedMoveJoystick } from './UnifiedMoveJoystick.js';

export interface TouchControlsOverlayProps {
  controller: TouchInputController;
  isServeTurn: boolean;
  isServePhase?: boolean;
  onUnlockAudio: () => void;
  onTriggerHaptic?: (style: HapticStyle) => void;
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

export function TouchControlsOverlay({
  controller,
  isServeTurn,
  isServePhase = false,
  onUnlockAudio,
  onTriggerHaptic,
}: TouchControlsOverlayProps) {
  const [vis, setVis] = useState<TouchVisualState>(INITIAL_VISUAL);
  const cancelZoneRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const sync = () => {
      setVis(controller.getVisualState());
      raf = requestAnimationFrame(sync);
    };
    raf = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(raf);
  }, [controller]);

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
      e.preventDefault();
      e.stopPropagation();
      onUnlockAudio();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
      controller.beginShot(e.pointerId, category, e.clientX, e.clientY);
    };

  const handleShotMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    controller.moveShot(e.pointerId, e.clientX, e.clientY, checkCancelZoneHit(e.clientX, e.clientY));
  };

  const handleShotUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const res = controller.endShot(e.pointerId);
    if (res.emitted) {
      onTriggerHaptic?.('medium');
    }
  };

  const handleCancelPointer = (e: React.PointerEvent<HTMLElement>) => {
    controller.cancelPointer(e.pointerId);
  };

  return (
    <div className="touch-overlay-root">
      {/* Left 3-in-1 Floating Smart Move / Split-Step / Lunge Joystick */}
      <UnifiedMoveJoystick
        controller={controller}
        visualState={vis}
        onUnlockAudio={onUnlockAudio}
        onTriggerHaptic={onTriggerHaptic}
      />

      {/* Right-Hand 3-Button Hold-to-Charge + Drag-to-Aim Cluster & Airborne Jump */}
      <div className="touch-right-cluster">
        {vis.activeShotCategory !== null && (
          <div
            ref={cancelZoneRef}
            className={`touch-cancel-zone ${vis.inCancelZone ? 'touch-cancel-zone-active' : ''}`}
          >
            {vis.inCancelZone
              ? '✕ 放開以取消蓄力'
              : `拖曳調整落點 · 蓄力 ${Math.round(vis.chargeLevel * 100)}%（上滑至此取消）`}
          </div>
        )}

        <div className="touch-right-grid">
          {!isServePhase && !isServeTurn && (
            <button
              type="button"
              className="touch-btn touch-btn-jump"
              data-testid="touch-jump-btn"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onUnlockAudio();
                controller.triggerJump();
                onTriggerHaptic?.('medium');
              }}
            >
              <span className="touch-btn-main">起跳</span>
              <span className="touch-btn-sub">殺／切／平高</span>
            </button>
          )}

          <button
            type="button"
            className={`touch-btn touch-btn-shot touch-shot-attack ${
              vis.activeShotCategory === 'ATTACK' ? 'touch-btn-charging' : ''
            }`}
            onPointerDown={handleShotDown('ATTACK')}
            onPointerMove={handleShotMove}
            onPointerUp={handleShotUp}
            onPointerCancel={handleCancelPointer}
          >
            <span className="touch-btn-main">{isServeTurn ? '平快發' : '攻擊'}</span>
            <span className="touch-btn-sub">{isServeTurn ? '偷發後場' : '撲／殺／抽'}</span>
          </button>

          <button
            type="button"
            className={`touch-btn touch-btn-shot touch-shot-clear ${
              vis.activeShotCategory === 'CLEAR_LIFT' ? 'touch-btn-charging' : ''
            }`}
            onPointerDown={handleShotDown('CLEAR_LIFT')}
            onPointerMove={handleShotMove}
            onPointerUp={handleShotUp}
            onPointerCancel={handleCancelPointer}
          >
            <span className="touch-btn-main">{isServeTurn ? '高遠發' : '高遠/挑'}</span>
            <span className="touch-btn-sub">{isServeTurn ? '單打深球' : '調動後場'}</span>
          </button>

          <button
            type="button"
            className={`touch-btn touch-btn-shot touch-shot-net ${
              vis.activeShotCategory === 'TRANSITION_NET' ? 'touch-btn-charging' : ''
            }`}
            onPointerDown={handleShotDown('TRANSITION_NET')}
            onPointerMove={handleShotMove}
            onPointerUp={handleShotUp}
            onPointerCancel={handleCancelPointer}
          >
            <span className="touch-btn-main">{isServeTurn ? '網前短' : '過渡/小'}</span>
            <span className="touch-btn-sub">{isServeTurn ? '貼線發球' : '放搓勾吊'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
