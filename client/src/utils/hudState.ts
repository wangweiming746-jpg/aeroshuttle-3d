export type ActiveModal =
  | 'LOBBY'
  | 'MODE_SELECT'
  | 'ROOM_PANEL'
  | 'PAUSE'
  | 'SETTINGS'
  | 'INTERVAL_BREAK'
  | 'GAME_END_SUMMARY'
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

export function getRightTouchButtonMode(
  matchPhase: string,
  isLocalServing: boolean,
): 'SERVE_SELF' | 'PLAY' {
  if (matchPhase === 'SERVE_READY' && isLocalServing) {
    return 'SERVE_SELF';
  }
  return 'PLAY';
}

export interface ChargeBarGateInput {
  isCharging: boolean;
  isPaused: boolean;
  activeModal: ActiveModal;
  matchPhase: string;
  isLocalServing?: boolean;
}

export function deriveCanRenderChargeBar(params: ChargeBarGateInput): boolean {
  if (!params.isCharging || params.isPaused || params.activeModal !== null) {
    return false;
  }
  if (params.matchPhase === 'SERVE_READY') {
    return params.isLocalServing !== false;
  }
  return (
    params.matchPhase === 'IN_RALLY' ||
    params.matchPhase === 'RALLY_IN_PROGRESS'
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
 * M7.4 Fix 4 + M7.7 P0-5: Strictly prevent overhead indicator ("▲ 來球") from lingering
 * during dead-ball, point scored, challenge window, change-of-ends, pause, modals, or <= 0.05 s before ground contact.
 */
export function shouldShowOverheadNameBadges(
  matchMode: 'singles' | 'doubles',
  phase: string,
  uiModalActive: boolean,
): boolean {
  // 1v1 singles hides A1 / B1 overhead badges by default to keep the court clean
  if (matchMode === 'singles') {
    return false;
  }
  if (uiModalActive) {
    return false;
  }
  return (
    phase !== 'CHALLENGE_WINDOW' &&
    phase !== 'HAWKEYE_REPLAY' &&
    phase !== 'INTERVAL' &&
    phase !== 'GAME_END_SUMMARY' &&
    phase !== 'MATCH_OVER'
  );
}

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
  if (input.timeToLandSec === null || input.timeToLandSec <= 0.05) {
    return false;
  }
  return true;
}
