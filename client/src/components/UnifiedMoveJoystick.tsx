import { useEffect, useRef } from 'react';
import {
  JOYSTICK_LUNGE_BREAK_RATIO,
  JOYSTICK_OUTER_HINT_RATIO,
  type TouchInputController,
  type TouchVisualState,
} from '../input/TouchInputController.js';
import type { HapticStyle } from '../platform/NativeBridge.js';

export interface UnifiedMoveJoystickProps {
  controller: TouchInputController;
  visualState: TouchVisualState;
  onUnlockAudio: () => void;
  onTriggerHaptic?: (style: HapticStyle) => void;
}

export function UnifiedMoveJoystick({
  controller,
  visualState,
  onUnlockAudio,
  onTriggerHaptic,
}: UnifiedMoveJoystickProps) {
  const lastSplitIdRef = useRef<number>(0);
  const lastLungeIdRef = useRef<number>(0);

  useEffect(() => {
    if (visualState.splitFeedbackId > lastSplitIdRef.current) {
      lastSplitIdRef.current = visualState.splitFeedbackId;
      onTriggerHaptic?.('light');
    }
  }, [visualState.splitFeedbackId, onTriggerHaptic]);

  useEffect(() => {
    if (visualState.lungeFeedbackId > lastLungeIdRef.current) {
      lastLungeIdRef.current = visualState.lungeFeedbackId;
      onTriggerHaptic?.('double_short');
    }
  }, [visualState.lungeFeedbackId, onTriggerHaptic]);

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    onUnlockAudio();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic test events
    }
    controller.beginJoystick(e.pointerId, e.clientX, e.clientY);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const res = controller.moveJoystick(e.pointerId, e.clientX, e.clientY);
    if (res.triggered === 'lunge') {
      lastLungeIdRef.current = controller.getVisualState().lungeFeedbackId;
      onTriggerHaptic?.('double_short');
    }
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const res = controller.endJoystick(e.pointerId);
    if (res.triggered === 'split') {
      lastSplitIdRef.current = controller.getVisualState().splitFeedbackId;
      onTriggerHaptic?.('light');
    }
  };

  const handleCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    controller.cancelPointer(e.pointerId);
  };

  const outerProgress = Math.max(
    0,
    Math.min(
      1,
      (visualState.joystickDistRatio - JOYSTICK_OUTER_HINT_RATIO) /
        Math.max(0.05, JOYSTICK_LUNGE_BREAK_RATIO - JOYSTICK_OUTER_HINT_RATIO),
    ),
  );

  return (
    <div
      data-testid="unified-move-joystick"
      className="unified-move-joystick"
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleCancel}
    >
      {visualState.joystickActive && visualState.joystickOrigin && visualState.joystickKnob ? (
        <>
          {visualState.showOuterLungeRing && (
            <div
              className="unified-outer-ring"
              style={{
                left: visualState.joystickOrigin.x,
                top: visualState.joystickOrigin.y,
                opacity: 0.25 + outerProgress * 0.55,
              }}
            />
          )}
          <div
            className="touch-joystick-base"
            style={{ left: visualState.joystickOrigin.x, top: visualState.joystickOrigin.y }}
          />
          <div
            className="touch-joystick-knob"
            style={{ left: visualState.joystickKnob.x, top: visualState.joystickKnob.y }}
          />
        </>
      ) : (
        <div className="touch-joystick-hint">
          <svg
            className="unified-idle-cross"
            width="28"
            height="28"
            viewBox="0 0 28 28"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M14 4v20M4 14h20M11 7l3-3 3 3M11 21l3 3 3-3M7 11l-3 3 3 3M21 11l3 3-3 3"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>移動</span>
        </div>
      )}

      {visualState.splitFeedbackActive && visualState.splitFeedbackOrigin && (
        <div
          className="unified-feedback-anchor"
          style={{
            left: visualState.splitFeedbackOrigin.x,
            top: visualState.splitFeedbackOrigin.y,
          }}
        >
          <div className="unified-split-ripple" />
          <span className="unified-micro-badge unified-micro-badge-split">啟動</span>
        </div>
      )}

      {visualState.lungeFeedbackActive && visualState.lungeFeedbackOrigin && (
        <div
          className="unified-feedback-anchor"
          style={{
            left: visualState.lungeFeedbackOrigin.x,
            top: visualState.lungeFeedbackOrigin.y,
          }}
        >
          <div className="unified-lunge-flash" />
          <span className="unified-micro-badge unified-micro-badge-lunge">跨步</span>
        </div>
      )}
    </div>
  );
}
