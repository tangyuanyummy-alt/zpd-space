// Shared lab shell + controls. Every lab — generic primitive or custom
// creative component — renders inside this visual language: a card-free
// full-bleed sticky display zone (badge + single-line data strip +
// visual + core actions, budgeted to ≤45% of the phone viewport so the
// picture and its core controls are tappable on the first screen with
// no scrolling), secondary detail below the sticky zone, 2-column
// preset grid, ≥44px touch targets, axis captions outside the chart.
// All colors come from theme.css variables so light/dark stay consistent.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LabParams } from "./types";

export function fmt(n: number): string {
  if (!Number.isFinite(n)) return "∞";
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
  if (abs >= 10) return n.toFixed(1);
  if (abs >= 1) return n.toFixed(2);
  return n.toFixed(3).replace(/0+$/, "").replace(/\.$/, ".0");
}

/** Debounced persistence: saves 700ms after params stop changing. */
export function useDebouncedSave(params: LabParams, onSave: (p: LabParams) => void) {
  const first = useRef(true);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const key = JSON.stringify(params);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => saveRef.current(JSON.parse(key) as LabParams), 700);
    return () => clearTimeout(timer);
  }, [key]);
}

/**
 * Parameter state for custom labs: starts from initial_params merged with
 * whatever the reader persisted last time, and auto-saves every change.
 * Returns [params, update] where update merges a partial patch.
 */
export function usePersistedParams(
  initialParams: LabParams,
  savedParams: LabParams | undefined,
  onSave: (p: LabParams) => void,
): [LabParams, (patch: LabParams) => void] {
  const [params, setParams] = useState<LabParams>(() => ({
    ...initialParams,
    ...(savedParams ?? {}),
  }));
  useDebouncedSave(params, onSave);
  const update = (patch: LabParams) =>
    setParams((prev) => ({ ...prev, ...patch }));
  return [params, update];
}

export type VerdictTone = "green" | "amber" | "red" | "accent";

const TONE_STYLES: Record<VerdictTone, string> = {
  green: "bg-[var(--green-bg)] text-[var(--green)]",
  amber: "bg-[var(--amber-bg)] text-[var(--amber)]",
  red: "bg-[var(--red-bg)] text-[var(--red)]",
  accent: "bg-[var(--surface-2)] text-[var(--accent)]",
};

export interface LabMetric {
  label: string;
  value: string;
}

/**
 * Card-free sticky display zone: no white rounded wrapper, no shadow,
 * no nested metric cards — just the page background, a 1px divider at
 * the bottom edge, and tight rows. Layout budget (phone): badge row +
 * single-line data strip + visual + optional core `actions` row must
 * stay within 38–45% of viewport height, so the picture and its core
 * controls are visible and tappable on the first screen. Secondary
 * explanation (`detail`) renders below the sticky zone, never inside
 * it. Metrics are one compact strip (`大方池 81.9% | 已抽 50 | …`);
 * callers pass short labels, and the strip wraps gracefully instead of
 * squeezing if a value runs long.
 */
export function LabShell(props: {
  badge?: { label: string; tone: VerdictTone };
  metrics?: LabMetric[];
  detail?: { text: ReactNode; tone: VerdictTone };
  /** Core controls pinned directly under the visual, inside the sticky zone. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <div
        data-lab-sticky=""
        className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)] pb-2.5 pt-2"
      >
        {props.badge ? (
          <span
            className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold leading-5 ${TONE_STYLES[props.badge.tone]}`}
            role="status"
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            <span className="break-words">{props.badge.label}</span>
          </span>
        ) : null}
        {props.metrics && props.metrics.length > 0 ? (
          <dl className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px] leading-5">
            {props.metrics.map((metric, i) => (
              <div key={metric.label} className="flex items-baseline gap-1">
                {i > 0 ? (
                  <span className="mr-1 text-[var(--border)]" aria-hidden="true">
                    |
                  </span>
                ) : null}
                <dt className="text-[var(--dim)]">{metric.label}</dt>
                <dd className="tnum font-bold text-[var(--text)]">{metric.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <div className="mt-1.5 min-w-0">{props.children}</div>
        {props.actions ? <div className="mt-2">{props.actions}</div> : null}
      </div>
      {props.detail ? (
        <p
          className={`mt-2 rounded-xl px-3 py-2 text-[13px] leading-5 ${TONE_STYLES[props.detail.tone]}`}
          role="status"
        >
          {props.detail.text}
        </p>
      ) : null}
    </>
  );
}

/** Axis title rendered below the chart, so it can never overlap tick labels. */
export function AxisCaption({ children }: { children: ReactNode }) {
  return (
    <p className="mt-1 break-words px-1 text-center text-[11px] leading-4 text-[var(--dim)]">
      {children}
    </p>
  );
}

export function SliderRow(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string | null;
  hint?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label
          className="min-w-0 break-words text-[13px] font-medium leading-5 text-[var(--text)]"
          htmlFor={props.label}
        >
          {props.label}
        </label>
        <span className="tnum shrink-0 text-sm font-semibold text-[var(--accent)]">
          {fmt(props.value)}
          {props.unit ? (
            <span className="ml-1 text-xs font-normal text-[var(--dim)]">{props.unit}</span>
          ) : null}
        </span>
      </div>
      <input
        id={props.label}
        aria-label={props.label}
        className="zpd-range -my-1"
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      {props.hint ? (
        <p className="-mt-1.5 text-[11px] leading-4 text-[var(--dim)]">{props.hint}</p>
      ) : null}
    </div>
  );
}

/**
 * Preset scenarios in a 2-column grid — never 3–4 squeezed into one row.
 * Labels wrap inside their own button (px-3 py-2.5, ≥44px tall) and can
 * never spill over a neighbour.
 */
export function PresetButtons(props: {
  presets: { label: string; note: string }[];
  activeIndex: number;
  onPick: (index: number) => void;
}) {
  const active = props.presets[props.activeIndex];
  return (
    <div>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="实验室预设场景">
        {props.presets.map((preset, i) => (
          <button
            key={preset.label}
            type="button"
            aria-pressed={i === props.activeIndex}
            onClick={() => props.onPick(i)}
            className={
              i === props.activeIndex
                ? "min-h-11 min-w-0 break-words rounded-xl bg-[var(--accent)] px-3 py-2.5 text-[13px] font-semibold leading-5 text-[var(--on-accent)]"
                : "min-h-11 min-w-0 break-words rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-[13px] font-medium leading-5 text-[var(--text)]"
            }
          >
            {preset.label}
          </button>
        ))}
      </div>
      {active ? (
        <p className="mt-2 text-xs leading-5 text-[var(--dim)]">{active.note}</p>
      ) : null}
    </div>
  );
}

/**
 * Segmented control with short labels (e.g. 100 / 1K / 10K) so nothing
 * breaks mid-word on narrow screens; full wording lives in aria-label.
 */
export function SegmentedControl(props: {
  label: string;
  options: { value: number; short: string; aria: string }[];
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div
      className="grid gap-1 rounded-2xl bg-[var(--surface-2)] p-1"
      style={{
        gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))`,
      }}
      role="group"
      aria-label={props.label}
    >
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-label={option.aria}
          aria-pressed={props.value === option.value}
          onClick={() => props.onChange(option.value)}
          className={
            props.value === option.value
              ? "tnum min-h-11 min-w-0 rounded-xl bg-[var(--surface)] px-2 py-2.5 text-sm font-semibold text-[var(--accent)] shadow-sm"
              : "tnum min-h-11 min-w-0 rounded-xl px-2 py-2.5 text-sm font-medium text-[var(--dim)]"
          }
        >
          {option.short}
        </button>
      ))}
    </div>
  );
}
