import { useEffect, type CSSProperties } from 'react';
import { useStore } from '../data/store';
import { useUI } from '../ui';
import { useNav } from '../App';
import { useMinuteNow, useNow } from '../hooks';
import { dayOf, parseNYLocal, ageAt, ageDaysOnDay, fmtAge, fmtTime, fmtDur, fmtWhen, fmtShortDay, fmtLongDate } from '../lib/time';
import { useDevice, useIdleClock, useMedia, TABLET_LANDSCAPE } from '../device';
import { isNightAt, nextFeedDue, medTimer, rotationNext, pumpTimer, recentDoses, ROTATION_MEDS } from '../lib/timers';
import { bottleAvgOverDays, summaryForDay } from '../lib/summary';
import { MEDS, STOOL_COLORS, medLabel, allMeds, type Med } from '../types';
import { volValue, volLabel, fmtMl, fmtWeight, fmtPct, pctChange } from '../lib/units';
import { WeightChart } from '../components/WeightChart';
import { NightsCard } from '../components/SleepDiary';
import { placeTrail, openSleep, lastWake, napsOnDay, loggedNights, isSleepStale, todaySleepTile, nightsBack, DEFAULT_NIGHT_SLEEP, nextSleepTarget, sleepWakeTarget } from '../lib/sleep';
import { Icon } from '../components/Icon';

/** "2:04 PM", or "Mon 2:04 PM" when the saved data is from another day. */
const asOf = (t: number, now: number) => (dayOf(t) === dayOf(now) ? fmtTime(t) : fmtWhen(t, now));

/** Subtle burn-in pixel drift for always-on Clock mode, stepping every 10 minutes. */
const DRIFT: [number, number][] = [[0, 0], [4, 2], [6, -2], [2, -4], [-4, -3], [-6, 1], [-3, 4], [1, 3]];

export function Today() {
  const { entries, settings, pending, stuck, online, appointments, weights, demo, freshness, syncedAt, confirmedAt, behind, unsent } = useStore();
  const { openEditor, openWeightEditor } = useUI();
  const { setTab, setSummaryMode, setCareMode } = useNav();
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
  const sleepOn = settings.sleep_enabled !== false;
  const sleepWin = settings.night_sleep ?? DEFAULT_NIGHT_SLEEP;
  const feed = nextFeedDue(entries, settings.feed_interval_min, now, settings.night_feeds, {
    schedule: settings.feed_schedule,
    nightSleep: sleepWin,
    sleepEnabled: sleepOn,
  });
  const nightOn = !settings.feed_schedule?.enabled && !!(settings.night_feeds?.enabled && settings.night_feeds.interval_min);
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
  const asleep = sleepOn ? openSleep(entries) : null;
  const woke = sleepOn && !asleep ? lastWake(entries) : null;
  const naps = sleepOn ? napsOnDay(entries, today) : 0;
  const stale = !!asleep && isSleepStale(asleep, now);
  const sleepTarget = sleepOn ? nextSleepTarget(entries, today, now, settings.wake_windows, sleepWin) : null;
  const wakeTarget = sleepOn && asleep ? sleepWakeTarget(entries, asleep, settings.wake_windows, sleepWin) : null;
  // Once a few nights are logged, the Nights chart takes the weight card's place (weight is on its own tab).
  const showNights = sleepOn && loggedNights(entries, now, 14) >= 3;
  const stool = s.last_stool ? STOOL_COLORS.find((c) => c.value === s.last_stool) : undefined;
  const lastW = weights[weights.length - 1];
  const birthW = weights[0];
  const nextAppt = appointments.filter((a) => !a.deleted_at && a.at >= now - 2 * 3_600_000).sort((a, b) => a.at - b.at)[0];
  const last7Days = nightsBack(today, 8).slice(1);
  const bottle7d = bottleAvgOverDays(entries, last7Days);
  const avgBottleMl = s.bottles > 0 ? Math.round(s.bottle_ml / s.bottles) : 0;
  const sleepTile = sleepOn ? todaySleepTile(entries, today, now, sleepWin) : null;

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
  const calmNightFeed = !!asleep?.night && !!feed && (feed.status !== 'ok' || !!feed.schedule);
  const feedLine = !feed ? 'No feeds logged yet'
    : calmNightFeed || feed.status === 'done' || feed.status === 'overnight' ? `Last feed ${ago(now - feed.lastAt)} ago`
    : feed.schedule?.phase === 'first' || feed.morningWakeAt ? 'Feed due'
    : feed.status === 'ok' ? `Feed in ${fmtDur(feed.remainingMs)}`
    : feed.status === 'due' ? `Feed due · ${fmtDur(-feed.remainingMs)} ago`
    : `Feed overdue · ${fmtDur(-feed.remainingMs)}`;
  const feedSub = !feed ? 'Tap to log the first feed'
    : calmNightFeed ? `${fmtTime(feed.lastAt)} · night sleep`
    : feed.schedule ? (
      feed.schedule.phase === 'overnight' ? `${fmtTime(feed.lastAt)} · overnight`
      : feed.schedule.phase === 'done' ? `${fmtTime(feed.lastAt)} · ${feed.schedule.done} of ${feed.schedule.total} today`
      : feed.schedule.phase === 'first' ? `${feed.schedule.wakeAt ? `Woke ${fmtTime(feed.schedule.wakeAt)}` : `Last feed ${fmtTime(feed.lastAt)}`} · 0 of ${feed.schedule.total} today`
      : `Last feed ${fmtTime(feed.lastAt)} · ${feed.schedule.done} of ${feed.schedule.total}${feed.schedule.clamped ? ' · min gap' : ' today'}`
    )
    : feed.morningWakeAt ? `Woke ${fmtTime(feed.morningWakeAt)} · last feed ${fmtTime(feed.lastAt)}`
    : `Last feed ${fmtTime(feed.lastAt)}${nightOn ? ` · ${feed.night ? 'night' : 'day'}, ${fmtDur(feed.intervalMin * 60_000)}` : ''}`;
  const feedClass = !feed || feed.status === 'ok' || feed.status === 'done' || feed.status === 'overnight' || calmNightFeed
    ? '' : feed.status === 'due' ? 'amber' : 'red';
  const ageLabel = fmtAge(dob, now);
  const headerAge = !ageLabel ? '' : age.days < 14 ? `Day ${ageDaysOnDay(dob, today)} · ${ageLabel}` : ageLabel;

  const bottleSub = s.formula_ml > 0 && s.breastmilk_bottle_ml > 0
    ? `${volValue(s.formula_ml)} f · ${volValue(s.breastmilk_bottle_ml)} bm`
    : s.formula_ml > 0 ? 'formula'
    : s.breastmilk_bottle_ml > 0 ? 'breast milk'
    : `bottle ${volLabel()}`;

  return (
    <div className={`screen today${roomy ? ' roomy' : ''}${snug ? ' snug' : ''}${freshness === 'checking' ? ' checking' : ''}`} aria-busy={freshness === 'checking'}>
      <div className="row">
        <h1 style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>{settings.baby_name}{headerAge && <span className="muted small" style={{ fontWeight: 500 }}>{headerAge}</span>}</h1>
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
        <button className="timer hero" onClick={() => openEditor('feed')}>
          <span className="ico t-feed"><Icon name="feed" /></span>
          <span className="grow">
            <span className={feedClass}>{feedLine}</span>
            <span className="sub">{feedSub}</span>
          </span>
          {feed?.status === 'ok' && !calmNightFeed ? <span className="due">{fmtTime(feed.dueAt)}</span> : <span className="row-act">+ Feed</span>}
        </button>

        {sleepOn && (
          <button className={`timer hero${asleep ? ' asleep' : woke ? ' awake' : ''}`} onClick={() => openEditor('sleep', asleep ? { entry: asleep } : undefined)}>
            <span className="ico t-sleep"><Icon name="sleep" filled={!!asleep} /></span>
            <span className="grow">
              {asleep ? <span className={stale ? 'amber' : ''}>{stale ? `Still asleep? ${ago(now - asleep.at)}` : `Asleep ${fmtDur(now - asleep.at)}`}</span>
                : woke ? <span className={sleepTarget?.past ? 'amber' : ''}>Awake {fmtDur(now - woke)}</span>
                : <span className="muted">No sleep logged yet</span>}
              <span className="sub">{asleep ? (stale ? 'Tap to fix the times' : wakeTarget ? `Since ${fmtTime(asleep.at)} · wake ~${fmtTime(wakeTarget.targetAt)}${placeTrail(asleep) ? ` · ${placeTrail(asleep)}` : ''}` : `Since ${fmtTime(asleep.at)} · ${asleep.night ? 'night' : 'nap'}${placeTrail(asleep) ? ` · ${placeTrail(asleep)}` : ''}`)
                : woke ? (sleepTarget ? (sleepTarget.windDown ? `Woke ${fmtTime(woke)} · ${sleepTarget.label} ~${fmtTime(sleepTarget.targetAt)}` : `Woke ${fmtTime(woke)} · ${sleepTarget.label}`) : `Woke ${fmtTime(woke)} · ${naps} ${naps === 1 ? 'nap' : 'naps'} today`)
                : 'Tap Sleep when she falls asleep'}</span>
            </span>
            {!asleep && sleepTarget && !sleepTarget.windDown
              ? <span className="due">{fmtTime(sleepTarget.targetAt)}</span>
              : <span className={`row-act${asleep ? ' sleep-act' : ''}`}>{asleep ? 'Woke up' : '+ Sleep'}</span>}
          </button>
        )}

        <button className="timer hero" onClick={() => openEditor('pump')}>
          <span className="ico t-pump"><Icon name="pump" /></span>
          <span className="grow">
            {!pump ? <span className="muted">No pumps logged yet</span>
              : pump.okAt === null ? <span>Pumped {ago(now - pump.lastAt)} ago</span>
              : <span className={pump.ok ? 'green' : ''}>{pump.ok ? 'Pump OK now' : `Pump in ${fmtDur(pump.remainingMs)}`}</span>}
            <span className="sub">{!pump ? 'Tap to log a pump' : `${pump.okAt === null ? fmtTime(pump.lastAt) : `Last pump ${fmtTime(pump.lastAt)}`} · ${s.pumps} today${s.pumped_ml ? ` · ${fmtMl(s.pumped_ml, false)}` : ''}`}</span>
          </span>
          {pump && pump.okAt !== null && !pump.ok ? <span className="due">{fmtTime(pump.okAt)}</span> : <span className="row-act">+ Pump</span>}
        </button>

        {medsOn && compactMeds && (() => {
          // With sleep on, several med rows fold into one so Today keeps fitting: the next one up leads, the rest follow.
          const items = lastMode
            ? [...recent].sort((a, b) => b.lastAt - a.lastAt).map((d) => ({ med: d.med, head: `${medLabel(d.med)} ${ago(now - d.lastAt)} ago`, ok: false, pill: null as number | null, tail: `${medLabel(d.med)} ${fmtTime(d.lastAt)}` }))
            : [...(rot ? [{ med: rot.med, ok: rot.ok, okAt: rot.okAt, rem: rot.remainingMs }] : []), ...meds.map((m) => ({ med: m.med, ok: m.ok, okAt: m.okAt, rem: m.remainingMs }))]
              .sort((a, b) => (a.ok ? -1 : a.okAt ?? 0) - (b.ok ? -1 : b.okAt ?? 0))
              .map((m) => ({ med: m.med, head: m.ok ? `${medLabel(m.med)} OK now` : `${medLabel(m.med)} in ${fmtDur(m.rem)}`, ok: m.ok, pill: !m.ok && m.okAt ? m.okAt : null, tail: `${medLabel(m.med)} ${m.ok ? 'OK now' : m.okAt ? fmtTime(m.okAt) : ''}` }));
          const [first, ...rest] = items;
          return (
            <button className="timer" onClick={() => openEditor('mom_med', { preset: { med: first.med } })}>
              <span className="ico t-mom_med"><Icon name="mom_med" /></span>
              <span className="grow">
                <span className={first.ok ? 'green' : ''}>{first.head}</span>
                <span className="sub">{rest.map((r) => r.tail).join(' · ')}</span>
              </span>
              {first.pill ? <span className="due">{fmtTime(first.pill)}</span> : <span className="row-act">+ Med</span>}
            </button>
          );
        })()}
        {medsOn && !compactMeds && (<>
          {recent.map((d) => (
            <button key={d.med} className="timer" onClick={() => openEditor('mom_med', { preset: { med: d.med } })}>
              <span className="ico t-mom_med"><Icon name="mom_med" /></span>
              <span className="grow">
                <span>{medLabel(d.med)} {ago(now - d.lastAt)} ago</span>
                <span className="sub">{fmtTime(d.lastAt)}{d.dose ? ` · ${d.dose}` : ''}</span>
              </span>
              <span className="row-act">+ Med</span>
            </button>
          ))}
          {lastMode && recent.length === 0 && (
            <button className="timer" onClick={() => openEditor('mom_med')}>
              <span className="ico t-mom_med"><Icon name="mom_med" /></span>
              <span className="grow">
                <span className="muted">No doses in the last 24 hours</span>
                <span className="sub">Tap to log one</span>
              </span>
              <span className="row-act">+ Med</span>
            </button>
          )}
          {rot && (
            <button className="timer" onClick={() => openEditor('mom_med', { preset: { med: rot.med } })}>
              <span className="ico t-mom_med"><Icon name="mom_med" /></span>
              <span className="grow">
                <span className={rot.ok ? 'green' : ''}>{rot.ok ? `${medLabel(rot.med)} OK now` : `${medLabel(rot.med)} in ${fmtDur(rot.remainingMs)}`}</span>
                <span className="sub">Tylenol {rot.last.tylenol ? fmtTime(rot.last.tylenol) : '—'} · Ibuprofen {rot.last.motrin ? fmtTime(rot.last.motrin) : '—'}</span>
              </span>
              {!rot.ok && rot.okAt ? <span className="due">{fmtTime(rot.okAt)}</span> : <span className="row-act">+ Med</span>}
            </button>
          )}
          {meds.map((m) => (
            <button key={m.med} className="timer" onClick={() => openEditor('mom_med', { preset: { med: m.med } })}>
              <span className="ico t-mom_med"><Icon name="mom_med" /></span>
              <span className="grow">
                <span className={m.ok ? 'green' : ''}>{m.ok ? `${medLabel(m.med)} OK now` : `${medLabel(m.med)} in ${fmtDur(m.remainingMs)}`}</span>
                <span className="sub">{m.lastAt ? `Last dose ${fmtTime(m.lastAt)}` : 'No dose logged yet'}</span>
              </span>
              {!m.ok && m.okAt ? <span className="due">{fmtTime(m.okAt)}</span> : <span className="row-act">+ Med</span>}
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
        </>)}
      </div>

      <div className="col-stats">
        <div className="today-sec sofar">
          <div className="sec-head">
            <h3>Today so far</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {bottle7d.days >= 2 && <span className="faint small mono">7d avg {fmtMl(bottle7d.mlPerDay, false)}</span>}
              {settings.diapers_enabled !== false && !sleepOn && (
                <button type="button" className="row-act" onClick={() => openEditor('diaper')}>+ Diaper</button>
              )}
            </div>
          </div>
          <div className="stats">
            <div className="stat"><span className="v">{s.bottles}</span><span className="k">bottles</span></div>
            <div className="stat"><span className="v">{volValue(s.bottle_ml)} <small>{volLabel()}</small></span><span className="k">{bottleSub}</span></div>
            <div className="stat"><span className="v">{volValue(s.pumped_ml)} <small>{volLabel()}</small></span><span className="k">pumped</span></div>
            {sleepTile && (<>
              <div className="stat"><span className="v">{fmtDur(sleepTile.ms)}</span><span className="k">{sleepTile.label}</span></div>
              <div className="stat"><span className="v">{naps}</span><span className="k">{naps === 1 ? 'nap' : 'naps'}</span></div>
              <div className="stat"><span className="v">{avgBottleMl ? <>{volValue(avgBottleMl)} <small>{volLabel()}</small></> : '—'}</span><span className="k">avg / bottle</span></div>
            </>)}
            {settings.diapers_enabled !== false && !sleepOn && (<>
              <div className="stat"><span className="v">{s.diapers}</span><span className="k">diapers</span></div>
              <div className="stat"><span className="v">{s.wet}</span><span className="k">wet</span></div>
              <div className="stat"><span className="v">{s.dirty}</span><span className="k">dirty{stool ? ' · ' : ''}{stool && <span className="swatch" style={{ background: stool.swatch, verticalAlign: 'middle' }} />}</span></div>
            </>)}
          </div>
          {s.breast > 0 && (
            <div className="muted small ellipsis">Breastfeeding: {s.breast} session{s.breast === 1 ? '' : 's'}{s.breast_min ? `, ${s.breast_min} min` : ''}</div>
          )}
          {settings.diapers_enabled !== false && sleepOn && (
            <div className="row diaper-row">
              <div className="muted small ellipsis">Diapers: {s.diapers ? <>{s.diapers} · {s.wet} wet · {s.dirty} dirty{stool && <> <span className="swatch" style={{ background: stool.swatch, verticalAlign: 'middle' }} /></>}</> : 'none today'}</div>
              <button type="button" className="row-act" onClick={() => openEditor('diaper')}>+ Diaper</button>
            </div>
          )}
        </div>

        {showNights ? <NightsCard onOpen={() => { setSummaryMode('sleep'); setTab('summary'); }} /> : (
          <div className="today-sec pressable weight-sec" onClick={() => { if (weights.length) { setCareMode('weight'); setTab('care'); } else openWeightEditor(); }}>
            <div className="sec-head"><h3>Weight</h3><span className="faint small">{weights.length ? 'Chart ›' : 'Add ›'}</span></div>
            {lastW ? (
              <div className="row">
                <div>
                  <div className="weight-val">{fmtWeight(lastW.grams)} <span className="muted small" style={{ fontWeight: 500 }}>{fmtShortDay(lastW.day)}</span></div>
                  <div className="muted small">{lastW !== birthW ? `${fmtPct(pctChange(lastW.grams, birthW.grams))} from birth` : 'birth weight'}</div>
                </div>
                {weights.length > 1 && <div style={{ width: 130, flexShrink: 0 }}><WeightChart weights={weights} width={130} height={32} compact /></div>}
              </div>
            ) : (
              <div className="muted small">Add the birth weight to start ›</div>
            )}
          </div>
        )}

        <div className="today-sec pressable appt-sec" onClick={() => { setCareMode('appointments'); setTab('care'); }}>
          <h3>Next appointment</h3>
          {nextAppt ? (
            <div className="appt-line">
              <div className="ellipsis">
                <b>{fmtWhen(nextAppt.at, now)}</b>
                <span className="muted"> · {nextAppt.location || nextAppt.title}</span>
              </div>
              {nextAppt.location && <span className="muted small" style={{ flexShrink: 0 }}>{nextAppt.title}</span>}
            </div>
          ) : (
            <div className="muted small">None scheduled ›</div>
          )}
        </div>
      </div>
      {clock && (() => {
        const [hm, ap] = fmtTime(now).split(' ');
        const [dx, dy] = DRIFT[Math.floor(now / 600_000) % DRIFT.length];
        const clockFeedSub = !feed ? ''
          : calmNightFeed ? `${fmtTime(feed.lastAt)} · night sleep`
          : feed.schedule ? (
            feed.schedule.phase === 'overnight' ? `${fmtTime(feed.lastAt)} · overnight`
            : feed.schedule.phase === 'done' ? `${fmtTime(feed.lastAt)} · ${feed.schedule.done} of ${feed.schedule.total} today`
            : feed.schedule.phase === 'first' ? `${feed.schedule.wakeAt ? `Woke ${fmtTime(feed.schedule.wakeAt)}` : `Last fed ${fmtTime(feed.lastAt)}`} · 0 of ${feed.schedule.total} today`
            : feed.status === 'ok' ? <><span className="next">Next {fmtTime(feed.dueAt)}</span> · {feed.schedule.done} of {feed.schedule.total}{feed.schedule.clamped ? ' · min gap' : ' today'}</>
            : `Last fed ${fmtTime(feed.lastAt)} · ${feed.schedule.done} of ${feed.schedule.total}${feed.schedule.clamped ? ' · min gap' : ' today'}`
          )
          : feed.morningWakeAt ? `Woke ${fmtTime(feed.morningWakeAt)} · last fed ${fmtTime(feed.lastAt)}`
          : feed.status === 'ok' ? <><span className="next">Next {fmtTime(feed.dueAt)}</span> · last fed {fmtTime(feed.lastAt)}</>
          : `Last fed ${fmtTime(feed.lastAt)}`;
        const glance: { k: 'feed' | 'sleep' | 'pump' | 'mom_med'; head: string; cls?: string; sub: React.ReactNode; state?: 'asleep' | 'awake'; filled?: boolean }[] = [
          { k: 'feed', head: feedLine, cls: feedClass, sub: clockFeedSub },
        ];
        if (sleepOn) glance.push(asleep
          ? stale
            ? { k: 'sleep', state: 'asleep', filled: true, head: `Still asleep? ${ago(now - asleep.at)}`, cls: 'amber', sub: `Asleep since ${fmtTime(asleep.at)} · tap to fix` }
            : wakeTarget
              ? { k: 'sleep', state: 'asleep', filled: true, head: `Asleep ${fmtDur(now - asleep.at)}`, sub: <><span className="next">Wake ~{fmtTime(wakeTarget.targetAt)}</span> · since {fmtTime(asleep.at)}</> }
              : { k: 'sleep', state: 'asleep', filled: true, head: `Asleep ${fmtDur(now - asleep.at)}`, sub: `Asleep since ${fmtTime(asleep.at)} · ${asleep.night ? 'night' : 'nap'}` }
          : woke ? (sleepTarget
            ? { k: 'sleep', state: 'awake', head: `Awake ${fmtDur(now - woke)}`, cls: sleepTarget.past ? 'amber' : '', sub: <><span className="next">{sleepTarget.label} ~{fmtTime(sleepTarget.targetAt)}</span> · woke {fmtTime(woke)}</> }
            : { k: 'sleep', state: 'awake', head: `Awake ${fmtDur(now - woke)}`, sub: `Woke ${fmtTime(woke)}` })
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
            <div className="clock-name">{settings.baby_name}{ageLabel ? ` · ${ageLabel}` : ''}</div>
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
