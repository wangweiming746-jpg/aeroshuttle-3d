import type { ChargeZone } from '@aeroshuttle/shared';

export interface ChargeArcHUDProps {
  visible: boolean;
  chargeRatio: number;
  shotLabel: string | null;
  goldenRange: [number, number];
  chargeZone: ChargeZone;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArcSegment(cx: number, cy: number, r: number, tStart: number, tEnd: number): string {
  // Arc sweeps from left-bottom 205 deg clockwise across top 270 deg to right-bottom 335 deg
  const startDeg = 205 + tStart * 130;
  const endDeg = 205 + tEnd * 130;
  const p1 = polarToCartesian(cx, cy, r, startDeg);
  const p2 = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
}

export function ChargeArcHUD({
  visible,
  chargeRatio,
  shotLabel,
  goldenRange,
  chargeZone,
}: ChargeArcHUDProps) {
  if (!visible) {
    return null;
  }

  const c = Math.max(0, Math.min(1, chargeRatio));
  const [gStart, gEnd] = goldenRange;
  const cx = 110;
  const cy = 98;
  const radius = 78;

  // Dynamic fill color follows zone & current charge level
  const activeColor =
    chargeZone === 'overcharge'
      ? '#f97316'
      : chargeZone === 'sweet_power'
        ? '#facc15'
        : '#34d399';

  const statusText =
    chargeZone === 'overcharge'
      ? '⚠ 過蓄警告'
      : chargeZone === 'sweet_power'
        ? '★ 黃金發力區'
        : gStart === 0 && gEnd <= 0.4
          ? '控球過渡段'
          : '精準控點';

  const needleDeg = 205 + c * 130;
  const needleOuter = polarToCartesian(cx, cy, radius + 7, needleDeg);
  const needleInner = polarToCartesian(cx, cy, radius - 7, needleDeg);

  return (
    <div className="charge-arc-hud" aria-live="polite">
      <svg width="220" height="88" viewBox="0 0 220 88" className="charge-arc-svg">
        {/* Base dark track */}
        <path
          d={describeArcSegment(cx, cy, radius, 0, 1)}
          fill="none"
          stroke="rgba(15, 23, 42, 0.85)"
          strokeWidth="12"
          strokeLinecap="round"
        />

        {/* Controllable / pre-golden region */}
        {gStart > 0.01 && (
          <path
            d={describeArcSegment(cx, cy, radius, 0, gStart)}
            fill="none"
            stroke="rgba(56, 189, 248, 0.35)"
            strokeWidth="8"
            strokeLinecap="round"
          />
        )}

        {/* Dynamic Golden Zone (right for Smash/Clear, mid-right for Drop, left for Net Shot) */}
        <path
          d={describeArcSegment(cx, cy, radius, gStart, gEnd)}
          fill="none"
          stroke="rgba(250, 204, 21, 0.65)"
          strokeWidth="9"
        />

        {/* Mid transition segment between left net-shot golden zone and 95% overcharge */}
        {gEnd < 0.94 && (
          <path
            d={describeArcSegment(cx, cy, radius, gEnd, 0.945)}
            fill="none"
            stroke="rgba(56, 189, 248, 0.35)"
            strokeWidth="8"
          />
        )}

        {/* Overcharge warning zone [0.95, 1.00] */}
        <path
          d={describeArcSegment(cx, cy, radius, 0.95, 1)}
          fill="none"
          stroke="rgba(249, 115, 22, 0.72)"
          strokeWidth="9"
          strokeLinecap="round"
        />

        {/* Active charge fill */}
        {c > 0.01 && (
          <path
            d={describeArcSegment(cx, cy, radius, 0, c)}
            fill="none"
            stroke={activeColor}
            strokeWidth="6.5"
            strokeLinecap="round"
          />
        )}

        {/* Current level indicator needle */}
        <line
          x1={needleInner.x}
          y1={needleInner.y}
          x2={needleOuter.x}
          y2={needleOuter.y}
          stroke="#ffffff"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>

      <div className="charge-arc-caption">
        <span className="charge-shot-pill">{shotLabel ?? '準備擊球'}</span>
        <span className="charge-zone-text" style={{ color: activeColor }}>
          {statusText} · {Math.round(c * 100)}%
        </span>
      </div>
    </div>
  );
}
