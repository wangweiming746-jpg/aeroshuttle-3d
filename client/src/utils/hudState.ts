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
