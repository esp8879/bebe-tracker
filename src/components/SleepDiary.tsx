import { useState } from 'react';
import { useStore } from '../data/store';
import { useUI } from '../ui';
import { useNow } from '../hooks';
import { isActive } from '../lib/summary';
import { dayOf, fmtDur, fmtTime, fromLocal } from '../lib/time';
import { Seg } from './common';
import {
  DEFAULT_NIGHT_SLEEP, sleepMsOnDay, sleepMs, currentNight, lastCompletedNight, nightsBack, nightStats, sleepsOf, weekSummary, fmtEveningMinutes, loggedNights,
} from '../lib/sleep';

const NIGHT_TICKS = [{ h: 0, label: '6p' }, { h: 3, label: '9p' }, { h: 6, label: '12a' }, { h: 9, label: '3a' }, { h: 12, label: '6a' }, { h: 15, label: '9a' }];
const DAY_TICKS = [{ h: 0, label: '12a' }, { h: 6, label: '6a' }, { h: 12, label: '12p' }, { h: 18, label: '6p' }, { h: 24, label: '12a' }];

function rowSpan(key: string, mode: 'night' | 'day'): [number, number] {
  const [y, m, d] = key.split('-').map(Number);
  return mode === 'night'
    ? [fromLocal(y, m, d, 18, 0), fromLocal(y, m, d + 1, 9, 0)]
    : [fromLocal(y, m, d, 0, 0), fromLocal(y, m, d + 1, 0, 0)];
}

function rowLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  return `${wd} ${m}/${d}`;
}

/**
 * The sleep diary: one row per night (6 PM to 9 AM) or full 24h day, sleep as tappable bars and feeds as dots.
 * Under it (or beside it on iPad), the last seven days/nights against the seven before.
 */
export function SleepDiary() {
  const { entries, settings } = useStore();
  const { openEditor } = useUI();
  const now = useNow(60_000);
  const [spanMode, setSpanMode] = useState<'night' | 'day'>('night');
  const win = settings.night_sleep ?? DEFAULT_NIGHT_SLEEP;
  const last = lastCompletedNight(now, win);
  const tonight = currentNight(now, win);
  const todayDay = dayOf(now);
  const keys = spanMode === 'night' ? nightsBack(tonight ?? last, 14) : nightsBack(todayDay, 14);
  const sleeps = sleepsOf(entries);
  const feeds = entries.filter((e) => e.type === 'feed' && isActive(e));

  if (loggedNights(entries, now, 15) === 0 && sleeps.length === 0) {
    return (
      <div className="card">
        <h3>Sleep diary</h3>
        <div className="muted">Log a few sleeps and they line up here: one row per night or 24h day, sleep as bars and feeds as dots.</div>
      </div>
    );
  }

  const recent = nightsBack(last, 14);
  const thisWeek = weekSummary(entries, recent.slice(0, 7), now, win);
  const before = weekSummary(entries, recent.slice(7), now, win);
  const pct = (t: number, [a, b]: [number, number]) => Math.min(100, Math.max(0, ((t - a) / (b - a)) * 100));
  const spanH = spanMode === 'night' ? 15 : 24;
  const ticks = spanMode === 'night' ? NIGHT_TICKS : DAY_TICKS;
  const showStretches = [thisWeek, before].some((w) => w.firstStretchMs != null && w.longestMs != null
    && (Math.abs(w.longestMs - w.firstStretchMs) >= 15 * 60_000 || (w.nightTotalMs != null && w.nightTotalMs - w.firstStretchMs >= 30 * 60_000)));
  const showNightFeeds = (thisWeek.nightFeeds ?? 0) > 0 || (before.nightFeeds ?? 0) > 0;

  return (
    <div className="diary-layout">
      <div className="card diary">
        <div className="sec-head">
          <h3>Sleep diary</h3>
          <Seg<'night' | 'day'> options={[{ value: 'night', label: 'Night' }, { value: 'day', label: '24h' }]} value={spanMode} onChange={setSpanMode} />
        </div>
        <div className="diary-axis">
          {ticks.map((t) => (
            <span key={`${t.h}-${t.label}`} className={t.h === spanH ? 'end' : ''} style={{ left: `${(t.h / spanH) * 100}%` }}>{t.label}</span>
          ))}
        </div>
        {keys.map((key) => {
          const span = rowSpan(key, spanMode);
          const inRow = sleeps.filter((s) => s.at < span[1] && (s.end_at ?? now) > span[0]);
          const dots = feeds.filter((f) => f.at >= span[0] && f.at <= span[1] && f.at <= now);
          const total = spanMode === 'night' ? nightStats(entries, key, now).totalMs : sleepMsOnDay(entries, key, now);
          const head = spanMode === 'night' ? (key === tonight ? 'Tonight' : rowLabel(key)) : (key === todayDay ? 'Today' : rowLabel(key));
          return (
            <div key={key} className="diary-row">
              <div className="diary-label">
                <span>{head}</span>
                <span className="muted">{total > 0 ? fmtDur(total) : '—'}</span>
              </div>
              <div className="diary-track">
                {ticks.filter((t) => t.h > 0 && t.h < spanH).map((t) => (
                  <i key={t.h} className="diary-grid" style={{ left: `${(t.h / spanH) * 100}%` }} />
                ))}
                {inRow.map((s, i) => {
                  const from = s.at, to = s.end_at ?? now;
                  const a = pct(Math.max(from, span[0]), span), b = pct(Math.min(to, span[1]), span);
                  const tip = `${s.night ? 'Night' : 'Nap'} · ${fmtTime(s.at)}–${s.end_at ? fmtTime(s.end_at) : 'now'} (${fmtDur(sleepMs(s, now))})`;
                  return (
                    <button
                      key={`${s.id}-${i}`}
                      type="button"
                      className={`diary-bar${s.night ? '' : ' nap'}${s.end_at == null ? ' open' : ''}`}
                      style={{ left: `${a}%`, width: `${Math.max(0.8, b - a)}%` }}
                      title={tip}
                      aria-label={tip}
                      onClick={() => openEditor('sleep', { entry: s })}
                    />
                  );
                })}
                {dots.map((f) => <em key={f.id} className="diary-dot" style={{ left: `${pct(f.at, span)}%` }} />)}
              </div>
            </div>
          );
        })}
        <div className="diary-key muted small"><b className="diary-bar" /> sleep <b className="diary-bar nap" /> nap <em className="diary-dot" /> feed</div>
      </div>

      {(thisWeek.nights > 0 || thisWeek.totalSleepMs != null) && (
        <div className="card">
          <h3>Week over week</h3>
          <table className="compare">
            <thead><tr><th /><th>Last 7</th><th>7 before</th></tr></thead>
            <tbody>
              <tr><td>Total sleep</td><td>{thisWeek.totalSleepMs != null ? fmtDur(thisWeek.totalSleepMs) : '—'}</td><td>{before.totalSleepMs != null ? fmtDur(before.totalSleepMs) : '—'}</td></tr>
              <tr><td>Night sleep</td><td>{thisWeek.nightTotalMs != null ? fmtDur(thisWeek.nightTotalMs) : '—'}</td><td>{before.nightTotalMs != null ? fmtDur(before.nightTotalMs) : '—'}</td></tr>
              <tr><td>Naps</td><td>{thisWeek.napTotalMs != null ? fmtDur(thisWeek.napTotalMs) : '—'}</td><td>{before.napTotalMs != null ? fmtDur(before.napTotalMs) : '—'}</td></tr>
              {showStretches && (<>
                <tr><td>First stretch</td><td>{thisWeek.firstStretchMs != null ? fmtDur(thisWeek.firstStretchMs) : '—'}</td><td>{before.firstStretchMs != null ? fmtDur(before.firstStretchMs) : '—'}</td></tr>
                <tr><td>Longest stretch</td><td>{thisWeek.longestMs != null ? fmtDur(thisWeek.longestMs) : '—'}</td><td>{before.longestMs != null ? fmtDur(before.longestMs) : '—'}</td></tr>
              </>)}
              <tr><td>Bedtime</td><td>{thisWeek.bedtimeMin != null ? fmtEveningMinutes(thisWeek.bedtimeMin) : '—'}</td><td>{before.bedtimeMin != null ? fmtEveningMinutes(before.bedtimeMin) : '—'}</td></tr>
              <tr><td>Wake time</td><td>{thisWeek.wakeMin != null ? fmtEveningMinutes(thisWeek.wakeMin) : '—'}</td><td>{before.wakeMin != null ? fmtEveningMinutes(before.wakeMin) : '—'}</td></tr>
              {showNightFeeds && (
                <tr><td>Night feeds</td><td>{thisWeek.nightFeeds != null ? thisWeek.nightFeeds.toFixed(1) : '—'}</td><td>{before.nightFeeds != null ? before.nightFeeds.toFixed(1) : '—'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Today's sleep stats: total sleep yesterday, the daily average over the last 7 days, and the average bedtime. */
export function NightsCard({ onOpen }: { onOpen: () => void }) {
  const { entries, settings } = useStore();
  const now = useNow(60_000);
  const win = settings.night_sleep ?? DEFAULT_NIGHT_SLEEP;
  const days = nightsBack(dayOf(now), 8).slice(1); // yesterday and the six days before
  const totals = days.map((d) => sleepMsOnDay(entries, d, now));
  const logged = totals.filter((t) => t > 0);
  const avg = logged.length ? logged.reduce((a, b) => a + b, 0) / logged.length : 0;
  const bed = weekSummary(entries, nightsBack(lastCompletedNight(now, win), 7), now, win).bedtimeMin;
  return (
    <div className="today-sec pressable nights" onClick={onOpen}>
      <div className="sec-head"><h3>Sleep stats</h3><span className="faint small">Diary ›</span></div>
      <div className="nights-grid">
        <div><b>{totals[0] ? fmtDur(totals[0]) : '—'}</b><span>yesterday</span></div>
        <div><b>{avg ? fmtDur(avg) : '—'}</b><span>7-day avg</span></div>
        <div><b>{bed != null ? fmtEveningMinutes(bed) : '—'}</b><span>avg bedtime</span></div>
      </div>
    </div>
  );
}
