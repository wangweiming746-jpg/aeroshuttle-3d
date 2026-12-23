import type { SVGProps } from 'react';

export interface UiIconProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

function baseProps({ size = 16, className, ...rest }: UiIconProps): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    className: className ? `as-icon ${className}` : 'as-icon',
    ...rest,
  };
}

export function IconCoins(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="9.5" cy="9.5" r="5.5" />
      <path d="M14.2 10.6a5.5 5.5 0 1 1-3.6 3.6" />
      <path d="M9.5 7.2v4.6" />
    </svg>
  );
}

export function IconUsers(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20" />
      <circle cx="10" cy="8" r="3.5" />
      <path d="M20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4" />
      <path d="M15.5 4.8a3.5 3.5 0 0 1 0 6.4" />
    </svg>
  );
}

export function IconSettings(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.41 1.09H21a2 2 0 1 1 0 4h-.09c-.66.06-1.22.49-1.51 1Z" />
    </svg>
  );
}

export function IconRacket(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <ellipse cx="14.5" cy="9.5" rx="5.5" ry="6.8" transform="rotate(45 14.5 9.5)" />
      <path d="M10.4 13.6 4.5 19.5" />
      <path d="m3.5 18.5 2 2" />
      <path d="m11.5 6.5 6 6" />
      <path d="m11.5 12.5 6-6" />
    </svg>
  );
}

export function IconTrophy(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 6H4v1.5A3.5 3.5 0 0 0 7.5 11" />
      <path d="M17 6h3v1.5A3.5 3.5 0 0 1 16.5 11" />
      <path d="M12 14v4" />
      <path d="M8.5 20h7" />
      <path d="M9.5 18h5v2h-5z" />
    </svg>
  );
}

export function IconStore(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M4 9h16l-1.3-4.5H5.3L4 9Z" />
      <path d="M5.5 9v10h13V9" />
      <path d="M9.5 19v-5h5v5" />
    </svg>
  );
}

export function IconPlay(props: UiIconProps) {
  return (
    <svg {...baseProps(props)} fill="currentColor" stroke="none">
      <path d="M6.5 4.8a1 1 0 0 1 1.52-.85l11.2 7.2a1 1 0 0 1 0 1.7l-11.2 7.2A1 1 0 0 1 6.5 19.2V4.8Z" />
    </svg>
  );
}

export function IconFullscreen(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M4 9V4h5" />
      <path d="M20 9V4h-5" />
      <path d="M4 15v5h5" />
      <path d="M20 15v5h-5" />
    </svg>
  );
}

export function IconExitFullscreen(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M9 4v5H4" />
      <path d="M15 4v5h5" />
      <path d="M9 20v-5H4" />
      <path d="M15 20v-5h5" />
    </svg>
  );
}

export function IconPause(props: UiIconProps) {
  return (
    <svg {...baseProps(props)} fill="currentColor" stroke="none">
      <rect x="6" y="4.5" width="4.2" height="15" rx="1.2" />
      <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2" />
    </svg>
  );
}

export function IconCamera(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.7l1.4-2h4.8l1.4 2h1.7A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-8Z" />
      <circle cx="12" cy="12.5" r="3.2" />
    </svg>
  );
}

export function IconRotatePhone(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="7" y="4" width="10" height="16" rx="2" />
      <path d="M11 17h2" />
      <path d="M3 12a9 9 0 0 1 3-6.7" />
      <path d="M3 7v4h4" />
    </svg>
  );
}

export function IconClose(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m6 6 12 12" />
      <path d="m18 6-12 12" />
    </svg>
  );
}

export function IconSparkles(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M12 3l1.6 4.9L18.5 9.5l-4.9 1.6L12 16l-1.6-4.9L5.5 9.5l4.9-1.6L12 3Z" />
      <path d="M19 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
    </svg>
  );
}

export function IconShield(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M12 3.2 19 6v5.5c0 4.6-3 7.8-7 9.3-4-1.5-7-4.7-7-9.3V6l7-2.8Z" />
      <path d="m9.2 12 2 2 3.8-4" />
    </svg>
  );
}

export function IconMusicNote(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M9 18V6l10-2v12" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </svg>
  );
}

export function IconCheck(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="m5 12.5 4.2 4.2L19 7" />
    </svg>
  );
}

export function IconAlert(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M12 3.8 21 19H3L12 3.8Z" />
      <path d="M12 9.5v4" />
      <path d="M12 16.2h.01" />
    </svg>
  );
}

export function IconSliders(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M4 6h10" />
      <path d="M18 6h2" />
      <circle cx="16" cy="6" r="2" />
      <path d="M4 12h4" />
      <path d="M12 12h8" />
      <circle cx="10" cy="12" r="2" />
      <path d="M4 18h12" />
      <path d="M20 18h0" />
      <circle cx="18" cy="18" r="2" />
    </svg>
  );
}

export function IconEye(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </svg>
  );
}

export function IconVolume2(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M11 5.5 6.5 9H3.5v6h3L11 18.5v-13Z" />
      <path d="M15 8.8a4.5 4.5 0 0 1 0 6.4" />
      <path d="M17.8 6a8.2 8.2 0 0 1 0 12" />
    </svg>
  );
}

export function IconVolumeMute(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M11 5.5 6.5 9H3.5v6h3L11 18.5v-13Z" />
      <path d="m16 9.5 5 5" />
      <path d="m21 9.5-5 5" />
    </svg>
  );
}

export function IconKey(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="8" cy="12" r="4" />
      <path d="M12 12h9" />
      <path d="M17.5 12v3.2" />
      <path d="M20.5 12v2.4" />
    </svg>
  );
}

export function IconCpu(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="6" y="6" width="12" height="12" rx="1.8" />
      <rect x="9.5" y="9.5" width="5" height="5" />
      <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
    </svg>
  );
}

export function IconArrowRight(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

export function IconRefresh(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M20 11a8 8 0 1 0-2.1 5.4" />
      <path d="M20 5v6h-6" />
    </svg>
  );
}

export function IconExit(props: UiIconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M9.5 4.5h-4a1.5 1.5 0 0 0-1.5 1.5v12a1.5 1.5 0 0 0 1.5 1.5h4" />
      <path d="M15.5 8 19.5 12l-4 4" />
      <path d="M9 12h10.5" />
    </svg>
  );
}
