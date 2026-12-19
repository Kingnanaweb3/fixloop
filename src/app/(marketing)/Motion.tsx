'use client';

import { useEffect } from 'react';

/**
 * Reveals sections as they come into view and drifts the floating objects on
 * scroll. Reversible, so scrolling back up replays it. Does nothing at all if
 * the reader has asked for reduced motion.
 */
export default function Motion(): null {
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const items = Array.from(document.querySelectorAll<HTMLElement>('[data-rv]'));

    if (reduced) {
      for (const el of items) el.classList.add('in');
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) e.target.classList.toggle('in', e.isIntersecting);
      },
      { rootMargin: '-8% 0px -12% 0px' },
    );
    for (const el of items) io.observe(el);

    const floats = Array.from(document.querySelectorAll<HTMLElement>('.m-float'));
    let frame = 0;
    const onScroll = (): void => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        for (const el of floats) {
          const rate = Number(el.dataset.p ?? '0.1');
          el.style.setProperty('--y', `${(y * rate).toFixed(1)}px`);
        }
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return null;
}
