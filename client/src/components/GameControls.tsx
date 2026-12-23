import { useRef, useState } from 'react';

export interface GameSliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  ticks?: number;
  ariaLabel: string;
  valueLabel?: string;
  testId?: string;
  disabled?: boolean;
  onChange: (next: number) => void;
}

/**
 * Commercial esports recessed metallic slider with glowing tick track
 * and 45° chamfered drag thumb. Zero native <input type="range">.
 */
export function GameSlider({
  value,
  min = 0,
  max = 1,
  step = 0.05,
  ticks = 10,
  ariaLabel,
  valueLabel,
  testId,
  disabled = false,
  onChange,
}: GameSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const clamped = Math.max(min, Math.min(max, value));
  const ratio = max > min ? (clamped - min) / (max - min) : 0;
  const pct = Math.max(0, Math.min(100, ratio * 100));

  const quantize = (raw: number): number => {
    const snapped = Math.round((raw - min) / step) * step + min;
    const bounded = Math.max(min, Math.min(max, snapped));
    return Number(bounded.toFixed(4));
  };

  const applyFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const nextRatio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const nextVal = quantize(min + nextRatio * (max - min));
    if (nextVal !== value) onChange(nextVal);
  };

  return (
    <div className={`gc-slider-wrap ${dragging ? 'is-dragging' : ''} ${disabled ? 'is-disabled' : ''}`}>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(clamped.toFixed(3))}
        aria-valuetext={valueLabel ?? `${Math.round(pct)}%`}
        aria-disabled={disabled || undefined}
        data-testid={testId}
        className="gc-slider-track"
        onPointerDown={(e) => {
          if (disabled) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setDragging(true);
          applyFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!dragging || disabled) return;
          applyFromClientX(e.clientX);
        }}
        onPointerUp={(e) => {
          if (dragging) {
            e.currentTarget.releasePointerCapture?.(e.pointerId);
            setDragging(false);
          }
        }}
        onPointerCancel={() => setDragging(false)}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            onChange(quantize(clamped + step));
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            onChange(quantize(clamped - step));
          } else if (e.key === 'Home') {
            e.preventDefault();
            onChange(min);
          } else if (e.key === 'End') {
            e.preventDefault();
            onChange(max);
          }
        }}
      >
        <div className="gc-slider-fill" style={{ width: `${pct}%` }} />
        <div className="gc-slider-ticks" aria-hidden="true">
          {Array.from({ length: Math.max(2, ticks + 1) }).map((_, idx) => (
            <span
              key={idx}
              className={`gc-slider-tick ${(idx / Math.max(1, ticks)) * 100 <= pct + 0.5 ? 'is-lit' : ''}`}
            />
          ))}
        </div>
        <div className="gc-slider-thumb" style={{ left: `${pct}%` }} aria-hidden="true">
          <span className="gc-slider-thumb-core" />
        </div>
      </div>
      {valueLabel !== undefined && <span className="gc-slider-value">{valueLabel}</span>}
    </div>
  );
}

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  sublabel?: string;
}

export interface GameSegmentedControlProps<T extends string | number> {
  options: readonly SegmentedOption<T>[];
  value: T;
  ariaLabel: string;
  compact?: boolean;
  onChange: (next: T) => void;
}

/**
 * Recessed metallic groove segmented selector with glowing cyan active state.
 */
export function GameSegmentedControl<T extends string | number>({
  options,
  value,
  ariaLabel,
  compact = false,
  onChange,
}: GameSegmentedControlProps<T>) {
  return (
    <div
      className={`gc-seg-groove ${compact ? 'is-compact' : ''}`}
      role="radiogroup"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`gc-seg-btn ${selected ? 'is-active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            <span>{opt.label}</span>
            {opt.sublabel && <small>{opt.sublabel}</small>}
          </button>
        );
      })}
    </div>
  );
}

export interface GameToggleSwitchProps {
  checked: boolean;
  ariaLabel: string;
  onLabel?: string;
  offLabel?: string;
  onChange: (next: boolean) => void;
}

/**
 * Sports-style chamfered ON / OFF toggle switch with glowing LED dot.
 */
export function GameToggleSwitch({
  checked,
  ariaLabel,
  onLabel = 'ON',
  offLabel = 'OFF',
  onChange,
}: GameToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      className={`gc-toggle-switch ${checked ? 'is-on' : 'is-off'}`}
      onClick={() => onChange(!checked)}
    >
      <span className="gc-toggle-led" aria-hidden="true" />
      <span className="gc-toggle-text">{checked ? onLabel : offLabel}</span>
    </button>
  );
}
