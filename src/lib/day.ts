// Every date on the site reads the same way, in the reader's language: “Dec 12, 2026”.
// The time is ignored, because a day recorded in UTC must not move with the reader's clock.
export function formatDay(iso: string) {
  const day = new Date(iso.slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) ? day.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' }) : iso;
}
