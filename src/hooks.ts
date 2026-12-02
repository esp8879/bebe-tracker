import { useEffect, useState } from 'react';

/** Re-render every `everyMs` so timers and "ago" labels stay fresh. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    const onVis = () => { if (document.visibilityState === 'visible') setNow(Date.now()); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [everyMs]);
  return now;
}

/** Tick on each minute boundary while `active` is true, so Clock mode stays aligned with the system clock. */
export function useMinuteNow(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    let id: ReturnType<typeof setTimeout>;
    const arm = () => {
      const t = Date.now();
      setNow(t);
      id = setTimeout(arm, 60_000 - (t % 60_000) + 50);
    };
    arm();
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(id);
        arm();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearTimeout(id); document.removeEventListener('visibilitychange', onVis); };
  }, [active]);
  return now;
}
