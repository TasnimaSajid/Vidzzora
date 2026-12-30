import { useEffect } from 'react';

/**
 * Cards light up under the pointer. Any element with the class `spot` gets the pointer's place inside it as two CSS
 * variables, --mx and --my, and a `.spot-light` child draws the light there. One listener serves the whole app.
 * The pattern is the Spotlight Card from the 21st.dev component library, written here in plain CSS.
 */
export function useSpotlight() {
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !(e.target instanceof Element)) return;
      const el = e.target.closest<HTMLElement>('.spot');
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`);
      el.style.setProperty('--my', `${e.clientY - r.top}px`);
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    return () => document.removeEventListener('pointermove', onMove);
  }, []);
}
