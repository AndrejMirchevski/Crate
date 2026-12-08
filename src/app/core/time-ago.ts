/** Plural rules and words ("yesterday", "3 days ago") come from the browser's Intl, in English. */
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * "just now", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago", "last week", "2 weeks ago",
 * "3 months ago". Each step rounds DOWN, so "23 hours" never shows as "1 day" too early.
 * A date in the future (the device clock is behind the server's) counts as "just now".
 * `now` is a parameter so tests (and the caller) decide what "now" is.
 */
export function timeAgo(date: string | Date, now: Date = new Date()): string {
  const elapsed = now.getTime() - new Date(date).getTime();
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), 'minute');
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), 'hour');
  if (elapsed < WEEK) return relative.format(-Math.floor(elapsed / DAY), 'day');
  if (elapsed < 30 * DAY) return relative.format(-Math.floor(elapsed / WEEK), 'week');
  if (elapsed < 365 * DAY) return relative.format(-Math.floor(elapsed / (30 * DAY)), 'month');
  return relative.format(-Math.floor(elapsed / (365 * DAY)), 'year');
}
