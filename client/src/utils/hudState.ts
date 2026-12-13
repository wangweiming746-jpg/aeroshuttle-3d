export type ActiveModal =
  | 'LOBBY'
  | 'MODE_SELECT'
  | 'ROOM_PANEL'
  | 'PAUSE'
  | 'SETTINGS'
  | 'HAWKEYE_RESULT'
  | 'MATCH_END'
  | null;

export interface HudVisibilityState {
  showTopScoreboard: boolean;
  showStageBanner: boolean;
  showTouchOverlay: boolean;
  showModalBackdrop: boolean;
}

export function deriveHudVisibility(activeModal: ActiveModal): HudVisibilityState {
  const modalOpen = activeModal !== null;
  return {
    showTopScoreboard: !modalOpen,
    showStageBanner: !modalOpen,
    showTouchOverlay: !modalOpen,
    showModalBackdrop: modalOpen,
  };
}

export interface ChargeBarGateInput {
  isCharging: boolean;
  isPaused: boolean;
  activeModal: ActiveModal;
  matchPhase: string;
}

export function deriveCanRenderChargeBar(params: ChargeBarGateInput): boolean {
  if (!params.isCharging || params.isPaused || params.activeModal !== null) {
    return false;
  }
  return (
    params.matchPhase === 'IN_RALLY' ||
    params.matchPhase === 'RALLY_IN_PROGRESS' ||
    params.matchPhase === 'SERVE_READY'
  );
}

export interface OverheadIndicatorGateInput {
  matchPhase: string;
  isPaused: boolean;
  activeModal: ActiveModal;
  cameraMode: string;
  shuttleInFlight: boolean;
  isProjectedAboveViewportTop: boolean;
  timeToLandSec: number | null;
}

/**
 * M7.4 Fix 4: Strictly prevent overhead indicator ("▲ 來球 0.0m 0.0s") from lingering
 * during dead-ball, point scored, challenge window, change-of-ends, pause, or ground contact.
 */
export function canShowOverheadIndicator(input: OverheadIndicatorGateInput): boolean {
  if (input.cameraMode !== 'first_person') {
    return false;
  }
  if (input.matchPhase !== 'IN_RALLY' && input.matchPhase !== 'RALLY_IN_PROGRESS') {
    return false;
  }
  if (input.isPaused || input.activeModal !== null) {
    return false;
  }
  if (!input.shuttleInFlight || !input.isProjectedAboveViewportTop) {
    return false;
  }
  if (input.timeToLandSec === null || input.timeToLandSec <= 0.02) {
    return false;
  }
  return true;
}
