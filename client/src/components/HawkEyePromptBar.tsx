import { formatUiText } from '../utils/uiCopy.js';

export interface HawkEyePromptBarProps {
  visible: boolean;
  canChallenge: boolean;
  challengesRemaining: number;
  windowSecRemaining: number;
  announcement: string | null;
  pointBanner: string | null;
  isBlunder: boolean;
  touchActive: boolean;
  onChallenge: () => void;
  onSkip: () => void;
}

/**
 * M7.4 Fix 3: Single authoritative Hawk-Eye challenge prompt bar.
 * Renders at most one challenge button and one skip button, strictly gated by BWF eligibility.
 */
export function HawkEyePromptBar({
  visible,
  canChallenge,
  challengesRemaining,
  windowSecRemaining,
  announcement,
  pointBanner,
  isBlunder,
  touchActive,
  onChallenge,
  onSkip,
}: HawkEyePromptBarProps) {
  if (!visible || !canChallenge || challengesRemaining <= 0) {
    return null;
  }

  return (
    <div className="hud-card challenge-window-card hawkeye-prompt-bar" role="region" aria-label="鷹眼挑戰視窗">
      {announcement && (
        <div className={`line-judge-call ${isBlunder ? 'line-judge-call-blunder' : ''}`}>
          {announcement}
        </div>
      )}
      {pointBanner && (
        <div className="challenge-sub">{formatUiText(pointBanner, pointBanner, touchActive)}</div>
      )}
      <div className="challenge-timer-row">
        <div className="challenge-timer-bg">
          <div
            className="challenge-timer-fill"
            style={{
              width: `${Math.max(0, Math.min(100, (windowSecRemaining / 4.5) * 100))}%`,
            }}
          />
        </div>
        <span className="challenge-timer-text" data-testid="hawkeye-timer-text">
          {Math.max(1, Math.ceil(windowSecRemaining))}s
        </span>
      </div>
      <div className="cam-row hawkeye-prompt-actions">
        <button
          type="button"
          data-testid="hawkeye-challenge-btn"
          className={`btn btn-hawkeye ${isBlunder ? 'btn-hawkeye-pulse' : ''}`}
          onClick={onChallenge}
        >
          {formatUiText(
            `挑戰鷹眼 [V]（剩餘 ${challengesRemaining} 次）`,
            `挑戰鷹眼（剩餘 ${challengesRemaining} 次）`,
            touchActive,
          )}
        </button>
        <button
          type="button"
          data-testid="hawkeye-skip-btn"
          className="btn"
          onClick={onSkip}
        >
          {formatUiText('跳過 [Space]', '跳過', touchActive)}
        </button>
      </div>
    </div>
  );
}
