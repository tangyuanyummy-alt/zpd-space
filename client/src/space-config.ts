// Client view of the shared space configuration. The values come from
// ../../space.config.json — the same file the server imports — so the
// countdown, publish time and cadence copy always match the scheduler.

import rawConfig from "../../space.config.json";

export const SPACE_CONFIG = {
  space_id: rawConfig.space_id,
  cadence_days: rawConfig.cadence_days,
  timezone: rawConfig.timezone,
  publish_time: rawConfig.publish_time,
  max_retained_issues: rawConfig.max_retained_issues,
};

/** Epoch ms of `publish_time` on `dateStr` in the configured timezone. */
export function publishInstantMs(dateStr: string): number {
  const [y = 1970, m = 1, d = 1] = dateStr.split("-").map(Number);
  const [hh = 17, mm = 30] = SPACE_CONFIG.publish_time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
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
  return guess - (asUtc - guess);
}
