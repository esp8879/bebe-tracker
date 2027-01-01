import { describe, it, expect } from 'vitest';
import { nextFeedDue, medTimer, rotationNext, pumpTimer, recentDoses, isNightAt } from './timers';
import { fromNYLocal, setTimezone } from './time';
import type { Entry } from '../types';

const feed = (at: number, deleted = false): Entry =>
  ({ id: String(at), type: 'feed', kind: 'breast', at, day: 'x', created_at: at, updated_at: at, logged_by: 'mom', deleted_at: deleted ? at : null });
const dose = (at: number, med: 'tylenol' | 'motrin' = 'tylenol'): Entry =>
  ({ id: String(at), type: 'mom_med', med, at, day: 'x', created_at: at, updated_at: at, logged_by: 'mom' });
const H = 3_600_000, M = 60_000;

describe('nextFeedDue', () => {
  it('returns null with no feeds', () => expect(nextFeedDue([], 180, 0)).toBeNull());
  it('counts from the latest non-deleted feed', () => {
    const t = nextFeedDue([feed(0), feed(2 * H, true), feed(1 * H)], 180, 2 * H);
    expect(t?.lastAt).toBe(1 * H);
    expect(t?.remainingMs).toBe(2 * H);
    expect(t?.status).toBe('ok');
  });
  it('is amber at 0 and red after 30 min', () => {
    expect(nextFeedDue([feed(0)], 180, 3 * H)!.status).toBe('due');
    expect(nextFeedDue([feed(0)], 180, 3 * H + 29 * M)!.status).toBe('due');
    expect(nextFeedDue([feed(0)], 180, 3 * H + 31 * M)!.status).toBe('late');
  });
});

describe('medTimer', () => {
  it('is ok when never dosed', () => expect(medTimer([], 'tylenol', 360, 0).ok).toBe(true));
  it('counts down per med independently', () => {
    const e = [dose(0, 'tylenol'), dose(2 * H, 'motrin')];
    const t = medTimer(e, 'tylenol', 360, 4 * H);
    expect(t.ok).toBe(false);
    expect(t.remainingMs).toBe(2 * H);
    expect(medTimer(e, 'motrin', 360, 4 * H).remainingMs).toBe(4 * H);
    expect(medTimer(e, 'tylenol', 360, 7 * H).ok).toBe(true);
  });
});

describe('rotationNext (staggered Tylenol/Motrin)', () => {
  const iv = { tylenol: 360, motrin: 360 };
  it('starts with Tylenol when nothing is logged', () => {
    const r = rotationNext([], iv, 180, 0);
    expect(r.med).toBe('tylenol');
    expect(r.ok).toBe(true);
    expect(r.okAt).toBeNull();
  });
  it('after Tylenol, Motrin is next once the stagger gap passes', () => {
    const r = rotationNext([dose(0, 'tylenol')], iv, 180, 1 * H);
    expect(r.med).toBe('motrin');
    expect(r.remainingMs).toBe(2 * H);
    expect(rotationNext([dose(0, 'tylenol')], iv, 180, 3 * H).ok).toBe(true);
  });
  it('alternates and respects each med\'s own interval', () => {
    const e = [dose(0, 'tylenol'), dose(3 * H, 'motrin')];
    const r = rotationNext(e, iv, 180, 4 * H);
    expect(r.med).toBe('tylenol');
    expect(r.okAt).toBe(6 * H); // max(tylenol 0+6h, motrin 3h+3h)
  });
  it('picks the other med if the alternate is blocked by its own interval', () => {
    // Motrin taken twice in a row; Tylenol never. Tylenol is only bound by the stagger gap.
    const e = [dose(0, 'motrin'), dose(3 * H, 'motrin')];
    const r = rotationNext(e, iv, 180, 4 * H);
    expect(r.med).toBe('tylenol');
    expect(r.okAt).toBe(6 * H);
  });
  it('ignores the stagger for other meds and deleted doses', () => {
    const del: Entry = { ...dose(2 * H, 'motrin'), deleted_at: 1 };
    const r = rotationNext([dose(0, 'tylenol'), del], iv, 180, 3 * H);
    expect(r.med).toBe('motrin');
    expect(r.ok).toBe(true);
  });
});

describe('pumpTimer', () => {
  const pump = (at: number, deleted = false): Entry =>
    ({ id: `p${at}`, type: 'pump', at, day: 'x', created_at: at, updated_at: at, logged_by: 'mom', deleted_at: deleted ? at : null });
  it('is null with no pumps', () => expect(pumpTimer([], 180, 0)).toBeNull());
  it('shows only the last pump when no interval is set', () => {
    expect(pumpTimer([pump(0), pump(2 * H)], undefined, 3 * H)).toEqual({ lastAt: 2 * H, okAt: null, remainingMs: 0, ok: false });
  });
  it('counts down from the last active pump', () => {
    const t = pumpTimer([pump(0), pump(2 * H), pump(3 * H, true)], 180, 3 * H)!;
    expect(t.lastAt).toBe(2 * H); expect(t.okAt).toBe(5 * H); expect(t.remainingMs).toBe(2 * H); expect(t.ok).toBe(false);
    expect(pumpTimer([pump(0)], 60, 2 * H)!.ok).toBe(true);
  });
});

describe('recentDoses', () => {
  const D = 24 * H;
  it('keeps the latest dose per med within the window, in the given order', () => {
    const now = 10 * D;
    const r = recentDoses([dose(now - 8 * D, 'motrin'), dose(now - 2 * D, 'motrin'), dose(now - 1 * D, 'tylenol'), dose(now - 3 * H, 'motrin')], now, 7, ['tylenol', 'motrin']);
    expect(r).toEqual([{ med: 'tylenol', lastAt: now - 1 * D }, { med: 'motrin', lastAt: now - 3 * H }]);
  });
  it('drops meds whose last dose is older than the window and ignores deleted doses', () => {
    const now = 10 * D;
    const old: Entry = { ...dose(now - 8 * D, 'tylenol') };
    const del: Entry = { ...dose(now - 1 * H, 'motrin'), deleted_at: now };
    expect(recentDoses([old, del], now, 7)).toEqual([]);
  });
});

describe('night feed schedule', () => {
  setTimezone('America/New_York');
  const night = { enabled: true, interval_min: 240, start: '21:00', end: '06:00' };
  const at = (hh: number, mm: number, d = 20) => fromNYLocal(2026, 10, d, hh, mm);
  it('picks the window by the clock time, wrapping midnight', () => {
    expect(isNightAt(at(20, 59), night)).toBe(false);
    expect(isNightAt(at(21, 0), night)).toBe(true);
    expect(isNightAt(at(0, 30), night)).toBe(true);
    expect(isNightAt(at(5, 59), night)).toBe(true);
    expect(isNightAt(at(6, 0), night)).toBe(false);
  });
  it('uses the interval of the last feed, not of the due time', () => {
    const evening = nextFeedDue([feed(at(19, 30))], 180, at(19, 31), night)!;
    expect(evening.night).toBe(false);
    expect(evening.dueAt).toBe(at(22, 30));
    const late = nextFeedDue([feed(at(21, 0))], 180, at(21, 1), night)!;
    expect(late.night).toBe(true);
    expect(late.dueAt).toBe(at(1, 0, 21));
    const dawn = nextFeedDue([feed(at(5, 59))], 180, at(6, 0), night)!;
    expect(dawn.intervalMin).toBe(240);
  });
  it('falls back to the day interval when off or blank', () => {
    expect(nextFeedDue([feed(at(23, 0))], 180, at(23, 1), { ...night, enabled: false })!.intervalMin).toBe(180);
    expect(nextFeedDue([feed(at(23, 0))], 180, at(23, 1), { ...night, interval_min: undefined })!.intervalMin).toBe(180);
    expect(nextFeedDue([feed(at(23, 0))], 180, at(23, 1))!.night).toBe(false);
  });
  it('holds across the fall-back clock change', () => {
    // Nov 1 2026, 1:00 AM EDT: a 4h night interval is 4 real hours even though the clock repeats an hour.
    const t = fromNYLocal(2026, 11, 1, 0, 30);
    const f = nextFeedDue([feed(t)], 180, t + 60_000, night)!;
    expect(f.night).toBe(true);
    expect(f.dueAt - t).toBe(4 * H);
  });
});

describe('day schedule feed timer', () => {
  setTimezone('America/New_York');
  const at = (d: number, hh: number, mm = 0) => fromNYLocal(2026, 12, d, hh, mm);
  const sleep = (start: number, end: number | null, night: boolean): Entry =>
    ({ id: `s-${start}`, type: 'sleep', at: start, end_at: end, night, day: 'x', created_at: start, updated_at: start, logged_by: 'mom' });
  const sched = { enabled: true, feeds_per_day: 5, last_feed_at: '18:50' };
  const nightSleep = { start: '19:00', end: '07:00' };

  it('shows Feed 1 due at morning wake and paces remaining feeds toward target last feed', () => {
    const entries: Entry[] = [feed(at(20, 18, 50)), sleep(at(20, 19, 30), at(21, 7, 15), true)];
    const wake = nextFeedDue(entries, 180, at(21, 7, 20), undefined, { schedule: sched, nightSleep })!;
    expect(wake.status).toBe('due');
    expect(wake.schedule).toEqual({ done: 0, total: 5, nextNum: 1, phase: 'first', clamped: false, wakeAt: at(21, 7, 15) });

    // Feed 1 at 7:15 AM -> 11h35m / 4 = 2h53m45s (10:08:45 AM) -> rounded to nearest 5 min: 10:10 AM
    const after1 = nextFeedDue([...entries, feed(at(21, 7, 15))], 180, at(21, 8, 0), undefined, { schedule: sched, nightSleep })!;
    expect(after1.status).toBe('ok');
    expect(after1.dueAt).toBe(at(21, 10, 10));
    expect(after1.schedule).toMatchObject({ done: 1, total: 5, nextNum: 2, phase: 'pacing', clamped: false });

    // Late Feed 2 at 10:35 AM -> remaining 8h15m / 3 = 2h45m -> 1:20 PM
    const after2 = nextFeedDue([...entries, feed(at(21, 7, 15)), feed(at(21, 10, 35))], 180, at(21, 11, 0), undefined, { schedule: sched, nightSleep })!;
    expect(after2.dueAt).toBe(at(21, 13, 20));
    expect(after2.schedule).toMatchObject({ done: 2, total: 5, nextNum: 3, phase: 'pacing', clamped: false });
  });

  it('goes calm once all daytime feeds are logged and stays overnight before the morning floor', () => {
    const entries: Entry[] = [
      sleep(at(20, 19, 30), at(21, 7, 15), true),
      feed(at(21, 7, 15)), feed(at(21, 10, 15)), feed(at(21, 13, 15)), feed(at(21, 16, 5)), feed(at(21, 18, 50)),
    ];
    const done = nextFeedDue(entries, 180, at(21, 19, 10), undefined, { schedule: sched, nightSleep })!;
    expect(done.status).toBe('done');
    expect(done.schedule?.phase).toBe('done');
    expect(done.schedule?.done).toBe(5);

    // Evening false start at 8:15 PM must NOT reset the day's feed count
    const falseStart = nextFeedDue([...entries, sleep(at(21, 19, 30), at(21, 20, 15), true)], 180, at(21, 20, 20), undefined, { schedule: sched, nightSleep })!;
    expect(falseStart.status).toBe('done');
    expect(falseStart.schedule?.done).toBe(5);

    // 2:00 AM next morning (before 5:00 AM floor) stays overnight
    const overnight = nextFeedDue(entries, 180, at(22, 2, 0), undefined, { schedule: sched, nightSleep })!;
    expect(overnight.status).toBe('overnight');
    expect(overnight.schedule?.phase).toBe('overnight');
  });

  it('ignores 4 AM overnight wake & feed (Dec 4 edge case) when counting Feed 1', () => {
    const entries: Entry[] = [
      feed(at(3, 18, 50)),
      sleep(at(3, 19, 30), at(4, 4, 3), true),
      feed(at(4, 4, 5)),
    ];
    // At 4:10 AM (before 5:00 AM morning floor): still overnight, NOT Feed 1 of 5
    const early = nextFeedDue(entries, 180, at(4, 4, 10), undefined, { schedule: sched, nightSleep })!;
    expect(early.status).toBe('overnight');
    expect(early.schedule?.done).toBe(0);

    // Back to sleep 4:30-7:41 AM; at 7:45 AM Feed 1 is due (4:05 AM feed excluded)
    const morning = nextFeedDue([...entries, sleep(at(4, 4, 30), at(4, 7, 41), true)], 180, at(4, 7, 45), undefined, { schedule: sched, nightSleep })!;
    expect(morning.status).toBe('due');
    expect(morning.schedule).toMatchObject({ done: 0, nextNum: 1, phase: 'first', wakeAt: at(4, 7, 41) });
  });

  it('respects optional min_gap_min when a late feed would compress the final gap', () => {
    const entries: Entry[] = [
      sleep(at(20, 19, 30), at(21, 7, 15), true),
      feed(at(21, 7, 15)), feed(at(21, 10, 45)), feed(at(21, 14, 0)), feed(at(21, 17, 15)),
    ];
    // Pure pacing: Feed 5 at 6:50 PM (1h35m after 5:15 PM)
    const pure = nextFeedDue(entries, 180, at(21, 17, 20), undefined, { schedule: sched, nightSleep })!;
    expect(pure.dueAt).toBe(at(21, 18, 50));
    expect(pure.schedule?.clamped).toBe(false);

    // With 2.5h min gap on a 5:17 PM feed -> raw 7:47 PM rounds UP to 7:50 PM (never undercuts min gap)
    const late4 = [...entries.slice(0, -1), feed(at(21, 17, 17))];
    const guarded = nextFeedDue(late4, 180, at(21, 17, 20), undefined, { schedule: { ...sched, min_gap_min: 150 }, nightSleep })!;
    expect(guarded.dueAt).toBe(at(21, 19, 50));
    expect(guarded.schedule?.clamped).toBe(true);
  });

  it('falls back to night_sleep.end when sleep tracking is disabled', () => {
    const entries: Entry[] = [feed(at(20, 18, 50))];
    // 6:30 AM with no morning feed yet: still overnight
    expect(nextFeedDue(entries, 180, at(21, 6, 30), undefined, { schedule: sched, nightSleep, sleepEnabled: false })!.status).toBe('overnight');
    // 7:05 AM: Feed 1 due via fallback
    const m = nextFeedDue(entries, 180, at(21, 7, 5), undefined, { schedule: sched, nightSleep, sleepEnabled: false })!;
    expect(m.status).toBe('due');
    expect(m.schedule?.phase).toBe('first');
    expect(m.schedule?.wakeAt).toBeNull();
  });

  it('suppresses red morning-wake overdue in existing interval modes too', () => {
    const entries: Entry[] = [feed(at(20, 18, 50)), sleep(at(20, 19, 30), at(21, 7, 15), true)];
    // Would be 9h30m overdue under a 3h rolling timer, but becomes calm amber Feed due after waking
    const wake = nextFeedDue(entries, 180, at(21, 7, 20), undefined, { nightSleep })!;
    expect(wake.status).toBe('due');
    expect(wake.morningWakeAt).toBe(at(21, 7, 15));

    // Once Feed 1 is logged at 7:20 AM, overdue Feed 2 at 11:00 AM is red as usual
    const late2 = nextFeedDue([...entries, feed(at(21, 7, 20))], 180, at(21, 11, 0), undefined, { nightSleep })!;
    expect(late2.status).toBe('late');
    expect(late2.morningWakeAt).toBeUndefined();

    // 3:30 AM night wake (before 5:00 AM floor) is NOT suppressed
    const nightWake = nextFeedDue([feed(at(20, 23, 0)), sleep(at(20, 23, 30), at(21, 3, 30), true)], 180, at(21, 3, 35), undefined, { nightSleep })!;
    expect(nightWake.status).toBe('late');
    expect(nightWake.morningWakeAt).toBeUndefined();
  });

  it('excludes top-up feeds from Day schedule count/pacing and from rolling interval resets', () => {
    const topUp = (t: number): Entry => ({ ...feed(t), top_up: true } as Entry);
    // Exact Jan 1 scenario: woke 7:33 AM, feeds at 7:42 AM, 10:19 AM, 11:40 AM (50 mL top-up), 1:55 PM
    const entries: Entry[] = [
      sleep(at(20, 19, 37), at(21, 7, 33), true),
      feed(at(21, 7, 42)),
      feed(at(21, 10, 19)),
      topUp(at(21, 11, 40)),
      feed(at(21, 13, 55)),
    ];
    // At 3:33 PM: 3 of 5 full feeds done -> 2 left until 6:50 PM -> 4:25 PM (NOT 6:50 PM)
    const paced = nextFeedDue(entries, 180, at(21, 15, 33), undefined, { schedule: { ...sched, min_gap_min: 135 }, nightSleep })!;
    expect(paced.schedule).toMatchObject({ done: 3, total: 5, nextNum: 4, phase: 'pacing', clamped: false });
    expect(paced.dueAt).toBe(at(21, 16, 25));

    // Right after the top-up (12:00 PM, before the 1:55 PM feed): still 2 of 5, pacing from 10:19 AM
    const mid = nextFeedDue(entries.slice(0, 4), 180, at(21, 12, 0), undefined, { schedule: { ...sched, min_gap_min: 135 }, nightSleep })!;
    expect(mid.lastAt).toBe(at(21, 10, 19));
    expect(mid.schedule).toMatchObject({ done: 2, total: 5, nextNum: 3 });

    // Rolling interval mode: top-up at 10:45 AM does NOT reset the 3h timer from 10:00 AM
    const rolling = nextFeedDue([feed(at(21, 10, 0)), topUp(at(21, 10, 45))], 180, at(21, 11, 0))!;
    expect(rolling.lastAt).toBe(at(21, 10, 0));
    expect(rolling.dueAt).toBe(at(21, 13, 0));
  });
});
