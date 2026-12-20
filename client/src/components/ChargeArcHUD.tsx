import type { ChargeZone } from '@aeroshuttle/shared';

export interface ChargeArcHUDProps {
  visible: boolean;
  chargeRatio: number;
  shotLabel: string | null;
  goldenRange: [number, number];
  chargeZone: ChargeZone;
}

const ZONE_COLOR: Record<ChargeZone, string> = {
  controllable: '#34d399',
  sweet_power: '#facc15',
  overcharge: '#f97316',
};

/**
 * M7.2 Slim Horizontal Charge Bar
 * 取代中央半圓儀表板，置於畫面中下方邊緣（軌道高度 <= 10px），僅於蓄力時顯示，
 * 完整標註 50% 甜蜜力道區（由 goldenRange 決定區間）。
 */
export function ChargeArcHUD({
  visible,
  chargeRatio,
  shotLabel,
  goldenRange,
  chargeZone,
}: ChargeArcHUDProps) {
  if (!visible) return null;

  const clamped = Math.max(0, Math.min(1, chargeRatio));
  const [gStart, gEnd] = goldenRange;
  const sweetLeftPct = Math.max(0, Math.min(100, gStart * 100));
  const sweetWidthPct = Math.max(0, Math.min(100 - sweetLeftPct, (gEnd - gStart) * 100));
  const fillPct = clamped * 100;
  const activeColor = ZONE_COLOR[chargeZone];

  const zoneText =
    chargeZone === 'overcharge'
      ? '滿蓄力邊緣'
      : chargeZone === 'sweet_power'
        ? '50% 甜蜜力道區'
        : `${Math.round(fillPct)}%`;

  return (
    <div
      className={`charge-bar-hud ${chargeZone === 'sweet_power' ? 'charge-bar-sweet-glow' : ''}`}
      role="status"
      aria-live="off"
      data-charge-zone={chargeZone}
    >
      <div className="charge-bar-meta">
        {shotLabel && <span className="charge-shot-pill">{shotLabel}</span>}
        <span className="charge-zone-text" style={{ color: activeColor }}>
          {zoneText}
        </span>
      </div>
      <div className="charge-bar-track" data-testid="charge-bar-track" style={{ height: 6 }}>
        <div
          className="charge-bar-sweet-band"
          style={{
            left: `${sweetLeftPct}%`,
            width: `${sweetWidthPct}%`,
          }}
        />
        <div
          className="charge-bar-fill"
          style={{
            width: `${fillPct}%`,
            backgroundColor: activeColor,
          }}
        />
        <div
          className="charge-bar-needle"
          style={{
            left: `${fillPct}%`,
          }}
        />
      </div>
    </div>
  );
}
