import type { MatchSettlementResult } from '../profile/LocalProfileRepository.js';
import { IconCheck, IconExit, IconRefresh } from './UiIcons.js';

export interface BroadcastScoreSummaryModalProps {
  variant: 'INTERVAL_BREAK' | 'GAME_END_SUMMARY' | 'MATCH_END';
  gameNumber: number;
  humanScore: number;
  aiScore: number;
  humanGamesWon?: number;
  aiGamesWon?: number;
  winner?: 'human' | 'ai' | null;
  bannerText?: string | null;
  longestRally: number;
  humanWinners: number;
  opponentErrors: number;
  sidesWillSwap?: boolean;
  gameScores?: ReadonlyArray<{ game: number; human: number; ai: number; winner: 'human' | 'ai' }>;
  settlement?: MatchSettlementResult | null;
  primaryLabel: string;
  onPrimary: () => void;
  onReturnToLobby?: () => void;
}

/**
 * Stage 3/3 Symmetrical BWF Broadcast Data Card (width: min(84vw, 620px)).
 * Handles 11-pt Technical Interval, Game-End Summary, and Match-End Summary.
 */
export function BroadcastScoreSummaryModal({
  variant,
  gameNumber,
  humanScore,
  aiScore,
  humanGamesWon = 0,
  aiGamesWon = 0,
  winner = null,
  bannerText,
  longestRally,
  humanWinners,
  opponentErrors,
  sidesWillSwap = false,
  gameScores,
  settlement,
  primaryLabel,
  onPrimary,
  onReturnToLobby,
}: BroadcastScoreSummaryModalProps) {
  const ribbonTag =
    variant === 'INTERVAL_BREAK'
      ? `BWF TECHNICAL INTERVAL · G${gameNumber}`
      : variant === 'GAME_END_SUMMARY'
        ? `GAME ${gameNumber} COMPLETE`
        : 'MATCH COMPLETE';
  const headline =
    bannerText ??
    (variant === 'INTERVAL_BREAK'
      ? `第 ${gameNumber} 局 · 技術暫停`
      : variant === 'GAME_END_SUMMARY'
        ? winner === 'human'
          ? `你拿下第 ${gameNumber} 局！`
          : `對手拿下第 ${gameNumber} 局`
        : winner === 'human'
          ? '恭喜獲勝！'
          : '對手獲勝');

  const showGameScore = variant === 'MATCH_END';
  const leftVal = showGameScore ? humanGamesWon : humanScore;
  const rightVal = showGameScore ? aiGamesWon : aiScore;

  return (
    <div
      className="bwf-broadcast-card"
      data-testid={variant === 'MATCH_END' ? 'match-end-summary' : `broadcast-${variant.toLowerCase()}`}
    >
      {/* Top Tournament Color Ribbon */}
      <div className={`bwf-ribbon ${winner === 'ai' ? 'is-ai-win' : ''}`}>
        <span className="bwf-ribbon-tag">{ribbonTag}</span>
        <span className="bwf-ribbon-title">{headline}</span>
      </div>

      {/* Oversized Italic Head-to-Head Score + Team Light Bars */}
      <div className="bwf-h2h-row">
        <div className="bwf-team-block is-human">
          <span className="bwf-team-bar" aria-hidden="true" />
          <span className="bwf-team-label">你</span>
          <span className="bwf-team-sub">局數 {humanGamesWon}</span>
        </div>
        <div className="bwf-score-clash">
          <span className="bwf-score-big is-human">{leftVal}</span>
          <span className="bwf-score-colon">:</span>
          <span className="bwf-score-big is-ai">{rightVal}</span>
        </div>
        <div className="bwf-team-block is-ai">
          <span className="bwf-team-bar" aria-hidden="true" />
          <span className="bwf-team-label">AI</span>
          <span className="bwf-team-sub">局數 {aiGamesWon}</span>
        </div>
      </div>

      {gameScores && gameScores.length > 0 && (
        <div className="bwf-game-chips">
          {gameScores.map((gs) => (
            <span
              key={gs.game}
              className={`bwf-game-chip ${gs.winner === 'human' ? 'chip-win' : 'chip-loss'}`}
            >
              G{gs.game} {gs.human} : {gs.ai}
            </span>
          ))}
        </div>
      )}

      {/* 3-Column Stat Data Cards */}
      <div className="bwf-stat-grid">
        <div
          className="bwf-stat-cell"
          data-testid={variant === 'INTERVAL_BREAK' ? 'interval-longest-rally' : undefined}
        >
          <span className="bwf-stat-val">{longestRally}</span>
          <span className="bwf-stat-lbl">最長多拍</span>
        </div>
        <div className="bwf-stat-cell is-cyan">
          <span className="bwf-stat-val">{humanWinners}</span>
          <span className="bwf-stat-lbl">我方致勝分</span>
        </div>
        <div className="bwf-stat-cell is-gold">
          <span className="bwf-stat-val">{opponentErrors}</span>
          <span className="bwf-stat-lbl">對手失誤數</span>
        </div>
      </div>

      {sidesWillSwap && (
        <p className="bwf-swap-note">雙方換邊（場館風場將於下一局反轉）</p>
      )}

      {settlement && (
        <div className="match-reward-box bwf-reward-strip" data-testid="match-reward-box">
          <strong>獲得金幣 +{settlement.totalCoinsEarned.toLocaleString()}</strong>
          <div className="match-reward-meta">
            <span>對戰 +{settlement.matchCoins}</span>
            {settlement.firstClearCoins > 0 && (
              <span>巡迴首通 +{settlement.firstClearCoins.toLocaleString()}</span>
            )}
            {settlement.starCoins > 0 && (
              <span>
                生涯 {settlement.starsEarned}★ +{settlement.starCoins.toLocaleString()}
              </span>
            )}
            {settlement.unlockedWokFree && (
              <span className="match-reward-unlock">🎁 首勝免費解鎖「黑鐵炒鍋」</span>
            )}
          </div>
        </div>
      )}

      {/* Centered Chamfered Action Buttons */}
      <div className="bwf-cta-row">
        {onReturnToLobby && (
          <button type="button" className="sys-btn-ghost" onClick={onReturnToLobby}>
            <IconExit size={15} />
            <span>返回大廳</span>
          </button>
        )}
        <button type="button" className="sys-btn-primary bwf-main-cta" onClick={onPrimary}>
          {variant === 'MATCH_END' ? <IconRefresh size={15} /> : <IconCheck size={16} />}
          <span>{primaryLabel}</span>
        </button>
      </div>
    </div>
  );
}

export interface HawkEyeVerdictBannerProps {
  challengerLabel: string;
  trueInBounds: boolean;
  callLabel: string;
  absDistanceToLineMm: number;
  overturned: boolean;
  challengesRemainingAfter: number;
}

/**
 * Slanted BWF Hawk-Eye IRS Verdict Banner with oversized glowing IN/OUT
 * and precision millimeter ruler gauge.
 */
export function HawkEyeVerdictBanner({
  challengerLabel,
  trueInBounds,
  callLabel,
  absDistanceToLineMm,
  overturned,
  challengesRemainingAfter,
}: HawkEyeVerdictBannerProps) {
  const maxScaleMm = 160;
  const clampedMm = Math.max(0, Math.min(maxScaleMm, absDistanceToLineMm));
  const pinPct = (clampedMm / maxScaleMm) * 100;
  const tightPct = (40 / maxScaleMm) * 100;

  return (
    <div
      className={`bwf-hawkeye-verdict ${trueInBounds ? 'is-in' : 'is-out'}`}
      data-testid="hawkeye-verdict-banner"
    >
      <div className="bwf-he-top">
        <span className="bwf-he-brand">HAWK-EYE IRS · OFFICIAL CALL</span>
        <span className="bwf-he-challenger">挑戰方：{challengerLabel}</span>
      </div>
      <div className="bwf-he-center">
        <span className="bwf-he-word">{trueInBounds ? 'IN' : 'OUT'}</span>
        <div className="bwf-he-meta">
          <strong>
            {callLabel} · {absDistanceToLineMm.toFixed(1)} mm
          </strong>
          <span>
            {overturned
              ? '挑戰成功！改判得分（保留次數）'
              : `挑戰失敗！維持原判（剩餘 ${challengesRemainingAfter} 次）`}
          </span>
        </div>
      </div>
      <div className="bwf-he-ruler" aria-label={`距線 ${absDistanceToLineMm.toFixed(1)} 毫米`}>
        <div className="bwf-he-ruler-track">
          <div className="bwf-he-ruler-tight" style={{ width: `${tightPct}%` }} />
          <span className="bwf-he-ruler-pin" style={{ left: `${pinPct}%` }} />
        </div>
        <div className="bwf-he-ruler-labels">
          <span>0 mm 線緣</span>
          <span style={{ left: `${tightPct}%` }} className="bwf-he-mark-40">
            40 mm
          </span>
          <span>160 mm+</span>
        </div>
      </div>
    </div>
  );
}
