import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from '../data/store';
import { useUI } from '../ui';
import { useNav } from '../App';
import { useMinuteNow, useNow } from '../hooks';
import { dayOf, parseNYLocal, ageAt, ageDaysOnDay, fmtTime, fmtDur, fmtWhen, fmtShortDay, fmtLongDate } from '../lib/time';
import { useDevice, useIdleClock, useMedia, TABLET_LANDSCAPE } from '../device';
import { isNightAt, nextFeedDue, medTimer, rotationNext, pumpTimer, recentDoses, ROTATION_MEDS } from '../lib/timers';
import { summaryForDay } from '../lib/summary';
import { MEDS, STOOL_COLORS, medLabel, allMeds, type Med } from '../types';
import { volValue, volLabel, fmtMl, fmtWeight, fmtPct, pctChange } from '../lib/units';
import { WeightChart } from '../components/WeightChart';
import { NightsCard } from '../components/SleepDiary';
import { placeTrail, openSleep, lastWake, sleepMsOnDay, napsOnDay, nightStats, nightForToday, loggedNights, nightFeeds, lastCompletedNight, DEFAULT_NIGHT_SLEEP } from '../lib/sleep';
import { Icon } from '../components/Icon';

/** "2:04 PM", or "Mon 2:04 PM" when the saved data is from another day. */
const asOf = (t: number, now: number) => (dayOf(t) === dayOf(now) ? fmtTime(t) : fmtWhen(t, now));

/** Subtle burn-in pixel drift for always-on Clock mode, stepping every 10 minutes. */
const DRIFT: [number, number][] = [[0, 0], [4, 2], [6, -2], [2, -4], [-4, -3], [-6, 1], [-3, 4], [1, 3]];

/** One line of text that steps its font size down until it fits its box, so the appointment date never wraps. */
function FitLine({ children, max, min, style }: { children: string; max: number; min: number; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(max);
  // `tick` forces a fresh measurement even when the size is already at max (new text, or the box changed width).
  const [tick, setTick] = useState(0);
  const refit = () => { setSize(max); setTick((t) => t + 1); };
  useLayoutEffect(refit, [children, max]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || size <= min) return;
    // Measure the text itself (sub-pixel) against the box, with a little slack: scrollWidth rounds, and iOS
    // would otherwise clip a line that is a fraction of a pixel too wide.
    const range = document.createRange();
    range.selectNodeContents(el);
    if (range.getBoundingClientRect().width > el.getBoundingClientRect().width - 3) setSize((s) => s - 1);
  }, [size, min, children, tick]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let w = el.getBoundingClientRect().width;
    const ro = new ResizeObserver(() => { const nw = el.getBoundingClientRect().width; if (Math.abs(nw - w) > 0.5) { w = nw; refit(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [max]);
  return <div ref={ref} className="ellipsis" style={{ ...style, fontSize: size }}>{children}</div>;
}

export function Today() {
  const { entries, settings, pending, stuck, online, appointments, weights, demo, freshness, syncedAt, confirmedAt, behind, unsent } = useStore();
  const { openEditor, openWeightEditor } = useUI();
  const { setTab, setSummaryMode } = useNav();
  // Clock mode (big screens held sideways, per device): after a few idle minutes the clock takes over.
  const dev = useDevice();
  const tablet = useMedia(TABLET_LANDSCAPE);
  const [clock, wake, sleepNow] = useIdleClock(tablet ? dev.clockAfterMin : 0);
  const baseNow = useNow(15_000);
  const minuteNow = useMinuteNow(clock);
  const now = clock ? Math.max(baseNow, minuteNow) : baseNow;
  // Paper by day, ember (warm white on near-black) during this screen's Dim hours, whether or not Dim itself is on.
  const ember = isNightAt(now, dev.dim);
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    meta.setAttribute('content', clock ? (ember ? '#0a0806' : '#efe9dc') : '#12131a');
    return () => { meta.setAttribute('content', '#12131a'); };
  }, [clock, ember]);
  const today = dayOf(now);
  const dob = parseNYLocal(settings.dob);
  const age = ageAt(dob, now);
  const feed = nextFeedDue(entries, settings.feed_interval_min, now, settings.night_feeds);
  const nightOn = !!(settings.night_feeds?.enabled && settings.night_feeds.interval_min);
  const medsOn = settings.meds_enabled !== false;
  const lastMode = settings.today_mode === 'last';
  const rotationOn = !lastMode && settings.rotation.enabled && !!settings.rotation.stagger_min;
  const rot = rotationOn ? rotationNext(entries, settings.med_intervals, settings.rotation.stagger_min!, now) : null;
  const meds = lastMode ? [] : (Object.entries(settings.med_intervals) as [Med, number | undefined][])
    .filter(([med, min]) => min && min > 0 && !(rotationOn && ROTATION_MEDS.includes(med)))
    .map(([med, min]) => medTimer(entries, med, min!, now))
    .sort((a, b) => MEDS.findIndex((m) => m.value === a.med) - MEDS.findIndex((m) => m.value === b.med));
  const recent = lastMode ? recentDoses(entries, now, 1, allMeds(settings.custom_meds).map((m) => m.value)) : [];
  const pump = pumpTimer(entries, lastMode ? undefined : settings.pump_interval_min, now);
  const s = summaryForDay(entries, today);
  const sleepOn = settings.sleep_enabled !== false;
  const asleep = sleepOn ? openSleep(entries) : null;
  const woke = sleepOn && !asleep ? lastWake(entries) : null;
  const naps = sleepOn ? napsOnDay(entries, today) : 0;
  const sleptToday = sleepOn ? sleepMsOnDay(entries, today, now) : 0;
  const nightPick = sleepOn ? nightForToday(entries, now, settings.night_sleep ?? DEFAULT_NIGHT_SLEEP) : null;
  const night = nightPick ? nightStats(entries, nightPick.key, now) : null;
  const stale = !!asleep && now - asleep.at > 12 * 3_600_000;
  // Once a few nights are logged, the Nights chart takes the weight card's place (weight is on its own tab).
  const showNights = sleepOn && loggedNights(entries, now, 14) >= 3;
  const stool = s.last_stool ? STOOL_COLORS.find((c) => c.value === s.last_stool) : undefined;
  const lastW = weights[weights.length - 1];
  const birthW = weights[0];
  const nextAppt = appointments.filter((a) => !a.deleted_at && a.at >= now - 2 * 3_600_000).sort((a, b) => a.at - b.at)[0];

  // "ago" strings: whole hours once it's been a while, so a row like "Lovenox 20h ago" stays on one line
  const ago = (ms: number) => ms >= 6 * 3_600_000 ? `${Math.round(ms / 3_600_000)}h` : fmtDur(ms);
  // Feed + pump + med rows. Three or fewer get roomy spacing on an iPhone 15; four or five need the tight spacing.
  const medRows = !medsOn ? 0 : lastMode ? Math.max(1, recent.length) : Math.max(1, (rot ? 1 : 0) + meds.length);
  // With sleep on, more than one med row folds into a single row (see the meds card) so Today stays at four rows at most.
  const compactMeds = sleepOn && medRows > 1;
  const timerRows = 2 + (sleepOn ? 1 : 0) + (compactMeds ? 1 : medRows);
  const roomy = timerRows <= 3;
  // Roomy rows but with the extra diaper line under the tiles: a little less air so it still fits.
  const snug = roomy && sleepOn && settings.diapers_enabled !== false;
  const feedLine = !feed ? 'No feeds logged yet'
    : feed.status === 'ok' ? `Feed in ${fmtDur(feed.remainingMs)}`
    : feed.status === 'due' ? `Feed due · ${fmtDur(-feed.remainingMs)} ago`
    : `Feed overdue · ${fmtDur(-feed.remainingMs)}`;
  const feedClass = !feed || feed.status === 'ok' ? '' : feed.status === 'due' ? 'amber' : 'red';

  return (
    <div className={`screen today${roomy ? ' roomy' : ''}${snug ? ' snug' : ''}${freshness === 'checking' ? ' checking' : ''}`} aria-busy={freshness === 'checking'}>
      <div className="row">
        <h1 style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>{settings.baby_name} <span className="muted small" style={{ fontWeight: 500 }}>Day {ageDaysOnDay(dob, today)} · {age.days}d {age.hours}h old</span></h1>
        <div className="today-right">
          {tablet && dev.clockAfterMin > 0 && (
            <button type="button" className="clock-btn" onClick={(e) => { e.stopPropagation(); sleepNow(); }} aria-label="Show clock">Clock</button>
          )}
          <div className="stack" style={{ alignItems: 'flex-end', gap: 2 }}>
            {/* One slot: a status badge takes the clock's place, so the header never grows and nothing below shifts. */}
            {demo ? <span className="badge demo">Demo</span>
              : !online ? <span className="badge warn">offline{syncedAt ? ` · as of ${asOf(syncedAt, now)}` : ''}</span>
              : freshness === 'cached' && syncedAt ? <span className="badge">as of {asOf(syncedAt, now)}</span>
              : stuck || unsent ? <span className="badge warn">not sent yet…</span>
              : pending ? <span className="badge">syncing…</span>
              : <div className="mono muted">{fmtTime(now)}</div>}
          </div>
        </div>
      </div>

      <div className="col-glance">
      <div className="card timers hero">
        <button className="timer" onClick={() => openEditor('feed')}>
          <span className="ico t-feed"><Icon name="feed" /></span>
          <span className="grow">
            <span className={feedClass}>{feedLine}</span>
            <span className="sub">{feed ? `Last feed ${fmtTime(feed.lastAt)}${nightOn ? ` · ${feed.night ? 'night' : 'day'}, ${fmtDur(feed.intervalMin * 60_000)}` : ''}` : 'Tap to log the first feed'}</span>
          </span>
          {feed?.status === 'ok' && <span className="due">{fmtTime(feed.dueAt)}</span>}
        </button>
      </div>

      {sleepOn && (
        <div className="card timers hero">
          <button className="timer" onClick={() => openEditor('sleep', asleep ? { entry: asleep } : undefined)}>
            <span className="ico t-sleep"><Icon name="sleep" /></span>
            <span className="grow">
              {asleep ? <span className={stale ? 'amber' : ''}>{stale ? `Still asleep? ${ago(now - asleep.at)}` : `Asleep ${fmtDur(now - asleep.at)}`}</span>
                : woke ? <span>Awake {fmtDur(now - woke)}</span>
                : <span className="muted">No sleep logged yet</span>}
              <span className="sub">{asleep ? (stale ? 'Tap to fix the times' : `since ${fmtTime(asleep.at)} · ${asleep.night ? 'night' : 'nap'}${placeTrail(asleep) ? ` · ${placeTrail(asleep)}` : ''}`)
                : woke ? `woke ${fmtTime(woke)} · ${naps} ${naps === 1 ? 'nap' : 'naps'} today`
                : 'Tap Sleep when she falls asleep'}</span>
            </span>
          </button>
        </div>
      )}

      <div className="card timers hero">
        <button className="timer" onClick={() => openEditor('pump')}>
          <span className="ico t-pump"><Icon name="pump" /></span>
          <span className="grow">
            {!pump ? <span className="muted">No pumps logged yet</span>
              : pump.okAt === null ? <span>Pumped {ago(now - pump.lastAt)} ago</span>
              : <span className={pump.ok ? 'green' : ''}>{pump.ok ? 'Pump OK now' : `Pump in ${fmtDur(pump.remainingMs)}`}</span>}
            <span className="sub">{!pump ? 'Tap to log a pump' : `${pump.okAt === null ? fmtTime(pump.lastAt) : `Last pump ${fmtTime(pump.lastAt)}`} · ${s.pumps} today${s.pumped_ml ? ` · ${fmtMl(s.pumped_ml, false)}` : ''}`}</span>
          </span>
          {pump && pump.okAt !== null && !pump.ok && <span className="due">{fmtTime(pump.okAt)}</span>}
        </button>
      </div>

      {medsOn && compactMeds && (() => {
        // With sleep on, several med rows fold into one so Today keeps fitting: the next one up leads, the rest follow.
        const items = lastMode
          ? [...recent].sort((a, b) => b.lastAt - a.lastAt).map((d) => ({ med: d.med, head: `${medLabel(d.med)} ${ago(now - d.lastAt)} ago`, ok: false, pill: null as number | null, tail: `${medLabel(d.med)} ${fmtTime(d.lastAt)}` }))
          : [...(rot ? [{ med: rot.med, ok: rot.ok, okAt: rot.okAt, rem: rot.remainingMs }] : []), ...meds.map((m) => ({ med: m.med, ok: m.ok, okAt: m.okAt, rem: m.remainingMs }))]
            .sort((a, b) => (a.ok ? -1 : a.okAt ?? 0) - (b.ok ? -1 : b.okAt ?? 0))
            .map((m) => ({ med: m.med, head: m.ok ? `${medLabel(m.med)} OK now` : `${medLabel(m.med)} in ${fmtDur(m.rem)}`, ok: m.ok, pill: !m.ok && m.okAt ? m.okAt : null, tail: `${medLabel(m.med)} ${m.ok ? 'OK now' : m.okAt ? fmtTime(m.okAt) : ''}` }));
        const [first, ...rest] = items;
        return (
          <div className="card timers">
            <button className="timer" onClick={() => openEditor('mom_med', { preset: { med: first.med } })}>
              <span className="ico t-mom_med"><Icon name="mom_med" /></span>
              <span className="grow">
                <span className={first.ok ? 'green' : ''}>{first.head}</span>
                <span className="sub">{rest.map((r) => r.tail).join(' · ')}</span>
              </span>
              {first.pill && <span className="due">{fmtTime(first.pill)}</span>}
            </button>
          </div>
        );
      })()}
      {medsOn && !compactMeds && (
      <div className="card timers">
        {recent.map((d) => (
          <button key={d.med} className="timer" onClick={() => openEditor('mom_med', { preset: { med: d.med } })}>
            <span className="ico t-mom_med"><Icon name="mom_med" /></span>
            <span className="grow">
              <span>{medLabel(d.med)} {ago(now - d.lastAt)} ago</span>
              <span className="sub">{fmtTime(d.lastAt)}{d.dose ? ` · ${d.dose}` : ''}</span>
            </span>
          </button>
        ))}
        {lastMode && recent.length === 0 && (
          <button className="timer" onClick={() => openEditor('mom_med')}>
            <span className="ico t-mom_med"><Icon name="mom_med" /></span>
            <span className="grow">
              <span className="muted">No doses in the last 24 hours</span>
              <span className="sub">Tap to log one</span>
            </span>
          </button>
        )}
        {rot && (
          <button className="timer" onClick={() => openEditor('mom_med', { preset: { med: rot.med } })}>
            <span className="ico t-mom_med"><Icon name="mom_med" /></span>
            <span className="grow">
              <span className={rot.ok ? 'green' : ''}>{rot.ok ? `${medLabel(rot.med)} OK now` : `${medLabel(rot.med)} in ${fmtDur(rot.remainingMs)}`}</span>
              <span className="sub">Tylenol {rot.last.tylenol ? fmtTime(rot.last.tylenol) : '—'} · Ibuprofen {rot.last.motrin ? fmtTime(rot.last.motrin) : '—'}</span>
            </span>
            {!rot.ok && rot.okAt && <span className="due">{fmtTime(rot.okAt)}</span>}
          </button>
        )}
        {meds.map((m) => (
          <button key={m.med} className="timer" onClick={() => openEditor('mom_med', { preset: { med: m.med } })}>
            <span className="ico t-mom_med"><Icon name="mom_med" /></span>
            <span className="grow">
              <span className={m.ok ? 'green' : ''}>{m.ok ? `${medLabel(m.med)} OK now` : `${medLabel(m.med)} in ${fmtDur(m.remainingMs)}`}</span>
              <span className="sub">{m.lastAt ? `Last dose ${fmtTime(m.lastAt)}` : 'No dose logged yet'}</span>
            </span>
            {!m.ok && m.okAt && <span className="due">{fmtTime(m.okAt)}</span>}
          </button>
        ))}
        {!lastMode && !rot && meds.length === 0 && (
          <button className="timer" onClick={() => setTab('settings')}>
            <span className="ico t-mom_med"><Icon name="mom_med" /></span>
            <span className="grow">
              <span className="muted">Med countdowns off</span>
              <span className="sub">Enter dose intervals in Settings</span>
            </span>
            <span className="accent small">Set up ›</span>
          </button>
        )}
      </div>
      )}
      </div>

      <div className="col-stats">
      <div className="card compact sofar">
        <h3>Today so far</h3>
        <div className="stats">
          <div className="stat"><span className="v">{s.bottles}</span><span className="k">bottle feeds</span></div>
          <div className="stat"><span className="v">{volValue(s.bottle_ml)}</span><span className="k">bottle {volLabel()}</span></div>
          <div className="stat"><span className="v">{volValue(s.pumped_ml)}</span><span className="k">pumped {volLabel()}</span></div>
          {sleepOn && (<>
            <div className="stat"><span className="v">{fmtDur(sleptToday)}</span><span className="k">sleep today</span></div>
            <div className="stat"><span className="v">{naps}</span><span className="k">{naps === 1 ? 'nap' : 'naps'}</span></div>
            <div className="stat"><span className="v">{showNights ? nightFeeds(entries, lastCompletedNight(now, settings.night_sleep ?? DEFAULT_NIGHT_SLEEP), now, settings.night_sleep ?? DEFAULT_NIGHT_SLEEP).length : night && night.longestMs ? fmtDur(night.longestMs) : '—'}</span><span className="k">{showNights ? 'night feeds' : nightPick?.tonight ? 'tonight max' : 'last night max'}</span></div>
          </>)}
          {settings.diapers_enabled !== false && !sleepOn && (<>
            <div className="stat"><span className="v">{s.diapers}</span><span className="k">diapers</span></div>
            <div className="stat"><span className="v">{s.wet}</span><span className="k">wet</span></div>
            <div className="stat"><span className="v">{s.dirty}</span><span className="k">dirty{stool ? ' · ' : ''}{stool && <span className="swatch" style={{ background: stool.swatch, verticalAlign: 'middle' }} />}</span></div>
          </>)}
        </div>
        <div className="muted small ellipsis">Bottles: {s.bottle_ml > 0
          ? [s.formula_ml > 0 && `${fmtMl(s.formula_ml, false)} formula`, s.breastmilk_bottle_ml > 0 && `${fmtMl(s.breastmilk_bottle_ml, false)} breast milk`].filter(Boolean).join(' · ')
          : 'none today'}</div>
        <div className="muted small ellipsis">Breastfeeding: {s.breast > 0 ? `${s.breast} session${s.breast === 1 ? '' : 's'}${s.breast_min ? `, ${s.breast_min} min` : ''}` : 'none today'}</div>
        {settings.diapers_enabled !== false && sleepOn && <div className="muted small ellipsis">Diapers: {s.diapers ? <>{s.diapers} · {s.wet} wet · {s.dirty} dirty{stool && <> <span className="swatch" style={{ background: stool.swatch, verticalAlign: 'middle' }} /></>}</> : 'none today'}</div>}
      </div>

      <div className="duo">
        {showNights ? <NightsCard onOpen={() => { setSummaryMode('sleep'); setTab('summary'); }} /> : <div className="card compact pressable" onClick={() => (weights.length ? setTab('weight') : openWeightEditor())}>
          <h3>Weight</h3>
          {lastW ? (
            <>
              <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.1 }}>{fmtWeight(lastW.grams)} <span className="muted" style={{ fontSize: 15, fontWeight: 500 }}>{fmtShortDay(lastW.day)}</span></div>
              <div className="muted small">{lastW !== birthW ? `${fmtPct(pctChange(lastW.grams, birthW.grams))} from birth` : 'birth weight'}</div>
              {weights.length > 1 && <WeightChart weights={weights} width={150} height={30} compact />}
            </>
          ) : (
            <div className="muted small">Add the birth weight to start ›</div>
          )}
        </div>}
        <div className="card compact pressable" onClick={() => setTab('appointments')}>
          <h3>Next appt</h3>
          {nextAppt ? (
            <>
              <FitLine max={20} min={15} style={{ fontWeight: 700, lineHeight: 1.15 }}>{fmtWhen(nextAppt.at, now)}</FitLine>
              <div className="ellipsis" style={{ fontSize: 16, fontWeight: 600 }}>{nextAppt.location || nextAppt.title}</div>
              {nextAppt.location && <div className="small ellipsis" style={{ fontWeight: 600 }}>{nextAppt.title}</div>}
              {timerRows <= 2 && nextAppt.at - now < 24 * 3_600_000 && <div className="muted small ellipsis">{nextAppt.at > now ? `in ${fmtDur(nextAppt.at - now)}` : `started ${fmtDur(now - nextAppt.at)} ago`}</div>}
            </>
          ) : (
            <div className="muted small">None scheduled ›</div>
          )}
        </div>
      </div>
      </div>
      {clock && (() => {
        const [hm, ap] = fmtTime(now).split(' ');
        const [dx, dy] = DRIFT[Math.floor(now / 600_000) % DRIFT.length];
        const glance: { k: 'feed' | 'sleep' | 'pump' | 'mom_med'; head: string; cls?: string; sub: React.ReactNode; state?: 'asleep' | 'awake'; filled?: boolean }[] = [
          { k: 'feed', head: feedLine, cls: feedClass, sub: !feed ? '' : feed.status === 'ok' ? <><span className="next">Next {fmtTime(feed.dueAt)}</span> · last fed {fmtTime(feed.lastAt)}</> : `Last fed ${fmtTime(feed.lastAt)}` },
        ];
        if (sleepOn) glance.push(asleep
          ? stale
            ? { k: 'sleep', state: 'asleep', filled: true, head: `Still asleep? ${ago(now - asleep.at)}`, cls: 'amber', sub: `Asleep since ${fmtTime(asleep.at)} · tap to fix` }
            : { k: 'sleep', state: 'asleep', filled: true, head: `Asleep ${fmtDur(now - asleep.at)}`, sub: `Asleep since ${fmtTime(asleep.at)} · ${asleep.night ? 'night' : 'nap'}` }
          : woke ? { k: 'sleep', state: 'awake', head: `Awake ${fmtDur(now - woke)}`, sub: `Woke ${fmtTime(woke)}` }
          : { k: 'sleep', head: 'No sleep logged yet', cls: 'muted', sub: '' });
        glance.push(!pump ? { k: 'pump', head: 'No pumps logged yet', cls: 'muted', sub: '' }
          : pump.okAt === null ? { k: 'pump', head: `Pumped ${ago(now - pump.lastAt)} ago`, sub: `Last pump ${fmtTime(pump.lastAt)}${s.pumped_ml ? ` · ${fmtMl(s.pumped_ml, false)} today` : ''}` }
          : pump.ok ? { k: 'pump', head: 'Pump OK now', cls: 'green', sub: `Last pump ${fmtTime(pump.lastAt)}` }
          : { k: 'pump', head: `Pump in ${fmtDur(pump.remainingMs)}`, sub: <><span className="next">Next {fmtTime(pump.okAt)}</span> · last pump {fmtTime(pump.lastAt)}</> });
        if (medsOn) {
          if (lastMode) {
            const sorted = [...recent].sort((a, b) => b.lastAt - a.lastAt);
            if (sorted.length) {
              const [first, ...rest] = sorted;
              const tail = rest.map((r) => `${medLabel(r.med)} ${fmtTime(r.lastAt)}`).join(' · ');
              glance.push({
                k: 'mom_med',
                head: `${medLabel(first.med)} ${ago(now - first.lastAt)} ago`,
                sub: `Last dose ${fmtTime(first.lastAt)}${tail ? ` · ${tail}` : ''}`,
              });
            }
          } else {
            const items = [
              ...(rot ? [{ med: rot.med, ok: rot.ok, okAt: rot.okAt, rem: rot.remainingMs, lastSub: `Tylenol ${rot.last.tylenol ? fmtTime(rot.last.tylenol) : '—'} · Ibuprofen ${rot.last.motrin ? fmtTime(rot.last.motrin) : '—'}` }] : []),
              ...meds.map((x) => ({ med: x.med, ok: x.ok, okAt: x.okAt, rem: x.remainingMs, lastSub: x.lastAt ? `Last dose ${fmtTime(x.lastAt)}` : '' })),
            ].sort((a, b) => (a.ok ? -1 : a.okAt ?? 0) - (b.ok ? -1 : b.okAt ?? 0));
            if (items.length) {
              const [first, ...rest] = items;
              const tail = rest.map((r) => `${medLabel(r.med)} ${r.ok ? 'OK now' : r.okAt ? fmtTime(r.okAt) : ''}`).join(' · ');
              const sub = !first.ok && first.okAt
                ? <><span className="next">Next {fmtTime(first.okAt)}</span>{tail ? ` · ${tail}` : first.lastSub ? ` · ${first.lastSub}` : ''}</>
                : (tail || first.lastSub);
              glance.push({
                k: 'mom_med',
                head: first.ok ? `${medLabel(first.med)} OK now` : `${medLabel(first.med)} in ${fmtDur(first.rem)}`,
                cls: first.ok ? 'green' : '',
                sub,
              });
            }
          }
        }
        // Next appointment, only when it's today or tomorrow; within two hours it counts down.
        const ap0 = nextAppt && nextAppt.at > now ? nextAppt : null;
        const apDay = ap0 ? dayOf(ap0.at) : '';
        const apSoon = !!ap0 && ap0.at - now <= 2 * 3_600_000;
        const apWhen = !ap0 || apSoon ? '' : apDay === today ? 'Today' : apDay === dayOf(now + 86_400_000) ? 'Tomorrow' : '';
        // Only the title shortens with "…"; the time always shows.
        const apLine = !ap0 || (!apSoon && !apWhen) ? null : apSoon
          ? <><b>{ap0.title}</b><span className="post"> in {fmtDur(ap0.at - now)} · {fmtTime(ap0.at)}</span></>
          : <><span className="pre">{apWhen} · {fmtTime(ap0.at)} · </span><b>{ap0.title}</b></>;
        return (
          <div
            className={`clock-mode ${ember ? 'ember' : 'paper'}`}
            style={{ '--shift-x': `${dx}px`, '--shift-y': `${dy}px` } as CSSProperties}
            onClick={(e) => { e.stopPropagation(); e.preventDefault(); wake(); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') { e.preventDefault(); wake(); } }}
            role="button"
            tabIndex={0}
            aria-label="Show Today"
          >
            <div className="clock-left">
              <div className="clock-time">{hm}<small>{ap}</small></div>
              <div className="clock-date">{fmtLongDate(now)}</div>
              {apLine && <div className="clock-appt"><Icon name="appointments" />{apLine}</div>}
            </div>
            <div className="clock-glance">
              {glance.map((g) => (
                <div key={g.k} className={`clock-item${g.state ? ` ${g.state}` : ''}`}>
                  <span className={`ico t-${g.k}`}><Icon name={g.k} filled={g.filled} /></span>
                  <div><b className={g.cls}>{g.head}</b>{g.sub && <i>{g.sub}</i>}</div>
                </div>
              ))}
            </div>
            <div className="clock-name">{settings.baby_name}{!Number.isNaN(dob) ? ` · Day ${ageDaysOnDay(dob, today)}` : ''}</div>
            {(() => {
              // How sure this screen is that it shows the latest: refreshed every minute by the watchdog.
              const last = confirmedAt ?? syncedAt;
              const at = last ? ` · last updated ${fmtTime(last)}` : '';
              // Outgoing first: "Up to date" must never show while a change made here hasn't reached the server.
              const [cls, text] = !online ? ['warn', `Offline${at}`]
                : unsent || stuck ? ['warn', 'Not sent yet · reconnecting']
                : behind || !confirmedAt || now - confirmedAt > 3 * 60_000 ? ['warn', `Catching up${at}`]
                : ['', `Up to date · ${fmtTime(confirmedAt)}`];
              return <div className={`clock-sync ${cls}`}>{text}</div>;
            })()}
          </div>
        );
      })()}
    </div>
  );
}
