import { describe, it, expect } from 'vitest';
import type { Entry, Sleep } from '../types';
import { fromNYLocal, setTimezone } from './time';
import { openSleep, lastWake, nightKey, sleepMsOnDay, napMsOnDay, napsOnDay, nightStats, latestNightKey, isBedtime, isNightSleepAt, isSleepStale, todaySleepTile, nightForToday, lastCompletedNight, currentNight, nightsBack, nightFeeds, avgEveningMinutes, fmtEveningMinutes, weekSummary, loggedNights, placeNow, placeTrail, defaultPlace, placeSegments, longestOnDay, coalescedNapCount, nextSleepTarget, sleepWakeTarget } from './sleep';

setTimezone('America/New_York');
const H = 3_600_000, M = 60_000;
const at = (d: number, hh: number, mm = 0) => fromNYLocal(2026, 10, d, hh, mm);
let n = 0;
const sleep = (start: number, end: number | null, night: boolean, extra: Partial<Sleep> = {}): Entry =>
  ({ id: `s${n++}`, type: 'sleep', at: start, end_at: end, night, day: 'x', created_at: start, updated_at: start, logged_by: 'mom', ...extra }) as Sleep;

describe('sleep', () => {
  it('classifies night by the 7 PM to 7 AM window', () => {
    expect(isNightSleepAt(at(20, 18, 59))).toBe(false);
    expect(isNightSleepAt(at(20, 19, 0))).toBe(true);
    expect(isNightSleepAt(at(21, 6, 59))).toBe(true);
    expect(isNightSleepAt(at(21, 7, 0))).toBe(false);
  });
  it('names a night by its evening', () => {
    expect(nightKey(at(20, 19, 30))).toBe('2026-10-20');
    expect(nightKey(at(21, 2, 0))).toBe('2026-10-20');
    expect(nightKey(at(21, 13, 0))).toBe('2026-10-21');
  });
  it('splits sleep across midnight and counts a running sleep to now', () => {
    const list = [sleep(at(20, 22), at(21, 2), true), sleep(at(21, 9), at(21, 10, 30), false), sleep(at(21, 23), null, true)];
    expect(sleepMsOnDay(list, '2026-10-20', at(21, 23, 30))).toBe(2 * H);
    expect(sleepMsOnDay(list, '2026-10-21', at(21, 23, 30))).toBe(2 * H + 90 * M + 30 * M);
    expect(napsOnDay(list, '2026-10-21')).toBe(1);
    expect(openSleep(list)!.at).toBe(at(21, 23));
    expect(lastWake(list)).toBe(at(21, 10, 30));
  });
  it('finds bedtime, first stretch and longest stretch for a night', () => {
    const list = [
      sleep(at(20, 19, 10), at(20, 22, 5), true),
      sleep(at(20, 22, 40), at(21, 3, 0), true),
      sleep(at(21, 3, 30), at(21, 6, 15), true),
      sleep(at(21, 10), at(21, 11), false),
      sleep(at(20, 20), at(20, 21), true, { deleted_at: 1 }),
    ];
    const s = nightStats(list, '2026-10-20', at(21, 12));
    expect(s.bedtime).toBe(at(20, 19, 10));
    expect(s.firstStretchMs).toBe(2 * H + 55 * M);
    expect(s.longestMs).toBe(4 * H + 20 * M);
    expect(s.count).toBe(3);
    expect(latestNightKey(list)).toBe('2026-10-20');
    expect(isBedtime(list, at(20, 19, 0))).toBe(true);
    expect(isBedtime(list, at(20, 23, 0))).toBe(false);
  });
});

describe('nightForToday', () => {
  const list = [sleep(at(20, 19, 10), at(20, 22, 0), true), sleep(at(20, 23, 0), at(21, 4, 0), true), sleep(at(21, 19, 30), null, true)];
  it('shows last night in the morning and afternoon', () => {
    expect(nightForToday(list.slice(0, 2), at(21, 9))).toEqual({ key: '2026-10-20', tonight: false });
    expect(nightForToday(list.slice(0, 2), at(21, 15))).toEqual({ key: '2026-10-20', tonight: false });
  });
  it('switches to tonight once she has slept tonight', () => {
    expect(nightForToday(list.slice(0, 2), at(21, 20))).toEqual({ key: '2026-10-20', tonight: false });
    expect(nightForToday(list, at(21, 20))).toEqual({ key: '2026-10-21', tonight: true });
  });
});

describe('weekly sleep', () => {
  const feedAt = (t: number): Entry => ({ id: `f${t}`, type: 'feed', kind: 'bottle_formula', volume_ml: 90, at: t, day: 'x', created_at: t, updated_at: t, logged_by: 'mom' }) as Entry;
  it('knows which night has finished', () => {
    expect(lastCompletedNight(at(21, 9))).toBe('2026-10-20');
    expect(lastCompletedNight(at(21, 15))).toBe('2026-10-20');
    expect(lastCompletedNight(at(21, 21))).toBe('2026-10-20');
    expect(lastCompletedNight(at(22, 2))).toBe('2026-10-20');
    expect(currentNight(at(21, 21))).toBe('2026-10-21');
    expect(currentNight(at(21, 15))).toBeNull();
    expect(nightsBack('2026-10-20', 3)).toEqual(['2026-10-20', '2026-10-19', '2026-10-18']);
  });
  it('averages bedtime across midnight and counts night feeds after bedtime', () => {
    expect(fmtEveningMinutes(avgEveningMinutes([at(20, 23, 30), at(21, 0, 30)])!)).toBe('12:00 AM');
    const list = [
      sleep(at(20, 19, 0), at(20, 22, 0), true), feedAt(at(20, 18, 40)), feedAt(at(20, 22, 5)), feedAt(at(21, 2, 0)), feedAt(at(21, 7, 30)),
      sleep(at(19, 20, 0), at(19, 23, 0), true), feedAt(at(19, 23, 5)),
    ];
    expect(nightFeeds(list, '2026-10-20', at(21, 12)).length).toBe(2);
    const w = weekSummary(list, ['2026-10-20', '2026-10-19', '2026-10-18'], at(21, 12));
    expect(w.nights).toBe(2);
    expect(w.firstStretchMs).toBe(3 * H);
    expect(fmtEveningMinutes(w.bedtimeMin!)).toBe('7:30 PM');
    expect(w.nightFeeds).toBe(1.5);
    expect(loggedNights(list, at(21, 12))).toBe(2);
  });
});

describe('sleep places', () => {
  it('tracks moves, the default, and segments', () => {
    const moved = sleep(at(20, 13, 0), at(20, 15, 0), false, { places: [{ at: at(20, 13, 0), place: 'bassinet' }, { at: at(20, 14, 0), place: 'contact' }] });
    const plain = sleep(at(20, 20, 0), at(20, 23, 0), true);
    const night = sleep(at(21, 20, 0), at(21, 23, 0), true, { places: [{ at: at(21, 20, 0), place: 'bassinet' }] });
    expect(placeTrail(moved as Sleep)).toBe('bassinet → contact');
    expect(placeNow(moved as Sleep)).toBe('contact');
    expect(placeTrail(plain as Sleep)).toBe('');
    expect(defaultPlace([moved, plain, night], false)).toBe('bassinet');
    expect(defaultPlace([moved, plain, night], true)).toBe('bassinet');
    expect(defaultPlace([plain], true)).toBeNull();
    expect(placeSegments(moved as Sleep, at(21, 0))).toEqual([[at(20, 13, 0), at(20, 14, 0), 'bassinet'], [at(20, 14, 0), at(20, 15, 0), 'contact']]);
    expect(placeSegments(plain as Sleep, at(21, 0))).toEqual([[at(20, 20, 0), at(20, 23, 0), null]]);
  });
});

describe('longestOnDay', () => {
  it('takes the longest sleep of any kind that started that day', () => {
    const list = [sleep(at(20, 9, 0), at(20, 13, 30), false), sleep(at(20, 22, 0), at(21, 2, 0), true), sleep(at(21, 1, 0), at(21, 9, 0), true)];
    expect(longestOnDay(list, '2026-10-20', at(21, 12))).toBe(4.5 * H);
    expect(longestOnDay(list, '2026-10-21', at(21, 12))).toBe(8 * H);
  });
});

describe('isSleepStale, napMsOnDay, todaySleepTile, and extended weekSummary', () => {
  it('uses 6h for naps and 16h for night sleep', () => {
    const nap = sleep(at(20, 10, 0), null, false) as Sleep;
    const night = sleep(at(20, 20, 0), null, true) as Sleep;
    expect(isSleepStale(nap, at(20, 15, 0))).toBe(false);
    expect(isSleepStale(nap, at(20, 16, 30))).toBe(true);
    expect(isSleepStale(night, at(21, 8, 0))).toBe(false);
    expect(isSleepStale(night, at(21, 12, 30))).toBe(true);
  });

  it('switches Today sleep tile across morning, naps, and bedtime', () => {
    const base = [sleep(at(20, 20, 0), at(21, 7, 0), true)];
    expect(todaySleepTile(base, '2026-10-21', at(21, 8, 0))).toEqual({ ms: 11 * H, label: 'sleep last night' });

    const withNap = [...base, sleep(at(21, 9, 30), at(21, 11, 0), false)];
    expect(napMsOnDay(withNap, '2026-10-21', at(21, 16, 0))).toBe(1.5 * H);
    expect(todaySleepTile(withNap, '2026-10-21', at(21, 16, 0))).toEqual({ ms: 1.5 * H, label: 'naps today' });

    const atBed = [...withNap, sleep(at(21, 20, 0), null, true)];
    expect(todaySleepTile(atBed, '2026-10-21', at(21, 22, 0))).toEqual({ ms: 2 * H, label: 'night sleep' });
    expect(todaySleepTile(atBed, '2026-10-22', at(22, 1, 0))).toEqual({ ms: 5 * H, label: 'night sleep' });
  });

  it('computes wake time, night total, total sleep, and nap average in weekSummary', () => {
    const list = [
      sleep(at(19, 20, 0), at(20, 6, 30), true),
      sleep(at(20, 10, 0), at(20, 11, 30), false),
      sleep(at(20, 20, 0), at(21, 7, 30), true),
    ];
    const w = weekSummary(list, ['2026-10-20', '2026-10-19'], at(21, 12));
    expect(w.nightTotalMs).toBe(11 * H);
    expect(fmtEveningMinutes(w.wakeMin!)).toBe('7:00 AM');
    expect(w.napTotalMs).toBe(0.75 * H);
    expect(w.totalSleepMs).toBe(8 * H); // (4h on Oct 19 + 12h on Oct 20) / 2
  });
});

describe('coalescedNapCount and nextSleepTarget (wake windows)', () => {
  const ww = { enabled: true, naps_per_day: 4, minutes: [90, 105, 105, 120, 135] };

  it('merges split/rescued naps within 20 min and ignores <5 min micro-entries', () => {
    const list = [
      sleep(at(21, 8, 0), at(21, 8, 3), false),        // 3m micro-entry -> ignored
      sleep(at(21, 8, 45), at(21, 9, 20), false),      // Nap 1
      sleep(at(21, 13, 8), at(21, 13, 56), false),     // Nap 2 part A
      sleep(at(21, 14, 1), at(21, 15, 6), false),      // Nap 2 part B (5m gap -> coalesced)
      sleep(at(21, 16, 45), at(21, 17, 20), false),    // Nap 3
    ];
    expect(coalescedNapCount(list, '2026-10-21')).toBe(3);
  });

  it('projects Nap 1..N, wind-down 15m flip, amber past window, and Bedtime on overflow naps', () => {
    const base = [sleep(at(20, 19, 30), at(21, 7, 15), true)];
    // Morning wake 7:13 AM -> raw 8:43 AM rounds to nearest 5 min: 8:45 AM
    const offMin = [sleep(at(20, 19, 30), at(21, 7, 13), true)];
    expect(nextSleepTarget(offMin, '2026-10-21', at(21, 8, 0), ww)!.targetAt).toBe(at(21, 8, 45));

    // Morning wake 7:15 AM -> Nap 1 target 8:45 AM; at 8:00 AM not in wind-down
    const n1 = nextSleepTarget(base, '2026-10-21', at(21, 8, 0), ww)!;
    expect(n1).toMatchObject({ label: 'Nap 1', targetAt: at(21, 8, 45), past: false, windDown: false });

    // At 8:32 AM (13m before target): wind-down flips right-side slot to "+ Sleep"
    const wd = nextSleepTarget(base, '2026-10-21', at(21, 8, 32), ww)!;
    expect(wd.windDown).toBe(true);
    expect(wd.past).toBe(false);

    // At 8:50 AM: past target (amber)
    const past = nextSleepTarget(base, '2026-10-21', at(21, 8, 50), ww)!;
    expect(past.past).toBe(true);
    expect(past.windDown).toBe(true);

    // After 5 naps (overflow catnap past 4-nap target): still shows Bedtime with bedtime window, never Nap 6
    const overflow = [
      ...base,
      sleep(at(21, 8, 45), at(21, 9, 20), false),
      sleep(at(21, 11, 0), at(21, 11, 35), false),
      sleep(at(21, 13, 15), at(21, 13, 45), false),
      sleep(at(21, 15, 25), at(21, 15, 55), false),
      sleep(at(21, 17, 15), at(21, 17, 40), false),
    ];
    const bed = nextSleepTarget(overflow, '2026-10-21', at(21, 18, 0), ww)!;
    expect(bed).toMatchObject({ label: 'Bedtime', targetAt: at(21, 19, 55), windowMin: 135, napCount: 5 });
  });

  it('returns null while asleep, on 4 AM overnight wakes, on evening false starts, or when off', () => {
    const off = { ...ww, enabled: false };
    expect(nextSleepTarget([sleep(at(20, 19, 30), at(21, 7, 15), true)], '2026-10-21', at(21, 8, 0), off)).toBeNull();
    expect(nextSleepTarget([sleep(at(20, 19, 30), null, true)], '2026-10-21', at(21, 8, 0), ww)).toBeNull();
    // 4:03 AM wake (before 5:00 AM morning floor)
    expect(nextSleepTarget([sleep(at(20, 19, 30), at(21, 4, 3), true)], '2026-10-21', at(21, 4, 10), ww)).toBeNull();
    // Evening false start: woke from tonight's night sleep at 8:15 PM
    expect(nextSleepTarget([sleep(at(21, 19, 30), at(21, 20, 15), true)], '2026-10-21', at(21, 20, 20), ww)).toBeNull();
  });

  it('inherits the previous non-null wake window when slots are left blank', () => {
    const flat = { enabled: true, naps_per_day: 3, minutes: [120, null, null, null] };
    const list = [sleep(at(20, 19, 30), at(21, 7, 0), true), sleep(at(21, 9, 0), at(21, 10, 0), false)];
    const t = nextSleepTarget(list, '2026-10-21', at(21, 10, 30), flat)!;
    expect(t).toMatchObject({ label: 'Nap 2', targetAt: at(21, 12, 0), windowMin: 120 });
  });
});

describe('sleepWakeTarget (target wake time while asleep)', () => {
  const ww = { enabled: true, naps_per_day: 4, minutes: [90, 105, 105, 120, 135], nap_minutes: [55, 65, 40, 35] };

  it('projects nap wake time per nap index, subtracts prior sleep on rescued naps, and clamps overflow naps', () => {
    const nap1 = sleep(at(21, 8, 45), null, false) as Sleep;
    expect(sleepWakeTarget([nap1], nap1, ww)).toEqual({ targetAt: at(21, 9, 40), night: false, napNum: 1 });

    // Nap 2 rescued after 48m sleep + 5m wake -> 17m left of 65m target (2:18 PM) -> rounded to 2:20 PM
    const nap2a = sleep(at(21, 13, 8), at(21, 13, 56), false);
    const nap2b = sleep(at(21, 14, 1), null, false) as Sleep;
    const rescuedList = [sleep(at(21, 8, 45), at(21, 9, 40), false), nap2a, nap2b];
    expect(sleepWakeTarget(rescuedList, nap2b, ww)).toEqual({ targetAt: at(21, 14, 20), night: false, napNum: 2 });

    // Overflow 5th catnap reuses Nap 4's 35m length
    const nap5 = sleep(at(21, 17, 15), null, false) as Sleep;
    const overflow = [
      sleep(at(21, 8, 45), at(21, 9, 20), false),
      sleep(at(21, 11, 0), at(21, 11, 35), false),
      sleep(at(21, 13, 15), at(21, 13, 45), false),
      sleep(at(21, 15, 25), at(21, 15, 55), false),
      nap5,
    ];
    expect(sleepWakeTarget(overflow, nap5, ww)).toEqual({ targetAt: at(21, 17, 50), night: false, napNum: 5 });
  });

  it('uses night_sleep.end for active night sleep (both evening bedtime and post-midnight return)', () => {
    const bed = sleep(at(20, 19, 30), null, true) as Sleep;
    expect(sleepWakeTarget([bed], bed, ww, { start: '19:00', end: '07:15' })).toEqual({ targetAt: at(21, 7, 15), night: true, napNum: null });

    const postMid = sleep(at(21, 4, 30), null, true) as Sleep;
    expect(sleepWakeTarget([postMid], postMid, ww, { start: '19:00', end: '07:15' })).toEqual({ targetAt: at(21, 7, 15), night: true, napNum: null });

    // If wake windows are off or nap lengths are blank (for a nap), returns null
    const nap = sleep(at(21, 8, 45), null, false) as Sleep;
    expect(sleepWakeTarget([nap], nap, { ...ww, enabled: false })).toBeNull();
    expect(sleepWakeTarget([nap], nap, { ...ww, nap_minutes: [null, null, null, null] })).toBeNull();
  });
});
