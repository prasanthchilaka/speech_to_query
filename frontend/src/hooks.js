import { useEffect, useState } from 'react';

// Re-renders every `ms` (used for "updated 2 min ago").
export function useTicker(ms = 30000) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
  return n;
}

// Scrollbars stay hidden and only fade in while something is being scrolled.
// Adds `is-scrolling` to whichever element scrolls (page, table, code box) and
// removes it shortly after scrolling stops. See the "scrollbars" block in styles.css.
export function useAutoHideScrollbars(hideAfterMs = 900) {
  useEffect(() => {
    const timers = new WeakMap();
    const onScroll = (e) => {
      const el = e.target === document || e.target === window ? document.documentElement : e.target;
      if (!(el instanceof Element)) return;
      if (!timers.has(el)) el.classList.add('is-scrolling');
      clearTimeout(timers.get(el));
      timers.set(el, setTimeout(() => {
        el.classList.remove('is-scrolling');
        timers.delete(el);
      }, hideAfterMs));
    };
    // capture: true catches scrolls of every inner element too; passive keeps scrolling smooth.
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, [hideAfterMs]);
}
