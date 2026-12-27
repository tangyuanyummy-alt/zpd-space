// Single source of truth for cadence / timezone / publish time.
// Values live in ../../space.config.json at the repo root; the client
// imports the same file (client/src/space-config.ts), so the countdown
// and the server scheduler can never disagree.

import rawConfig from "../../space.config.json";

export interface SpaceConfig {
  space_id: string;
  cadence_days: number;
  timezone: string;
  publish_time: string; // "HH:MM" in `timezone`
  max_retained_issues: number;
}

export const SPACE_CONFIG: SpaceConfig = {
  space_id: rawConfig.space_id,
  cadence_days: rawConfig.cadence_days,
  timezone: rawConfig.timezone,
  publish_time: rawConfig.publish_time,
  max_retained_issues: rawConfig.max_retained_issues,
};

// ---------- calendar helpers in the configured timezone ----------

export function todayInTimezone(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SPACE_CONFIG.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function diffDays(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00Z`).getTime();
  const b = new Date(`${to}T12:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** UTC instant of `publish_time` on `dateStr` in the configured timezone. */
export function publishInstant(dateStr: string): Date {
  const [y = 1970, m = 1, d = 1] = dateStr.split("-").map(Number);
  const [hh = 17, mm = 30] = SPACE_CONFIG.publish_time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  // Offset of the configured timezone at the guessed instant.
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SPACE_CONFIG.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(guess));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  const offset = asUtc - guess;
  return new Date(guess - offset);
}
