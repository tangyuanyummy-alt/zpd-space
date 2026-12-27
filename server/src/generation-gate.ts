// Pure decision helpers for generation gating and candidate slugs.
// Kept side-effect free so they can be unit-tested without touching the
// database or spawning a real generation task.

/**
 * Cadence gate for saveIssue. A new issue may publish when at least
 * `cadenceDays` have passed since the previous publish date, OR when the
 * latest generation run for this issue number was started manually with
 * force: true (the reader explicitly asked for an early issue). Scheduled
 * runs (force: false) and manual saveIssue calls with no run record stay
 * strictly throttled.
 */
export function cadenceGateAllows(args: {
  daysSinceLastPublish: number;
  cadenceDays: number;
  latestRunForce: boolean | null;
}): boolean {
  if (args.daysSinceLastPublish >= args.cadenceDays) return true;
  return args.latestRunForce === true;
}

/**
 * Deterministic kebab-case slug from a candidate title. ASCII titles slugify
 * naturally; titles with no ASCII letters/digits (e.g. pure Chinese) fall
 * back to a stable hash suffix so the same title always dedupes to itself.
 */
export function slugifyTitle(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  if (ascii.length >= 3) return ascii;
  let hash = 5381;
  for (let i = 0; i < title.length; i++) {
    hash = ((hash << 5) + hash + title.charCodeAt(i)) >>> 0;
  }
  const suffix = hash.toString(36);
  return ascii ? `${ascii}-${suffix}` : `topic-${suffix}`;
}
