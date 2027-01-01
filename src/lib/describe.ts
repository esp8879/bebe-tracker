import { type Entry, feedKindLabel, medLabel, label } from '../types';
import { fmtMl } from './units';
import { fmtDur, fmtTime } from './time';
import { SLEEP_HOW_LABEL } from '../types';

export function describeEntry(e: Entry): { head: string; sub?: string } {
  switch (e.type) {
    case 'feed': {
      if (e.kind === 'breast') {
        const sub = [
          e.top_up ? 'top-up' : '',
          e.side ? (e.side === 'both' ? 'both sides' : e.side) : '',
          e.latch_quality ? `latch ${e.latch_quality}` : '',
        ].filter(Boolean).join(' · ') || undefined;
        return { head: `Breast${e.duration_min != null ? ` · ${e.duration_min} min` : ''}`, sub };
      }
      return { head: `${feedKindLabel(e.kind)} · ${fmtMl(e.volume_ml)}`, ...(e.top_up ? { sub: 'top-up' } : {}) };
    }
    case 'diaper': {
      const head = e.wet && e.dirty ? 'Wet + dirty' : e.wet ? 'Wet' : e.dirty ? 'Dirty' : 'Diaper';
      const sub = e.dirty
        ? [e.stool_color ? label(e.stool_color).toLowerCase() : '', e.stool_amount ?? ''].filter(Boolean).join(' · ') || undefined
        : undefined;
      return { head, sub };
    }
    case 'pump': {
      const vol = e.volume_ml ?? ((e.left_ml ?? 0) + (e.right_ml ?? 0) || undefined);
      const head = vol != null ? `Pump · ${fmtMl(vol)}` : 'Pump';
      const sub = e.duration_min != null ? `${e.duration_min} min` : undefined;
      return { head, sub };
    }
    case 'mom_med':
      return { head: medLabel(e.med), sub: e.dose_text || undefined };
    case 'sleep': {
      const head = `${e.night ? 'Night sleep' : 'Nap'} · ${e.end_at != null ? fmtDur(e.end_at - e.at) : 'asleep now'}`;
      const sub = [
        e.end_at != null ? `woke ${fmtTime(e.end_at)}` : '',
        e.places?.length ? e.places.map((p) => p.place).join(' → ') : '',
        e.how?.length ? e.how.map((h) => SLEEP_HOW_LABEL[h] ?? h).join(', ') : '',
      ].filter(Boolean).join(' · ') || undefined;
      return { head, sub };
    }
  }
}

export function describe(e: Entry): string {
  const { head, sub } = describeEntry(e);
  return sub ? `${head} · ${sub}` : head;
}
