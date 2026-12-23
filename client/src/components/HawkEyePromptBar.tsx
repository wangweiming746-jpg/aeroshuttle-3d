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
 * M7.4 + Stage 3/3: Single authoritative slanted BWF Hawk-Eye challenge prompt bar.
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
    <div
      className="bwf-hawkeye-prompt hawkeye-prompt-bar"
      role="region"
      aria-label="鷹眼挑戰視窗"
    >
      <div className="bwf-he-prompt-head">
        <span className="bwf-he-brand">HAWK-EYE CHALLENGE</span>
        <span className="challenge-timer-text" data-testid="hawkeye-timer-text">
          {Math.max(1, Math.ceil(windowSecRemaining))}s
        </span>
      </div>
      {announcement && (
        <div className={`bwf-he-prompt-call ${isBlunder ? 'line-judge-call-blunder' : ''}`}>
          {announcement}
        </div>
      )}
      {pointBanner && (
        <div className="bwf-he-prompt-sub">
          {formatUiText(pointBanner, pointBanner, touchActive)}
        </div>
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
      </div>
      <div className="bwf-he-prompt-actions">
        <button
          type="button"
          data-testid="hawkeye-challenge-btn"
          className={`sys-btn-primary bwf-he-btn-challenge ${isBlunder ? 'btn-hawkeye-pulse' : ''}`}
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
          className="sys-btn-secondary"
          onClick={onSkip}
        >
          {formatUiText('跳過 [Space]', '跳過', touchActive)}
        </button>
      </div>
    </div>
  );
}
