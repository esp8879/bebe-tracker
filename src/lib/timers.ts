import type { Entry, FeedSchedule, Med } from '../types';
import { isActive } from './summary';
import { ceilTo5Min, clockOnDay, dayOf, isNightAt, roundTo5Min } from './time';
import { DEFAULT_NIGHT_SLEEP, morningWakeInfo, openSleep } from './sleep';

export { isNightAt };

export interface NightFeeds { enabled: boolean; interval_min?: number; start: string; end: string }

export type FeedStatus = 'ok' | 'due' | 'late' | 'done' | 'overnight';

export interface FeedScheduleInfo {
  done: number;
  total: number;
  nextNum: number;
  phase: 'first' | 'pacing' | 'done' | 'overnight';
  /** True when the optional minimum gap pushed the next feed past the paced clock target. */
  clamped: boolean;
  wakeAt: number | null;
}

export interface FeedTimer {
  lastAt: number;
  dueAt: number;
  remainingMs: number;
  status: FeedStatus;
  intervalMin: number;
  night: boolean;
  /** Set in interval modes when the last feed predates a completed morning wake (suppresses red overdue). */
  morningWakeAt?: number | null;
  schedule?: FeedScheduleInfo;
}

export interface FeedTimerOptions {
  schedule?: FeedSchedule;
  nightSleep?: { start: string; end: string };
  sleepEnabled?: boolean;
}

export function lastFeedAt(entries: Entry[]): number | null {
  let last: number | null = null;
  for (const e of entries) if (e.type === 'feed' && isActive(e) && !e.top_up && (last === null || e.at > last)) last = e.at;
  return last;
}

const WAKE_FEED_GRACE_MS = 15 * 60_000;

/**
 * Amber at 0, red at +30 min.
 * - Interval modes: with a night schedule, the interval is picked by when the LAST feed started.
 *   After a completed morning wake (at or after `night_sleep.end - 2h`), an overdue pre-wake feed
 *   shows calm amber "due" instead of red overdue.
 * - Day schedule mode: resets at morning wake and paces `feeds_per_day` feeds toward `last_feed_at`,
 *   respecting optional `min_gap_min` and going calm once all daytime feeds are logged.
 */
export function nextFeedDue(
  entries: Entry[],
  dayIntervalMin: number,
  now: number,
  night?: NightFeeds,
  opts?: FeedTimerOptions,
): FeedTimer | null {
  const lastAt = lastFeedAt(entries);
  if (lastAt === null) return null;
  const nightSleep = opts?.nightSleep ?? DEFAULT_NIGHT_SLEEP;
  const sleepEnabled = opts?.sleepEnabled !== false;
  const sched = opts?.schedule;

  if (sched?.enabled && sched.feeds_per_day >= 1 && sched.last_feed_at) {
    const today = dayOf(now);
    const mw = morningWakeInfo(entries, today, now, nightSleep);
    const wakeAt = sleepEnabled ? mw.wakeAt : null;
    const firstWakeAt = sleepEnabled ? mw.firstWakeAt : null;
    const total = Math.round(sched.feeds_per_day);

    // Determine whether today's daytime feeding window has started.
    let feedCountStart: number | null = null;
    if (wakeAt !== null && firstWakeAt !== null) {
      feedCountStart = Math.max(mw.floorMs, firstWakeAt - WAKE_FEED_GRACE_MS);
    } else if (now >= mw.floorMs) {
      const hasMorningFeed = entries.some((e) => e.type === 'feed' && isActive(e) && !e.top_up && e.at >= mw.floorMs && e.at <= now + 60_000);
      if (now >= mw.fallbackMs || hasMorningFeed) {
        feedCountStart = mw.floorMs;
      }
    }

    if (feedCountStart === null) {
      return {
        lastAt,
        dueAt: mw.fallbackMs,
        remainingMs: mw.fallbackMs - now,
        status: 'overnight',
        intervalMin: 0,
        night: false,
        schedule: { done: 0, total, nextNum: 1, phase: 'overnight', clamped: false, wakeAt: null },
      };
    }

    const dayFeeds = entries
      .filter((e) => e.type === 'feed' && isActive(e) && !e.top_up && e.at >= feedCountStart && e.at <= now + 60_000)
      .sort((a, b) => a.at - b.at);
    const done = dayFeeds.length;

    if (done === 0) {
      const anchor = wakeAt ?? mw.fallbackMs;
      return {
        lastAt,
        dueAt: anchor,
        remainingMs: 0,
        status: 'due',
        intervalMin: 0,
        night: false,
        schedule: { done: 0, total, nextNum: 1, phase: 'first', clamped: false, wakeAt },
      };
    }

    const lastDayAt = dayFeeds[done - 1].at;
    if (done >= total) {
      return {
        lastAt: lastDayAt,
        dueAt: lastDayAt,
        remainingMs: 0,
        status: 'done',
        intervalMin: 0,
        night: false,
        schedule: { done, total, nextNum: total, phase: 'done', clamped: false, wakeAt },
      };
    }

    const remaining = total - done;
    const targetLastAt = clockOnDay(today, sched.last_feed_at);
    const rawPacedDueAt = lastDayAt + (targetLastAt - lastDayAt) / remaining;
    const minGap = sched.min_gap_min && sched.min_gap_min > 0 ? sched.min_gap_min : 0;
    const minDueAt = minGap > 0 ? lastDayAt + minGap * 60_000 : -Infinity;
    const clamped = minGap > 0 && minDueAt > rawPacedDueAt;
    const dueAt = clamped
      ? ceilTo5Min(minDueAt)
      : rawPacedDueAt <= lastDayAt
        ? lastDayAt
        : Math.max(lastDayAt, roundTo5Min(rawPacedDueAt));
    const intervalMin = Math.max(0, Math.round((dueAt - lastDayAt) / 60_000));
    const remainingMs = dueAt - now;
    const status: FeedStatus = remainingMs > 0 ? 'ok' : remainingMs > -30 * 60_000 ? 'due' : 'late';

    return {
      lastAt: lastDayAt,
      dueAt,
      remainingMs,
      status,
      intervalMin,
      night: false,
      schedule: { done, total, nextNum: done + 1, phase: 'pacing', clamped, wakeAt },
    };
  }

  const isNight = !!(night?.enabled && night.interval_min && night.interval_min > 0 && isNightAt(lastAt, night));
  const intervalMin = isNight ? night!.interval_min! : dayIntervalMin;
  const dueAt = lastAt + intervalMin * 60_000;
  const remainingMs = dueAt - now;
  let status: FeedStatus = remainingMs > 0 ? 'ok' : remainingMs > -30 * 60_000 ? 'due' : 'late';
  let morningWakeAt: number | null = null;
  if (sleepEnabled && status !== 'ok' && !openSleep(entries)?.night) {
    const mw = morningWakeInfo(entries, dayOf(now), now, nightSleep);
    if (mw.wakeAt !== null && lastAt < mw.wakeAt) {
      status = 'due';
      morningWakeAt = mw.wakeAt;
    }
  }
  return { lastAt, dueAt, remainingMs, status, intervalMin, night: isNight, ...(morningWakeAt !== null ? { morningWakeAt } : {}) };
}

export interface MedTimer { med: Med; lastAt: number | null; okAt: number | null; remainingMs: number; ok: boolean }

/** Only meaningful when an interval is configured. Returns ok=true immediately if never dosed. */
export function medTimer(entries: Entry[], med: Med, intervalMin: number, now: number): MedTimer {
  let lastAt: number | null = null;
  for (const e of entries) if (e.type === 'mom_med' && e.med === med && isActive(e) && (lastAt === null || e.at > lastAt)) lastAt = e.at;
  if (lastAt === null) return { med, lastAt: null, okAt: null, remainingMs: 0, ok: true };
  const okAt = lastAt + intervalMin * 60_000;
  const remainingMs = okAt - now;
  return { med, lastAt, okAt, remainingMs, ok: remainingMs <= 0 };
}

export const ROTATION_MEDS: [Med, Med] = ['tylenol', 'motrin'];

export interface RotationNext { med: Med; okAt: number | null; remainingMs: number; ok: boolean; last: Partial<Record<Med, number>> }

/**
 * Staggered Tylenol/Motrin: whichever of the pair can be taken soonest, respecting each
 * med's own interval and the stagger gap since the last dose of either. Ties go to the
 * one not taken most recently, so the pair alternates.
 */
export function rotationNext(entries: Entry[], intervals: Partial<Record<Med, number>>, staggerMin: number, now: number): RotationNext {
  const last: Partial<Record<Med, number>> = {};
  let lastAny: { med: Med; at: number } | null = null;
  for (const e of entries) {
    if (e.type !== 'mom_med' || !isActive(e) || !ROTATION_MEDS.includes(e.med)) continue;
    if ((last[e.med] ?? -Infinity) < e.at) last[e.med] = e.at;
    if (!lastAny || e.at > lastAny.at) lastAny = { med: e.med, at: e.at };
  }
  let best: { med: Med; okAt: number } | null = null;
  for (const med of ROTATION_MEDS) {
    const own = last[med] != null && intervals[med] ? last[med]! + intervals[med]! * 60_000 : -Infinity;
    const gap = lastAny ? lastAny.at + staggerMin * 60_000 : -Infinity;
    const okAt = Math.max(own, gap);
    const alternate = lastAny ? med !== lastAny.med : med === ROTATION_MEDS[0];
    if (!best || okAt < best.okAt || (okAt === best.okAt && alternate)) best = { med, okAt };
  }
  const okAt = best!.okAt === -Infinity ? null : best!.okAt;
  const remainingMs = okAt === null ? 0 : okAt - now;
  return { med: best!.med, okAt, remainingMs, ok: remainingMs <= 0, last };
}

export interface PumpTimer { lastAt: number; okAt: number | null; remainingMs: number; ok: boolean }

/** Last pump plus, when an interval is set, when the next one lands. Null if never pumped. */
export function pumpTimer(entries: Entry[], intervalMin: number | undefined, now: number): PumpTimer | null {
  let lastAt: number | null = null;
  for (const e of entries) if (e.type === 'pump' && isActive(e) && (lastAt === null || e.at > lastAt)) lastAt = e.at;
  if (lastAt === null) return null;
  if (!intervalMin || intervalMin <= 0) return { lastAt, okAt: null, remainingMs: 0, ok: false };
  const okAt = lastAt + intervalMin * 60_000;
  const remainingMs = okAt - now;
  return { lastAt, okAt, remainingMs, ok: remainingMs <= 0 };
}

export interface LastDose { med: Med; lastAt: number; dose?: string }

/** Most recent dose of every med taken in the last `days` days, in `order` (unknown meds last, then by recency). */
export function recentDoses(entries: Entry[], now: number, days = 7, order: Med[] = []): LastDose[] {
  const since = now - days * 86_400_000;
  const last = new Map<Med, LastDose>();
  for (const e of entries) {
    if (e.type !== 'mom_med' || !isActive(e) || e.at < since || e.at > now + 60_000) continue;
    if ((last.get(e.med)?.lastAt ?? -Infinity) < e.at) last.set(e.med, { med: e.med, lastAt: e.at, ...(e.dose_text ? { dose: e.dose_text } : {}) });
  }
  const rank = (m: Med) => { const i = order.indexOf(m); return i === -1 ? order.length : i; };
  return [...last.values()].sort((a, b) => rank(a.med) - rank(b.med) || b.lastAt - a.lastAt);
}
