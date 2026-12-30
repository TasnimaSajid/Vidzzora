import { useEffect, type RefObject } from 'react';

/**
 * A light that sits over the current item of a menu and slides to whichever item the pointer or the keyboard is on,
 * then back (or, with `follow` off, moves only when the current item changes). The menu gets the item's left edge and width as --lx and --lw; the light itself is drawn in CSS.
 * The pattern is the Limelight Nav from the 21st.dev component library, written here in plain CSS.
 */
export function useLimelight(
  ref: RefObject<HTMLElement | null>,
  /** Anything that changes when the current item does, so the light is placed again. */
  current: string,
  { item = 'a', on = '.active', follow = true }: { item?: string; on?: string; follow?: boolean } = {},
) {
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const place = (el: HTMLElement | null) => {
      if (!el) return nav.style.setProperty('--lo', '0');
      nav.style.setProperty('--lx', `${el.offsetLeft}px`);
      nav.style.setProperty('--lw', `${el.offsetWidth}px`);
      nav.style.setProperty('--lo', '1');
    };
    const home = () => place(nav.querySelector<HTMLElement>(`${item}${on}`));
    const onOver = (e: Event) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(item) : null;
      if (el && nav.contains(el)) place(el);
    };
    // The active class is set by the router after this effect, so the first placement waits one frame.
    // The light does not slide in from the corner on arrival: it moves only once it has a place.
    const id = requestAnimationFrame(() => {
      home();
      requestAnimationFrame(() => nav.setAttribute('data-lit', ''));
    });
    const ro = new ResizeObserver(home);
    ro.observe(nav);
    if (follow) {
      nav.addEventListener('pointerover', onOver);
      nav.addEventListener('focusin', onOver);
      nav.addEventListener('pointerleave', home);
      nav.addEventListener('focusout', home);
    }
    return () => {
      cancelAnimationFrame(id);
      ro.disconnect();
      nav.removeEventListener('pointerover', onOver);
      nav.removeEventListener('focusin', onOver);
      nav.removeEventListener('pointerleave', home);
      nav.removeEventListener('focusout', home);
    };
  }, [ref, current, item, on, follow]);
}
