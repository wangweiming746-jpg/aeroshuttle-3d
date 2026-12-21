export interface SmashSpeedBannerProps {
  visible: boolean;
  speedKmh: number;
  label?: string;
}

/**
 * Broadcast-style angled upper-side speed callout for sweet-spot smashes.
 * Automatically cleared after 1.1 s; strictly pointer-events: none and clear of top scoreboard.
 */
export function SmashSpeedBanner({
  visible,
  speedKmh,
  label = 'SMASH!',
}: SmashSpeedBannerProps) {
  if (!visible || !Number.isFinite(speedKmh) || speedKmh <= 0) {
    return null;
  }

  return (
    <div
      className="smash-speed-banner"
      data-testid="smash-speed-banner"
      role="status"
      aria-live="off"
    >
      <span className="smash-speed-num">{Math.round(speedKmh)}</span>
      <span className="smash-speed-unit">KM/H</span>
      <span className="smash-speed-sep">·</span>
      <span className="smash-speed-tag">{label}</span>
    </div>
  );
}
