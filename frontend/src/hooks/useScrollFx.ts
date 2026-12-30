import { useEffect, useRef, type RefObject } from 'react';

/* One scroll loop for the whole landing page (motion audit, 21 Dec 2026). Each registered element gets a CSS variable
   from 0 to 1 that says how far the page has scrolled through it, and the CSS turns that into movement. Nothing ever
   moves the page itself: the scroll stays the browser's own, so this only reads it.
   Modes:
   - leave: 0 when the element's top is at the top of the window, 1 when its bottom gets there (a hero scrolling away).
   - enter: 0 when the element's top reaches the bottom of the window, 1 when it is a third of the way up.
   - pin:   0 when a tall section's top reaches the top of the window, 1 when its bottom reaches the bottom (sticky).
   With reduced motion the variable is never set, so the CSS shows the resting (0 or finished) state. */

type Mode = 'leave' | 'enter' | 'pin';
type Item = { el: HTMLElement; mode: Mode; name: string; once: boolean; max: number; last: number; on?: (p: number) => void };

const items = new Set<Item>();
let raf = 0;

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function measure(it: Item, vh: number) {
  const r = it.el.getBoundingClientRect();
  let p: number;
  if (it.mode === 'leave') p = -r.top / Math.max(1, r.height);
  else if (it.mode === 'enter') p = (vh - r.top) / (vh * (2 / 3));
  else p = -r.top / Math.max(1, r.height - vh);
  p = Math.min(1, Math.max(0, p));
  if (it.once) p = it.max = Math.max(it.max, p);
  if (Math.abs(p - it.last) > 0.0005) {
    it.last = p;
    it.el.style.setProperty(it.name, p.toFixed(4));
    it.on?.(p);
  }
}

function frame() {
  raf = 0;
  const vh = window.innerHeight;
  items.forEach((it) => measure(it, vh));
}
function kick() {
  if (!raf) raf = requestAnimationFrame(frame);
}

export function useScrollFx(ref: RefObject<HTMLElement | null>, mode: Mode, opts: { name?: string; once?: boolean; onChange?: (p: number) => void } = {}) {
  const { name = '--p', once = false, onChange } = opts;
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion()) return;
    const it: Item = { el, mode, name, once, max: 0, last: -1, on: (p) => cb.current?.(p) };
    items.add(it);
    if (items.size === 1) {
      window.addEventListener('scroll', kick, { passive: true });
      window.addEventListener('resize', kick);
    }
    kick();
    return () => {
      items.delete(it);
      el.style.removeProperty(name);
      if (items.size === 0) {
        window.removeEventListener('scroll', kick);
        window.removeEventListener('resize', kick);
      }
    };
  }, [ref, mode, name, once]);
}

/** Cursor depth for a frame: --mx and --my from -1 to 1, eased toward the pointer. Mouse and trackpad only. */
export function useCursorDepth(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion() || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    let tx = 0;
    let ty = 0;
    let x = 0;
    let y = 0;
    let id = 0;
    const step = () => {
      x += (tx - x) * 0.08;
      y += (ty - y) * 0.08;
      el.style.setProperty('--mx', x.toFixed(3));
      el.style.setProperty('--my', y.toFixed(3));
      id = Math.abs(tx - x) + Math.abs(ty - y) > 0.002 ? requestAnimationFrame(step) : 0;
    };
    const go = () => {
      if (!id) id = requestAnimationFrame(step);
    };
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width) * 2 - 1;
      ty = ((e.clientY - r.top) / r.height) * 2 - 1;
      go();
    };
    const out = () => {
      tx = 0;
      ty = 0;
      go();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', out);
    return () => {
      cancelAnimationFrame(id);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', out);
    };
  }, [ref]);
}

/** Adds .is-in once the element is on screen, for one-time entrances (headlines). */
export function useInView(ref: RefObject<HTMLElement | null>, margin = '0px 0px -15% 0px') {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reducedMotion()) {
      el.classList.add('is-in');
      return;
    }
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          el.classList.add('is-in');
          io.disconnect();
        }
      },
      { rootMargin: margin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, margin]);
}
