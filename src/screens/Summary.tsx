import { useMemo, useState } from 'react';
import { useStore } from '../data/store';
import { summarize, activeEntries, bottleAvgOverDays } from '../lib/summary';
import { ageDaysOnDay, parseNYLocal, fmtShortDay, dayOf, fmtDayRelative } from '../lib/time';
import { STOOL_COLORS, type EntryType } from '../types';
import { EntryRow } from '../components/EntryRow';
import { Chips, Seg } from '../components/common';
import { volValue, volLabel, fmtMl } from '../lib/units';
import { useNav, type SummaryMode } from '../App';
import { SleepDiary } from '../components/SleepDiary';
import { sleepMsOnDay, napsOnDay, nightStats, longestOnDay, nightsBack } from '../lib/sleep';
import { fmtDur, fmtTime } from '../lib/time';

const FILTERS: { value: EntryType | 'all'; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'feed', label: 'Feeds' }, { value: 'diaper', label: 'Diapers' },
  { value: 'pump', label: 'Pumps' }, { value: 'mom_med', label: 'Meds' }, { value: 'sleep', label: 'Sleep' },
];

function DaysView() {
  const { entries, settings, olderLoaded, loadOlder } = useStore();
  const [open, setOpen] = useState<string | null>(null);
  const days = useMemo(() => summarize(entries), [entries]);
  const dob = parseNYLocal(settings.dob);
  const diapers = settings.diapers_enabled !== false;
  const sleepOn = settings.sleep_enabled !== false;
  const cols = 8 + (sleepOn ? 4 : 0) + (diapers ? 4 : 0);
  const now = Date.now();
  const last7 = nightsBack(dayOf(now), 8).slice(1);
  const b7 = useMemo(() => bottleAvgOverDays(entries, last7), [entries, last7]);
  const sleep7 = useMemo(() => {
    if (!sleepOn) return 0;
    const ds = last7.map((d) => sleepMsOnDay(entries, d, now)).filter((v) => v > 0);
    return ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : 0;
  }, [entries, last7, sleepOn, now]);
  return (
    <>
      {b7.days >= 2 && (
        <div className="avg-bar">
          <h3>7-day avg</h3>
          <div className="avg-vals mono">
            <span>{fmtMl(b7.mlPerDay, false)}/day</span>
            <span>{b7.bottlesPerDay.toFixed(1)} bottles</span>
            {sleep7 > 0 && <span>{fmtDur(sleep7)} sleep</span>}
          </div>
        </div>
      )}
      <div className="card" style={{ padding: 0 }}>
      <div className="table-wrap" style={{ margin: 0, padding: 0 }}>
        <table className="summary">
          <thead>
            <tr>
              <th>Day</th><th>Age</th><th>Feeds</th><th>Total {volLabel()}</th><th>Formula {volLabel()}</th><th>BM {volLabel()}</th><th>Pumps</th><th>Pumped {volLabel()}</th>{sleepOn && <><th>Sleep</th><th>Naps</th><th>Longest</th><th>Bedtime</th></>}{diapers && <><th>Diapers</th><th>Wet</th><th>Dirty</th><th>Stool</th></>}
            </tr>
          </thead>
          <tbody>
            {days.length === 0 && <tr><td colSpan={cols} className="muted">Nothing logged yet.</td></tr>}
            {days.map((d) => {
              const stool = d.last_stool ? STOOL_COLORS.find((c) => c.value === d.last_stool) : undefined;
              return [
                <tr key={d.day} className="day" onClick={() => setOpen(open === d.day ? null : d.day)}>
                  <td>{fmtShortDay(d.day)}</td>
                  <td>{ageDaysOnDay(dob, d.day)}d</td>
                  <td>{d.bottles}</td>
                  <td>{d.bottle_ml ? volValue(d.bottle_ml) : '—'}</td>
                  <td>{d.formula_ml ? volValue(d.formula_ml) : '—'}</td>
                  <td>{d.breastmilk_bottle_ml ? volValue(d.breastmilk_bottle_ml) : '—'}</td>
                  <td>{d.pumps || '—'}</td>
                  <td>{d.pumped_ml ? volValue(d.pumped_ml) : '—'}</td>
                  {sleepOn && (() => {
                    const total = sleepMsOnDay(entries, d.day, now), n = nightStats(entries, d.day, now);
                    return <>
                      <td>{total ? fmtDur(total) : '—'}</td>
                      <td>{napsOnDay(entries, d.day) || '—'}</td>
                      <td>{longestOnDay(entries, d.day, now) ? fmtDur(longestOnDay(entries, d.day, now)) : '—'}</td>
                      <td>{n.bedtime ? fmtTime(n.bedtime) : '—'}</td>
                    </>;
                  })()}
                  {diapers && <>
                    <td>{d.diapers}</td>
                    <td>{d.wet}</td>
                    <td>{d.dirty}</td>
                    <td>{stool ? <span className="swatch" title={stool.label} style={{ background: stool.swatch }} /> : '—'}</td>
                  </>}
                </tr>,
                open === d.day && (
                  <tr key={`${d.day}-x`}><td className="expand" colSpan={cols}>
                    <div className="list" style={{ padding: '0 8px', background: 'var(--bg)' }}>{d.entries.map((e) => <EntryRow key={e.id} e={e} />)}</div>
                  </td></tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
      {!olderLoaded && <button className="btn ghost block" onClick={() => void loadOlder()}>Show days older than 30 days</button>}
    </div>
    </>
  );
}

function EntriesView() {
  const { entries, olderLoaded, loadOlder } = useStore();
  const [filter, setFilter] = useState<EntryType | 'all'>('all');
  const [showOlder, setShowOlder] = useState(false);
  const cutoff = useMemo(() => Date.now() - 30 * 86_400_000, []);
  const today = dayOf(Date.now());
  const visible = useMemo(
    () => activeEntries(entries).filter((e) => showOlder || e.at >= cutoff),
    [entries, showOlder, cutoff],
  );
  const present = useMemo(() => new Set(visible.map((e) => e.type)), [visible]);
  const filters = useMemo(() => FILTERS.filter((f) => f.value === 'all' || present.has(f.value)), [present]);
  const activeFilter = filter === 'all' || present.has(filter) ? filter : 'all';
  const days = useMemo(() => {
    const list = visible.filter((e) => activeFilter === 'all' || e.type === activeFilter);
    const map = new Map<string, typeof list>();
    for (const e of list) { const arr = map.get(e.day) ?? []; arr.push(e); map.set(e.day, arr); }
    return [...map.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [visible, activeFilter]);
  return (
    <>
      {filters.length > 2 && <Chips options={filters} value={activeFilter} onChange={setFilter} fill />}
      {days.length === 0 && <div className="card muted">Nothing logged yet.</div>}
      {days.map(([day, list]) => (
        <div key={day}>
          <div className="day-head"><h2>{fmtDayRelative(day, today)}</h2><span className="muted small">{list.length} entries</span></div>
          <div className="card list">
            {list.map((e) => <EntryRow key={e.id} e={e} />)}
          </div>
        </div>
      ))}
      {!showOlder && (!olderLoaded || entries.some((e) => !e.deleted_at && e.at < cutoff)) && (
        <button className="btn ghost block" onClick={() => { setShowOlder(true); if (!olderLoaded) void loadOlder(); }}>
          Show entries older than 30 days
        </button>
      )}
    </>
  );
}

export function Summary() {
  const { summaryMode: mode, setSummaryMode: setMode } = useNav();
  const { settings } = useStore();
  const sleepOn = settings.sleep_enabled !== false;
  const view = mode === 'sleep' && !sleepOn ? 'days' : mode;
  return (
    <div className="screen summary">
      <h1>Summary</h1>
      <Seg<SummaryMode> options={[{ value: 'days', label: 'By day' }, { value: 'entries', label: 'All entries' }, ...(sleepOn ? [{ value: 'sleep' as const, label: 'Sleep' }] : [])]} value={view} onChange={setMode} />
      {view === 'days' ? <DaysView /> : view === 'entries' ? <EntriesView /> : <SleepDiary />}
    </div>
  );
}
