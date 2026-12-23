import type { ArcadeWeaponId, RacketModelId } from '@aeroshuttle/shared';

export function WeaponArtworkSvg({
  weaponId,
  className,
}: {
  weaponId: ArcadeWeaponId;
  className?: string;
}) {
  if (weaponId === 'PLASMA_SABER') {
    return (
      <svg viewBox="0 0 180 140" className={className} aria-hidden="true">
        <defs>
          <radialGradient id="wk-plasma-glow" cx="50%" cy="48%" r="48%">
            <stop offset="0%" stopColor="#00E5FF" stopOpacity="0.45" />
            <stop offset="65%" stopColor="#A855F7" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="wk-plasma-blade" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#0EA5E9" />
            <stop offset="50%" stopColor="#E0F2FE" />
            <stop offset="100%" stopColor="#C084FC" />
          </linearGradient>
        </defs>
        <circle cx="90" cy="70" r="64" fill="url(#wk-plasma-glow)" />
        <g transform="rotate(-38 90 70)">
          {/* Twin mirage echoes */}
          <rect x="86" y="14" width="8" height="78" rx="4" fill="#A855F7" opacity="0.28" transform="translate(-18 6) rotate(-10 90 70)" />
          <rect x="86" y="14" width="8" height="78" rx="4" fill="#00E5FF" opacity="0.28" transform="translate(18 6) rotate(10 90 70)" />
          {/* Main plasma blade */}
          <rect x="84" y="10" width="12" height="84" rx="6" fill="url(#wk-plasma-blade)" />
          <rect x="87.5" y="12" width="5" height="80" rx="2.5" fill="#FFFFFF" opacity="0.92" />
          {/* Hilt & emitter guard */}
          <path d="M74 92h32l-4 8H78l-4-8Z" fill="#1E293B" stroke="#00E5FF" strokeWidth="1.5" />
          <rect x="82" y="100" width="16" height="28" rx="3" fill="#0F172A" stroke="#64748B" strokeWidth="1.5" />
          <path d="M82 108h16M82 116h16" stroke="#38BDF8" strokeWidth="1.5" opacity="0.7" />
          <circle cx="90" cy="96" r="2.6" fill="#00E5FF" />
        </g>
        <path d="M40 34l3 7 7 3-7 3-3 7-3-7-7-3 7-3 3-7ZM142 92l2 5 5 2-5 2-2 5-2-5-5-2 5-2 2-5Z" fill="#E9D5FF" opacity="0.85" />
      </svg>
    );
  }

  if (weaponId === 'FLAME_DRAGON') {
    return (
      <svg viewBox="0 0 180 140" className={className} aria-hidden="true">
        <defs>
          <radialGradient id="wk-flame-glow" cx="50%" cy="46%" r="50%">
            <stop offset="0%" stopColor="#FFB800" stopOpacity="0.52" />
            <stop offset="55%" stopColor="#FF3D2E" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="wk-flame-rim" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="45%" stopColor="#F97316" />
            <stop offset="100%" stopColor="#991B1B" />
          </linearGradient>
        </defs>
        <circle cx="90" cy="68" r="64" fill="url(#wk-flame-glow)" />
        {/* Flame aura */}
        <path d="M90 12c16 14 36 22 30 48-2 10-8 16-14 20 8-12 6-24-4-32-2 12-10 18-12 24-6-6-10-14-8-26-10 8-14 20-8 34-10-6-16-16-14-30 2-18 16-24 30-38Z" fill="#F97316" opacity="0.5" />
        <g transform="rotate(28 90 72)">
          <ellipse cx="90" cy="48" rx="28" ry="34" fill="rgba(24,10,10,0.65)" stroke="url(#wk-flame-rim)" strokeWidth="5.5" />
          {/* Dragon wing horns */}
          <path d="M62 38l-14-14 18 4M118 38l14-14-18 4" fill="#F97316" stroke="#FEF08A" strokeWidth="1.2" />
          {/* String grid */}
          <path d="M74 20v56M90 14v68M106 20v56M64 36h52M63 48h54M65 60h50" stroke="#FDE047" strokeWidth="1" opacity="0.55" />
          <path d="M84 82h12l-3 10h-6l-3-10Z" fill="#F59E0B" />
          <rect x="86" y="92" width="8" height="22" fill="#450A0A" stroke="#F97316" strokeWidth="1" />
          <rect x="84" y="112" width="12" height="22" rx="2" fill="#1C1917" stroke="#FFB800" strokeWidth="1.2" />
        </g>
      </svg>
    );
  }

  if (weaponId === 'CHRONO_SCEPTER') {
    return (
      <svg viewBox="0 0 180 140" className={className} aria-hidden="true">
        <defs>
          <radialGradient id="wk-chrono-glow" cx="50%" cy="46%" r="48%">
            <stop offset="0%" stopColor="#00E5FF" stopOpacity="0.48" />
            <stop offset="60%" stopColor="#1D4ED8" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="wk-chrono-gold" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="50%" stopColor="#FFB800" />
            <stop offset="100%" stopColor="#92400E" />
          </linearGradient>
        </defs>
        <circle cx="90" cy="68" r="64" fill="url(#wk-chrono-glow)" />
        <g transform="rotate(-22 90 72)">
          {/* Outer astral clock ring */}
          <circle cx="90" cy="48" r="30" fill="rgba(6,24,44,0.82)" stroke="url(#wk-chrono-gold)" strokeWidth="5" />
          <circle cx="90" cy="48" r="22" fill="none" stroke="#00E5FF" strokeWidth="1.5" strokeDasharray="3 4" />
          {/* Clock crown */}
          <path d="M84 14h12v6H84z" fill="url(#wk-chrono-gold)" />
          <circle cx="90" cy="11" r="5" fill="none" stroke="url(#wk-chrono-gold)" strokeWidth="2.4" />
          {/* Clock hands */}
          <path d="M90 48V31M90 48l12 8" stroke="#E0F2FE" strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="90" cy="48" r="3.5" fill="#00E5FF" />
          {/* Side cryo spikes */}
          <path d="M58 48l-10-4 10 10M122 48l10-4-10 10" fill="#38BDF8" opacity="0.85" />
          {/* Shaft & handle */}
          <rect x="86" y="78" width="8" height="24" fill="url(#wk-chrono-gold)" />
          <rect x="83" y="102" width="14" height="28" rx="3" fill="#0F172A" stroke="#00E5FF" strokeWidth="1.4" />
        </g>
      </svg>
    );
  }

  if (weaponId === 'BANANA_FAN') {
    return (
      <svg viewBox="0 0 180 140" className={className} aria-hidden="true">
        <defs>
          <radialGradient id="wk-fan-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.46" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="wk-fan-leaf" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#86EFAC" />
            <stop offset="55%" stopColor="#10B981" />
            <stop offset="100%" stopColor="#065F46" />
          </linearGradient>
        </defs>
        <circle cx="90" cy="68" r="62" fill="url(#wk-fan-glow)" />
        <g transform="rotate(14 90 74)">
          <path d="M90 96 C54 88 40 52 58 24 C74 8 106 8 122 24 C140 52 126 88 90 96Z" fill="url(#wk-fan-leaf)" stroke="#BBF7D0" strokeWidth="2" />
          <path d="M90 92V16M90 72L64 48M90 72l26-24M90 54L68 34M90 54l22-20" stroke="#ECFDF5" strokeWidth="1.6" opacity="0.7" />
          <rect x="85" y="94" width="10" height="32" rx="3" fill="#78350F" stroke="#FDE047" strokeWidth="1.2" />
        </g>
        <path d="M26 70c14-6 26-2 36 4M122 64c12-6 24-4 34 2" stroke="#6EE7B7" strokeWidth="2" strokeLinecap="round" opacity="0.65" fill="none" />
      </svg>
    );
  }

  // WOK_IRON
  return (
    <svg viewBox="0 0 180 140" className={className} aria-hidden="true">
      <defs>
        <radialGradient id="wk-wok-glow" cx="50%" cy="46%" r="50%">
          <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="wk-wok-metal" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#475569" />
          <stop offset="50%" stopColor="#1F2937" />
          <stop offset="100%" stopColor="#090D16" />
        </linearGradient>
      </defs>
      <circle cx="90" cy="68" r="62" fill="url(#wk-wok-glow)" />
      <g transform="rotate(32 90 72)">
        <circle cx="90" cy="52" r="35" fill="url(#wk-wok-metal)" stroke="#F59E0B" strokeWidth="3.5" />
        <circle cx="90" cy="52" r="27" fill="none" stroke="#94A3B8" strokeWidth="1.2" opacity="0.45" />
        <ellipse cx="78" cy="40" rx="10" ry="6" fill="#FFFFFF" opacity="0.12" transform="rotate(-35 78 40)" />
        <path d="M84 86h12l-2 10h-8l-2-10Z" fill="#B45309" />
        <rect x="85" y="96" width="10" height="32" rx="4" fill="#451A03" stroke="#F59E0B" strokeWidth="1.2" />
      </g>
    </svg>
  );
}

export function RacketArtworkSvg({
  racketId,
  className,
}: {
  racketId: RacketModelId;
  className?: string;
}) {
  const palette: Record<RacketModelId, { rim: string; glow: string; stencil: string; grip: string }> = {
    starter_alloy: { rim: '#94A3B8', glow: '#64748B', stencil: '#CBD5E1', grip: '#111827' },
    aero_isometric: { rim: '#E2E8F0', glow: '#00E5FF', stencil: '#CAB072', grip: '#F8FAFC' },
    kinetic_aero: { rim: '#22D3EE', glow: '#A855F7', stencil: '#00E5FF', grip: '#E2F5FA' },
    vortex_box: { rim: '#FFB800', glow: '#FFB800', stencil: '#FFB800', grip: '#181C22' },
  };
  const p = palette[racketId];

  return (
    <svg viewBox="0 0 180 140" className={className} aria-hidden="true">
      <defs>
        <radialGradient id={`rk-glow-${racketId}`} cx="50%" cy="46%" r="50%">
          <stop offset="0%" stopColor={p.glow} stopOpacity="0.42" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="90" cy="68" r="60" fill={`url(#rk-glow-${racketId})`} />
      <g transform="rotate(26 90 70)">
        <ellipse
          cx="90"
          cy="48"
          rx={racketId === 'kinetic_aero' ? 24 : 26}
          ry="33"
          fill="rgba(8,13,24,0.68)"
          stroke={p.rim}
          strokeWidth={racketId === 'vortex_box' ? 6 : 4.5}
        />
        <path
          d="M74 22v52M82 16v64M90 15v66M98 16v64M106 22v52M66 36h48M64 48h52M66 60h48"
          stroke={p.stencil}
          strokeWidth="0.9"
          opacity="0.52"
        />
        {racketId !== 'starter_alloy' && (
          <text
            x="90"
            y="55"
            textAnchor="middle"
            fill={p.stencil}
            fontSize="18"
            fontWeight="900"
            fontFamily="sans-serif"
            opacity="0.85"
          >
            {racketId === 'vortex_box' ? 'V' : racketId === 'kinetic_aero' ? 'K' : 'A'}
          </text>
        )}
        <path d="M84 80h12l-3 9h-6l-3-9Z" fill={p.rim} opacity="0.9" />
        <rect x="87" y="89" width="6" height="22" fill={p.rim} opacity="0.7" />
        <rect x="84.5" y="111" width="11" height="24" rx="2" fill={p.grip} stroke={p.rim} strokeWidth="1" />
      </g>
    </svg>
  );
}

export function BundleArtworkSvg({
  kind,
  className,
}: {
  kind: 'NO_ADS' | 'BUNDLE';
  className?: string;
}) {
  if (kind === 'NO_ADS') {
    return (
      <svg viewBox="0 0 180 140" className={className} aria-hidden="true">
        <defs>
          <radialGradient id="bd-noads-glow" cx="50%" cy="50%" r="48%">
            <stop offset="0%" stopColor="#00E5FF" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="90" cy="70" r="60" fill="url(#bd-noads-glow)" />
        <path d="M90 22l40 16v30c0 24-16 42-40 50-24-8-40-26-40-50V38l40-16Z" fill="rgba(10,20,38,0.88)" stroke="#00E5FF" strokeWidth="3.5" />
        <text x="90" y="74" textAnchor="middle" fill="#F8FAFC" fontSize="22" fontWeight="900" fontFamily="sans-serif">
          NO AD
        </text>
        <line x1="62" y1="90" x2="118" y2="46" stroke="#FF3D2E" strokeWidth="4" strokeLinecap="round" opacity="0.85" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 180 140" className={className} aria-hidden="true">
      <defs>
        <radialGradient id="bd-vip-glow" cx="50%" cy="48%" r="52%">
          <stop offset="0%" stopColor="#FFB800" stopOpacity="0.58" />
          <stop offset="65%" stopColor="#A855F7" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="bd-vip-crown" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="55%" stopColor="#FFB800" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
      </defs>
      <circle cx="90" cy="68" r="66" fill="url(#bd-vip-glow)" />
      <polygon points="90,16 144,44 144,96 90,124 36,96 36,44" fill="rgba(18,14,34,0.86)" stroke="url(#bd-vip-crown)" strokeWidth="3.5" />
      <path d="M58 84l8-28 24 14 24-14 8 28H58Z" fill="url(#bd-vip-crown)" stroke="#FEF08A" strokeWidth="1.5" />
      <circle cx="66" cy="52" r="4" fill="#00E5FF" />
      <circle cx="90" cy="44" r="4.5" fill="#FEF08A" />
      <circle cx="114" cy="52" r="4" fill="#FF3D2E" />
      <text x="90" y="106" textAnchor="middle" fill="#FEF08A" fontSize="13" fontWeight="900" letterSpacing="2" fontFamily="sans-serif">
        ALL ACCESS
      </text>
    </svg>
  );
}
