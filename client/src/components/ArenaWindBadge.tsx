export type WindClassification = 'CALM' | 'TAILWIND' | 'HEADWIND' | 'CROSSWIND';

export interface RelativeWindInfo {
  speedMs: number;
  relativeAngleDeg: number;
  classification: WindClassification;
  label: string;
  tone: 'calm' | 'tailwind' | 'headwind' | 'crosswind';
}

/**
 * M7.4 Fix 8: Convert world HVAC wind vector relative to local player's court facing direction (+1 or -1 on Z).
 *  - 0 deg = pure tailwind (pushing forward behind player)
 *  - 180 deg = pure headwind (blowing into player's face)
 */
export function computeRelativeWind(
  windX: number,
  windZ: number,
  playerFacingZ: 1 | -1,
): RelativeWindInfo {
  const speedMs = Math.hypot(windX, windZ);
  if (speedMs < 0.05) {
    return {
      speedMs: 0,
      relativeAngleDeg: 0,
      classification: 'CALM',
      label: '微風 0.0 m/s',
      tone: 'calm',
    };
  }

  const windFwd = windZ * playerFacingZ;
  const windRight = windX * -playerFacingZ;
  const rawDeg = (Math.atan2(windRight, windFwd) * 180) / Math.PI;
  const relativeAngleDeg = Math.round(((rawDeg % 360) + 360) % 360);

  let classification: WindClassification = 'CROSSWIND';
  let prefix = '側風';
  let tone: RelativeWindInfo['tone'] = 'crosswind';

  if (windFwd > 0.05 && Math.abs(windFwd) >= Math.abs(windRight) * 0.5) {
    classification = 'TAILWIND';
    prefix = '順風';
    tone = 'tailwind';
  } else if (windFwd < -0.05 && Math.abs(windFwd) >= Math.abs(windRight) * 0.5) {
    classification = 'HEADWIND';
    prefix = '逆風';
    tone = 'headwind';
  }

  return {
    speedMs,
    relativeAngleDeg,
    classification,
    label: `${prefix} ${speedMs.toFixed(1)} m/s`,
    tone,
  };
}

export interface ArenaWindBadgeProps {
  windX?: number;
  windZ: number;
  playerFacingZ: 1 | -1;
  flippedPulse?: boolean;
}

export function ArenaWindBadge({
  windX = 0,
  windZ,
  playerFacingZ,
  flippedPulse = false,
}: ArenaWindBadgeProps) {
  const info = computeRelativeWind(windX, windZ, playerFacingZ);
  return (
    <div
      className={`arena-wind-badge wind-tone-${info.tone} ${flippedPulse ? 'wind-badge-pulse' : ''}`}
      data-testid="arena-wind-badge"
      title={`場館空調氣流：${info.label}（${info.relativeAngleDeg}°）`}
    >
      <span
        className="arena-wind-arrow"
        style={{ transform: `rotate(${info.relativeAngleDeg}deg)` }}
        aria-hidden="true"
      >
        ↑
      </span>
      <span className="arena-wind-text">{info.label}</span>
    </div>
  );
}
