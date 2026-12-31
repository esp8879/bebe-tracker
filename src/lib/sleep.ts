import type { Entry, Sleep, SleepPlace, SleepStop, WakeWindows } from '../types';
import { isActive } from './summary';
import { addDays, clockOnDay, dayOf, fromLocal, isNightAt, localParts, roundTo5Min } from './time';

const H = 3_600_000;
const M = 60_000;
const MIN_NAP_MS = 5 * M;
const COALESCE_GAP_MS = 20 * M;
/** Flip the Sleep card's right-side pill to "+ Sleep" this long before a wake window ends. */
export const WIND_DOWN_MS = 15 * M;
export const DEFAULT_NIGHT_SLEEP = { start: '19:00', end: '07:00' };

/** Active sleeps, oldest first. */
export const sleepsOf = (entries: Entry[]): Sleep[] =>
  (entries.filter((e) => e.type === 'sleep' && isActive(e)) as Sleep[]).sort((a, b) => a.at - b.at);

/** The sleep still running (no end time), if any. */
export function openSleep(entries: Entry[]): Sleep | null {
  const open = sleepsOf(entries).filter((s) => s.end_at == null);
  return open.length ? open[open.length - 1] : null;
}

/** When she last woke up, or null. */
export function lastWake(entries: Entry[]): number | null {
  let t: number | null = null;
  for (const s of sleepsOf(entries)) if (s.end_at != null && (t === null || s.end_at > t)) t = s.end_at;
  return t;
}

/** Whether a sleep starting at `ms` counts as night sleep under the household's window. */
export const isNightSleepAt = (ms: number, window = DEFAULT_NIGHT_SLEEP) => isNightAt(ms, window);

/** The night a sleep belongs to, named by the day of its evening: 2 AM on the 27th belongs to the night of the 26th. */
export function nightKey(ms: number): string {
  return localParts(ms).hh < 12 ? dayOf(ms - 12 * H) : dayOf(ms);
}

function dayBounds(day: string): [number, number] {
  const [y, m, d] = day.split('-').map(Number);
  return [fromLocal(y, m, d, 0, 0), fromLocal(y, m, d + 1, 0, 0)];
}

export const sleepMs = (s: Sleep, now: number) => Math.max(0, (s.end_at ?? now) - s.at);

/** True when a running sleep looks forgotten: >6h for a nap, >16h for overnight sleep. */
export const isSleepStale = (s: Sleep, now: number) => sleepMs(s, now) > (s.night ? 16 : 6) * H;

/** Total sleep that fell within a calendar day, splitting sleeps that cross midnight. A running sleep counts up to now. */
export function sleepMsOnDay(entries: Entry[], day: string, now: number): number {
  const [d0, d1] = dayBounds(day);
  let total = 0;
  for (const s of sleepsOf(entries)) {
    const a = Math.max(s.at, d0), b = Math.min(s.end_at ?? now, d1);
    if (b > a) total += b - a;
  }
  return total;
}

/** Total nap sleep that fell within a calendar day (splitting across midnight). A running nap counts up to now. */
export function napMsOnDay(entries: Entry[], day: string, now: number): number {
  const [d0, d1] = dayBounds(day);
  let total = 0;
  for (const s of sleepsOf(entries)) {
    if (s.night) continue;
    const a = Math.max(s.at, d0), b = Math.min(s.end_at ?? now, d1);
    if (b > a) total += b - a;
  }
  return total;
}

/**
 * Contextual sleep tile for Today so far:
 * - While in bed for the night (or once tonight's bedtime has started), shows tonight's sleep total ("night sleep")
 * - Once daytime naps have started, shows today's nap total ("naps today")
 * - After waking from night sleep and before the first nap, shows last night's sleep ("sleep last night")
 */
export function todaySleepTile(entries: Entry[], today: string, now: number, window = DEFAULT_NIGHT_SLEEP): { ms: number; label: 'night sleep' | 'sleep last night' | 'naps today' } {
  const asleep = openSleep(entries);
  if (asleep?.night) return { ms: nightStats(entries, nightKey(asleep.at), now).totalMs, label: 'night sleep' };
  if (localParts(now).hh >= 12) {
    const tonight = nightStats(entries, today, now);
    if (tonight.totalMs > 0) return { ms: tonight.totalMs, label: 'night sleep' };
  }
  const napMs = napMsOnDay(entries, today, now);
  if (napsOnDay(entries, today) > 0 || napMs > 0) return { ms: napMs, label: 'naps today' };
  const pick = nightForToday(entries, now, window);
  const lastMs = nightStats(entries, pick.key, now).totalMs;
  return lastMs > 0 ? { ms: lastMs, label: 'sleep last night' } : { ms: 0, label: 'naps today' };
}

/** Naps that started on this calendar day. */
export const napsOnDay = (entries: Entry[], day: string) => sleepsOf(entries).filter((s) => !s.night && dayOf(s.at) === day).length;

export interface NightStats {
  key: string;
  /** When the first night sleep started. */
  bedtime: number | null;
  /** Length of that first night sleep: the "first stretch". */
  firstStretchMs: number;
  longestMs: number;
  totalMs: number;
  count: number;
}

/** Stats for one night (see nightKey). Running sleeps count up to now. */
export function nightStats(entries: Entry[], key: string, now: number): NightStats {
  const list = sleepsOf(entries).filter((s) => s.night && nightKey(s.at) === key);
  const lens = list.map((s) => sleepMs(s, now));
  return {
    key,
    bedtime: list.length ? list[0].at : null,
    firstStretchMs: lens[0] ?? 0,
    longestMs: lens.length ? Math.max(...lens) : 0,
    totalMs: lens.reduce((a, b) => a + b, 0),
    count: list.length,
  };
}

/** The night of the most recent night sleep, or null. */
export function latestNightKey(entries: Entry[]): string | null {
  const nights = sleepsOf(entries).filter((s) => s.night);
  return nights.length ? nightKey(nights[nights.length - 1].at) : null;
}

/** True if a night sleep starting at `at` would be the first of its night (bedtime). */
export function isBedtime(entries: Entry[], at: number, ignoreId?: string): boolean {
  const key = nightKey(at);
  return !sleepsOf(entries).some((s) => s.id !== ignoreId && s.night && nightKey(s.at) === key && s.at < at);
}

/**
 * The night Today's "longest" tile should show: tonight while the night window is on and she has slept tonight,
 * otherwise the most recent night that has ended.
 */
export function nightForToday(entries: Entry[], now: number, window = DEFAULT_NIGHT_SLEEP): { key: string; tonight: boolean } {
  const key0 = nightKey(now);
  const has = (k: string) => sleepsOf(entries).some((s) => s.night && nightKey(s.at) === k);
  if (has(key0)) return { key: key0, tonight: isNightAt(now, window) };
  const [y, m, d] = key0.split('-').map(Number);
  return { key: dayOf(fromLocal(y, m, d - 1, 12, 0)), tonight: false };
}

const prevKey = (key: string, n = 1) => { const [y, m, d] = key.split('-').map(Number); return dayOf(fromLocal(y, m, d - n, 12, 0)); };

/** The most recent night that has finished: last night in the morning and afternoon, the night before once tonight's window opens. */
export function lastCompletedNight(now: number, window = DEFAULT_NIGHT_SLEEP): string {
  const k0 = nightKey(now);
  return isNightAt(now, window) || localParts(now).hh >= 12 ? prevKey(k0) : k0;
}

/** The night in progress (inside the night window), if any. */
export const currentNight = (now: number, window = DEFAULT_NIGHT_SLEEP): string | null => (isNightAt(now, window) ? nightKey(now) : null);

/** `n` night keys ending at `last`, newest first. */
export const nightsBack = (last: string, n: number): string[] => Array.from({ length: n }, (_, i) => prevKey(last, i));

/** Feeds after bedtime that started inside the night window: the night feeds. */
export function nightFeeds(entries: Entry[], key: string, now: number, window = DEFAULT_NIGHT_SLEEP): number[] {
  const bed = nightStats(entries, key, now).bedtime;
  if (bed === null) return [];
  return entries.filter((e) => e.type === 'feed' && isActive(e) && e.at > bed && nightKey(e.at) === key && isNightAt(e.at, window)).map((e) => e.at);
}

/** Average clock time of a set of instants, treating times after midnight as late evening (bedtimes wrap). Returns minutes after noon. */
export function avgEveningMinutes(times: number[]): number | null {
  if (!times.length) return null;
  const mins = times.map((t) => { const { hh, mm } = localParts(t); return ((hh * 60 + mm) - 720 + 1440) % 1440; });
  return mins.reduce((a, b) => a + b, 0) / mins.length;
}

/** "7:24 PM" from minutes after noon. */
export function fmtEveningMinutes(m: number): string {
  const t = (Math.round(m) + 720) % 1440;
  const hh = Math.floor(t / 60), mm = t % 60;
  return `${hh % 12 || 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
}

export interface WeekSummary {
  nights: number;
  firstStretchMs: number | null;
  longestMs: number | null;
  nightTotalMs: number | null;
  totalSleepMs: number | null;
  napTotalMs: number | null;
  bedtimeMin: number | null;
  wakeMin: number | null;
  nightFeeds: number | null;
}

/** Averages over the given nights, counting only nights that have a logged bedtime. */
export function weekSummary(entries: Entry[], keys: string[], now: number, window = DEFAULT_NIGHT_SLEEP): WeekSummary {
  const stats = keys.map((k) => nightStats(entries, k, now)).filter((s) => s.bedtime !== null);
  const dayTotals = keys.map((k) => ({ total: sleepMsOnDay(entries, k, now), nap: napMsOnDay(entries, k, now) })).filter((d) => d.total > 0);
  if (!stats.length) {
    return {
      nights: 0, firstStretchMs: null, longestMs: null, nightTotalMs: null,
      totalSleepMs: dayTotals.length ? dayTotals.reduce((a, b) => a + b.total, 0) / dayTotals.length : null,
      napTotalMs: dayTotals.length ? dayTotals.reduce((a, b) => a + b.nap, 0) / dayTotals.length : null,
      bedtimeMin: null, wakeMin: null, nightFeeds: null,
    };
  }
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const allSleeps = sleepsOf(entries);
  const wakes = stats.map((st) => {
    const finished = allSleeps.filter((s) => s.night && nightKey(s.at) === st.key && s.end_at != null);
    return finished.length ? Math.max(...finished.map((s) => s.end_at!)) : null;
  }).filter((t): t is number => t !== null);
  return {
    nights: stats.length,
    firstStretchMs: avg(stats.map((s) => s.firstStretchMs)),
    longestMs: avg(stats.map((s) => s.longestMs)),
    nightTotalMs: avg(stats.map((s) => s.totalMs)),
    totalSleepMs: dayTotals.length ? avg(dayTotals.map((d) => d.total)) : null,
    napTotalMs: dayTotals.length ? avg(dayTotals.map((d) => d.nap)) : null,
    bedtimeMin: avgEveningMinutes(stats.map((s) => s.bedtime!)),
    wakeMin: avgEveningMinutes(wakes),
    nightFeeds: avg(stats.map((s) => nightFeeds(entries, s.key, now, window).length)),
  };
}

/** Nights (within the last `days`) that have at least one night sleep logged. */
export function loggedNights(entries: Entry[], now: number, days = 14): number {
  const keys = new Set(sleepsOf(entries).filter((s) => s.night && s.at > now - days * 86_400_000).map((s) => nightKey(s.at)));
  return keys.size;
}

/** Where she is (or ended up). */
export const placeNow = (s: Sleep): SleepPlace | null => (s.places?.length ? s.places[s.places.length - 1].place : null);

/** "bassinet → contact", or "" when no place was logged. */
export const placeTrail = (s: Sleep): string => (s.places ?? []).map((p) => p.place).join(' → ');

/** Where the last nap (or night sleep) started, as the default for the next one. */
export function defaultPlace(entries: Entry[], night: boolean): SleepPlace | null {
  const list = sleepsOf(entries).filter((s) => s.night === night && s.places?.length);
  return list.length ? list[list.length - 1].places![0].place : null;
}

/** Split a sleep into place segments [from, to, place|null], clipped to [a, b]. */
export function placeSegments(s: Sleep, now: number): [number, number, SleepPlace | null][] {
  const end = s.end_at ?? now;
  const stops: SleepStop[] = s.places?.length ? s.places : [{ at: s.at, place: null as unknown as SleepPlace }];
  return stops.map((p, i) => [i === 0 ? s.at : Math.max(s.at, p.at), i + 1 < stops.length ? Math.min(end, stops[i + 1].at) : end, (p.place ?? null) as SleepPlace | null] as [number, number, SleepPlace | null])
    .filter(([a, b]) => b > a);
}

/** The longest single sleep (nap or night) that started on this calendar day. A running sleep counts up to now. */
export function longestOnDay(entries: Entry[], day: string, now: number): number {
  return sleepsOf(entries).filter((s) => dayOf(s.at) === day).reduce((m, s) => Math.max(m, sleepMs(s, now)), 0);
}

export interface MorningWakeInfo {
  /** Earliest-morning floor (`night_sleep.end - 2h` on `today`). Wakes before this count as overnight, not morning. */
  floorMs: number;
  /** Fallback start of morning (`night_sleep.end` on `today`) when no night sleep wake was logged. */
  fallbackMs: number;
  /** Latest completed sleep from last night that ended at or after `floorMs` (null if none). */
  wakeAt: number | null;
  /** Earliest completed sleep from last night that ended at or after `floorMs` (null if none). */
  firstWakeAt: number | null;
}

/**
 * Morning wake anchor for `today`. Only completed sleeps belonging to last night (`nightKey === yesterday`)
 * ending at or after `night_sleep.end - 2h` count — protecting against 4 AM night feeds and evening false starts.
 */
export function morningWakeInfo(entries: Entry[], today: string, now: number, window = DEFAULT_NIGHT_SLEEP): MorningWakeInfo {
  const fallbackMs = clockOnDay(today, window.end);
  const floorMs = fallbackMs - 2 * H;
  const lastNight = addDays(today, -1);
  let wakeAt: number | null = null;
  let firstWakeAt: number | null = null;
  for (const s of sleepsOf(entries)) {
    if (!s.night || s.end_at == null) continue;
    if (nightKey(s.at) !== lastNight) continue;
    if (s.end_at < floorMs || s.end_at > now) continue;
    if (firstWakeAt === null || s.end_at < firstWakeAt) firstWakeAt = s.end_at;
    if (wakeAt === null || s.end_at > wakeAt) wakeAt = s.end_at;
  }
  return { floorMs, fallbackMs, wakeAt, firstWakeAt };
}

interface NapCluster { end: number; sleptMs: number }

function napClustersOnDay(entries: Entry[], day: string): NapCluster[] {
  const naps = sleepsOf(entries).filter(
    (s) => !s.night && s.end_at != null && dayOf(s.at) === day && s.end_at - s.at >= MIN_NAP_MS,
  );
  const clusters: NapCluster[] = [];
  for (const s of naps) {
    const dur = s.end_at! - s.at;
    const prev = clusters[clusters.length - 1];
    if (!prev || s.at - prev.end > COALESCE_GAP_MS) {
      clusters.push({ end: s.end_at!, sleptMs: dur });
    } else {
      prev.end = Math.max(prev.end, s.end_at!);
      prev.sleptMs += dur;
    }
  }
  return clusters;
}

/**
 * Completed daytime naps on `day` for wake-window indexing:
 * ignores micro-entries under 5 min and merges consecutive naps separated by ≤ 20 min (rescued/split naps).
 */
export function coalescedNapCount(entries: Entry[], day: string): number {
  return napClustersOnDay(entries, day).length;
}

function resolveWakeWindowMin(ww: WakeWindows, napCount: number): number | null {
  const idx = Math.min(napCount, Math.max(0, ww.naps_per_day));
  for (let i = idx; i >= 0; i--) {
    const v = ww.minutes[i];
    if (typeof v === 'number' && v > 0) return v;
  }
  for (const v of ww.minutes) {
    if (typeof v === 'number' && v > 0) return v;
  }
  return null;
}

function resolveNapLengthMin(ww: WakeWindows, napIdx: number): number | null {
  const arr = ww.nap_minutes ?? [];
  const idx = Math.min(napIdx, Math.max(0, ww.naps_per_day - 1));
  for (let i = idx; i >= 0; i--) {
    const v = arr[i];
    if (typeof v === 'number' && v > 0) return v;
  }
  return null;
}

export interface WakeTarget {
  targetAt: number;
  night: boolean;
  /** 1-based nap number for daytime naps, or null for night sleep. */
  napNum: number | null;
}

/**
 * Target wake-up time for an active sleep when wake windows are enabled:
 * - Night sleep: uses the household's `night_sleep.end` on the morning after bedtime.
 * - Daytime nap: uses `nap_minutes[napIdx]` (coalescing rescued naps within 20 min so prior sleep counts toward the target).
 */
export function sleepWakeTarget(
  entries: Entry[],
  asleep: Sleep | null,
  ww?: WakeWindows,
  nightWindow = DEFAULT_NIGHT_SLEEP,
): WakeTarget | null {
  if (!asleep || !ww?.enabled || ww.naps_per_day < 1) return null;
  if (asleep.night) {
    const wakeDay = addDays(nightKey(asleep.at), 1);
    const targetAt = roundTo5Min(clockOnDay(wakeDay, nightWindow.end));
    return targetAt > asleep.at ? { targetAt, night: true, napNum: null } : null;
  }
  const clusters = napClustersOnDay(entries, dayOf(asleep.at));
  const last = clusters[clusters.length - 1];
  const rescued = !!last && asleep.at - last.end <= COALESCE_GAP_MS;
  const napIdx = rescued ? clusters.length - 1 : clusters.length;
  const napMin = resolveNapLengthMin(ww, napIdx);
  if (napMin == null) return null;
  const priorMs = rescued ? last.sleptMs : 0;
  const remainingMs = Math.max(0, napMin * M - priorMs);
  return { targetAt: roundTo5Min(asleep.at + remainingMs), night: false, napNum: napIdx + 1 };
}

export interface SleepTarget {
  /** "Nap 1" .. "Nap N" or "Bedtime". */
  label: string;
  targetAt: number;
  windowMin: number;
  remainingMs: number;
  /** True once past the wake window (amber highlight only, never red). */
  past: boolean;
  /** True within 15 min of the target or past it (flips right-side time pill to "+ Sleep"). */
  windDown: boolean;
  /** Coalesced completed naps today used to pick the slot. */
  napCount: number;
}

/** Next targeted nap or bedtime from `lastWake` + user-configured wake windows. Null while asleep, overnight, or unconfigured. */
export function nextSleepTarget(
  entries: Entry[],
  today: string,
  now: number,
  ww?: WakeWindows,
  nightWindow = DEFAULT_NIGHT_SLEEP,
): SleepTarget | null {
  if (!ww?.enabled || ww.naps_per_day < 1) return null;
  if (openSleep(entries)) return null;
  let last: Sleep | null = null;
  for (const s of sleepsOf(entries)) {
    if (s.end_at != null && (last === null || s.end_at > last.end_at!)) last = s;
  }
  if (!last || last.end_at == null) return null;
  const woke = last.end_at;
  // Evening false start: woke from tonight's night sleep, not a nap or morning wake.
  if (last.night && nightKey(last.at) === today) return null;
  const mw = morningWakeInfo(entries, today, now, nightWindow);
  const napCount = coalescedNapCount(entries, today);
  // Overnight waking before the morning floor with no daytime naps yet.
  if (napCount === 0 && woke < mw.floorMs) return null;
  const windowMin = resolveWakeWindowMin(ww, napCount);
  if (windowMin == null) return null;
  const targetAt = roundTo5Min(woke + windowMin * M);
  const remainingMs = targetAt - now;
  const label = napCount < ww.naps_per_day ? `Nap ${napCount + 1}` : 'Bedtime';
  return {
    label,
    targetAt,
    windowMin,
    remainingMs,
    past: remainingMs <= 0,
    windDown: remainingMs <= WIND_DOWN_MS,
    napCount,
  };
}
