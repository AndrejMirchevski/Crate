import { timeAgo } from './time-ago';

describe('timeAgo', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const before = (ms: number) => new Date(now.getTime() - ms);
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  it('under a minute is "just now"', () => {
    expect(timeAgo(before(0), now)).toBe('just now');
    expect(timeAgo(before(59_000), now)).toBe('just now');
  });

  it('a date in the future (device clock behind the server) is "just now", not "in 2 minutes"', () => {
    expect(timeAgo(new Date(now.getTime() + 2 * MIN), now)).toBe('just now');
  });

  it('minutes, hours and days, with the right plural', () => {
    expect(timeAgo(before(MIN), now)).toBe('1 minute ago');
    expect(timeAgo(before(5 * MIN), now)).toBe('5 minutes ago');
    expect(timeAgo(before(HOUR), now)).toBe('1 hour ago');
    expect(timeAgo(before(3 * HOUR), now)).toBe('3 hours ago');
    expect(timeAgo(before(4 * DAY), now)).toBe('4 days ago');
  });

  it('one day is "yesterday"', () => {
    expect(timeAgo(before(DAY), now)).toBe('yesterday');
  });

  it('rounds down: 23 hours 59 minutes is still hours', () => {
    expect(timeAgo(before(DAY - MIN), now)).toBe('23 hours ago');
    expect(timeAgo(before(7 * DAY - MIN), now)).toBe('6 days ago');
  });

  it('weeks, months and years', () => {
    expect(timeAgo(before(7 * DAY), now)).toBe('last week');
    expect(timeAgo(before(13 * DAY), now)).toBe('last week');
    expect(timeAgo(before(14 * DAY), now)).toBe('2 weeks ago');
    expect(timeAgo(before(90 * DAY), now)).toBe('3 months ago');
    expect(timeAgo(before(800 * DAY), now)).toBe('2 years ago');
  });

  it('accepts the ISO strings Supabase sends', () => {
    expect(timeAgo('2026-12-08T09:00:00+00:00', now)).toBe('3 hours ago');
  });
});
