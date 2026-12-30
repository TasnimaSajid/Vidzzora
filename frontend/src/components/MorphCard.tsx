// Reading Morph Card, adapted for Vidzzora. The original comes from the component catalog at
// https://kedhar-components.pages.dev (reading-morph-card).
//
// Kept from the original: the two ghost layouts that are measured for the morph, the one spring that drives every layer
// between its two boxes, the two inks on every piece of text (cut where the picture ends) and the carousel of scenes.
// Changed here: the card shows a kind of video and its real paintings, not a book; type and colour follow the Vidzzora
// identity and live in site.css; nothing is fetched from another site; the button is a link; the scenes after the
// first are only fetched once the card has been opened.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Link } from 'react-router';

export interface MorphStat {
  value: string;
  label: string;
  /** Shown only on the dark face (the light face keeps three stats beside the button). */
  restOnly?: boolean;
}

export interface MorphScene {
  src: string;
  alt: string;
  /** Where the subject sits in the painting, as a CSS object-position. The crop keeps it in view on both faces. */
  focus?: string;
  /** A short muted clip shown in place of the picture (src is its poster). It plays only while the card is open. */
  video?: string;
}

export interface MorphCardProps {
  title: string;
  /** One quiet line under the title. */
  byline: string;
  /** A sentence or two, shown on the light face. Four lines at most are shown. */
  synopsis: string;
  stats: MorphStat[];
  /** The first scene is the cover painting; the rest join it in the carousel. */
  scenes: MorphScene[];
  /** The words on the button, and where it leads. */
  action: string;
  to: string;
  /** Force a face: true = light, false = dark. Leave undefined for hover, focus and tap. */
  open?: boolean;
  className?: string;
  /** Corner radius of the card and title size on the dark face, in pixels, when the card has to match one drawn around it. */
  radius?: number;
  titleSize?: number;
}

/** Corner radius of the card, and the gap between the card and the painting on the light face. */
const R_OUT = 24;
const INSET = 8;
/** Title size on the dark face and on the light face, in pixels. The title grows as it travels down. */
const TITLE_REST = 28;
const TITLE_OPEN = 28;
/** Stiffness of the two springs: the morph between faces, and the slide between scenes. */
const OMEGA = 6;
const OMEGA_SLIDE = 7.5;

// #region motion
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Progress of x through [a, b], eased in and out. */
function seg(x: number, a: number, b: number) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
/** One exact step of a critically damped spring: no overshoot, reversible mid-flight. */
function springStep(x: number, v: number, target: number, omega: number, dt: number): [number, number] {
  const d = x - target;
  const c = v + omega * d;
  const e = Math.exp(-omega * dt);
  return [target + (d + c * dt) * e, (c - omega * (d + c * dt)) * e];
}
/** Offset, in slide widths, of slide j from the carousel position s on a ring of n slides. */
function ringOffset(j: number, s: number, n: number) {
  const k = j + n * Math.round((s - j) / n);
  return k - s;
}
/** Leading curve: reaches its end before p does (power 2 or 3). */
const lead = (p: number, k: number) => 1 - Math.pow(1 - clamp01(p), k);
/** Clip insets for a box (top y, height h) split at the frame edge fb: [light ink bottom inset, dark ink top inset]. */
function inkCut(y: number, h: number, fb: number): [number, number] {
  const cut = Math.min(Math.max(fb - y, 0), h);
  return [h - cut, cut];
}
// #endregion motion

type Box = { x: number; y: number; w: number; h: number };
type Geo = {
  frame: [Box, Box];
  title: [Box, Box];
  byline: [Box, Box];
  btn: [Box, Box];
  stats: [Box, Box][];
  dividers: Box[];
  synopsis: Box;
};

type Live = {
  frame: HTMLDivElement | null;
  scrim: HTMLDivElement | null;
  ctl: HTMLDivElement | null;
  title: HTMLDivElement | null;
  byline: HTMLDivElement | null;
  btn: HTMLAnchorElement | null;
  btnShadow: HTMLDivElement | null;
  glass: HTMLSpanElement | null;
  solid: HTMLSpanElement | null;
  syn: HTMLParagraphElement | null;
  slides: (HTMLImageElement | HTMLVideoElement | null)[];
  stats: (HTMLDivElement | null)[];
  dividers: (HTMLDivElement | null)[];
};

/**
 * One card with two faces. At rest it is a dark, full-bleed painting: title top left, a frosted pill top right, four
 * stats along the bottom. Point at it, tab to it or tap it and the same card turns light: the painting insets into a
 * rounded frame that becomes a carousel of scenes, the title travels down under it and grows, the pill drops to the
 * bottom right as a solid button, the stats reflow beside it, and the synopsis and the carousel controls settle in last.
 *
 * Both faces are laid out for real, in flow, as hidden ghost layouts inside the card. Their boxes are measured, and
 * every live layer is driven between its two boxes from one spring value. Nothing is enlarged with a transform: the
 * frame changes its width and height and the title its font size, so pixels and glyphs stay sharp. Every piece of
 * text carries two inks with the same geometry, light and dark, clipped at the frame's bottom edge: the part over
 * the painting is light, the part on the card is dark, so nothing goes grey mid-flight. Leaving reverses from
 * wherever the spring is. Under prefers-reduced-motion the card switches faces at once.
 *
 * The card fills its container, which must give it a definite height.
 */
export function MorphCard({ title, byline, synopsis, stats, scenes, action, to, open, className, radius = R_OUT, titleSize = TITLE_REST }: MorphCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const ghostA = useRef<HTMLDivElement>(null);
  const ghostB = useRef<HTMLDivElement>(null);
  const live = useRef<Live>({
    frame: null,
    scrim: null,
    ctl: null,
    title: null,
    byline: null,
    btn: null,
    btnShadow: null,
    glass: null,
    solid: null,
    syn: null,
    slides: [],
    stats: [],
    dividers: [],
  });
  const geo = useRef<Geo | null>(null);
  const anim = useRef({ m: 0, mv: 0, s: 0, sv: 0, raf: 0, last: 0, reduced: false });
  const target = useRef({ m: 0, s: 0 });

  const [hovered, setHovered] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [tapped, setTapped] = useState(false);
  const [index, setIndex] = useState(0);
  const isOpen = open ?? (hovered || focusOpen || tapped);
  // The other scenes are fetched the first time the card opens, and stay.
  const [armed, setArmed] = useState(false);
  if (isOpen && !armed) setArmed(true);
  const n = Math.max(scenes.length, 1);
  const shownStats = stats.filter((s) => !s.restOnly);
  // A clip runs only while its card is open and it is the scene in view, so one thing moves at a time.
  useEffect(() => {
    live.current.slides.forEach((el) => {
      if (!(el instanceof HTMLVideoElement)) return;
      if (el.dataset.play === 'true') void el.play().catch(() => undefined);
      else el.pause();
    });
  });

  // ---- draw one frame from the current spring values ----------------------
  const draw = useCallback(() => {
    const g = geo.current;
    const L = live.current;
    if (!g || !cardRef.current) return;
    const { s } = anim.current;
    // The spring is shaped through a smoothstep, so both ends land without a long tail. The frame leads a little,
    // text more and the button most, so everything is clear of the frame's edge before the synopsis and controls arrive.
    const m = seg(anim.current.m, 0, 1);
    const mf = lead(m, 1.5);
    const mt = lead(m, 2.4);
    const mb = lead(m, 3);
    const at = (p: [Box, Box], k: number): Box => ({
      x: lerp(p[0].x, p[1].x, k),
      y: lerp(p[0].y, p[1].y, k),
      w: lerp(p[0].w, p[1].w, k),
      h: lerp(p[0].h, p[1].h, k),
    });
    const place = (el: HTMLElement, b: Box) => {
      el.style.transform = `translate3d(${b.x}px,${b.y}px,0)`;
    };
    const ink = (el: HTMLElement, b: Box, fb: number) => {
      const c = inkCut(b.y, b.h, fb);
      const l = el.children[0] as HTMLElement | undefined;
      const d = el.children[1] as HTMLElement | undefined;
      if (l) l.style.clipPath = `inset(0 -40px ${c[0]}px -40px)`;
      if (d) d.style.clipPath = `inset(${c[1]}px -40px 0 -40px)`;
    };

    const f = at(g.frame, mf);
    const fb = f.y + f.h;
    if (L.frame) {
      place(L.frame, f);
      L.frame.style.width = `${f.w}px`;
      L.frame.style.height = `${f.h}px`;
      L.frame.style.borderRadius = `${lerp(radius + 1, radius - INSET, mf)}px`;
    }
    if (L.scrim) L.scrim.style.opacity = String(1 - seg(m, 0, 0.5));
    const ctl = seg(m, 0.9, 1);
    if (L.ctl) {
      L.ctl.style.opacity = String(ctl);
      L.ctl.style.visibility = ctl > 0 ? 'visible' : 'hidden';
      L.ctl.style.pointerEvents = ctl > 0.6 ? 'auto' : 'none';
    }
    L.slides.forEach((img, j) => {
      if (!img) return;
      const o = ringOffset(j, s, n);
      const near = Math.abs(o) < 0.999;
      img.style.transform = `translate3d(${near ? o * f.w : 2 * f.w}px,0,0)`;
      img.style.visibility = near ? 'visible' : 'hidden';
    });

    const t = at(g.title, mt);
    if (L.title) {
      place(L.title, t);
      L.title.style.width = `${t.w + 1}px`;
      L.title.style.fontSize = `${lerp(titleSize, TITLE_OPEN, mt)}px`;
      ink(L.title, t, fb);
    }
    const a = at(g.byline, mt);
    if (L.byline) {
      place(L.byline, a);
      L.byline.style.width = `${a.w + 1}px`;
      ink(L.byline, a, fb);
    }
    const b = at(g.btn, mb);
    const cut = inkCut(b.y, b.h, fb);
    if (L.btn) {
      place(L.btn, b);
      L.btn.style.width = `${b.w}px`;
      L.btn.style.height = `${b.h}px`;
    }
    if (L.btnShadow) {
      place(L.btnShadow, b);
      L.btnShadow.style.width = `${b.w}px`;
      L.btnShadow.style.height = `${b.h}px`;
      L.btnShadow.style.opacity = String(cut[1] / Math.max(b.h, 1));
    }
    // over the painting the button is frosted glass; on the card it is solid
    if (L.glass) L.glass.style.clipPath = `inset(0 0 ${cut[0]}px 0)`;
    if (L.solid) L.solid.style.clipPath = `inset(${cut[1]}px 0 0 0)`;

    g.stats.forEach((p, i) => {
      const el = L.stats[i];
      if (!el) return;
      const r = at(p, m);
      place(el, r);
      el.style.opacity = String(stats[i]?.restOnly ? 1 - seg(m, 0, 0.25) : 1);
      ink(el, r, fb);
    });
    g.dividers.forEach((d, i) => {
      const el = L.dividers[i];
      if (!el) return;
      place(el, d);
      el.style.height = `${d.h}px`;
      el.style.opacity = String(1 - seg(m, 0, 0.2));
    });
    const syn = seg(m, 0.84, 1);
    if (L.syn) {
      L.syn.style.transform = `translate3d(${g.synopsis.x}px,${g.synopsis.y + (1 - syn) * 8}px,0)`;
      L.syn.style.width = `${g.synopsis.w}px`;
      L.syn.style.opacity = String(syn);
    }
  }, [n, stats, radius, titleSize]);

  // ---- measure both ghost faces ---------------------------------------------
  const measure = useCallback(() => {
    const card = cardRef.current;
    const A = ghostA.current;
    const B = ghostB.current;
    if (!card || !A || !B) return;
    const cr = card.getBoundingClientRect();
    const r = (el: Element | null): Box => {
      if (!el) return { x: 0, y: 0, w: 0, h: 0 };
      const q = el.getBoundingClientRect();
      return { x: q.left - cr.left, y: q.top - cr.top, w: q.width, h: q.height };
    };
    const all = (root: HTMLElement, sel: string) => Array.from(root.querySelectorAll(sel));
    const statsA = all(A, '.morph-gs').map(r);
    const statsB = all(B, '.morph-gs').map(r);
    let bi = 0;
    const pairs: [Box, Box][] = statsA.map((sa, i) => {
      if (stats[i]?.restOnly) {
        // a stat the light face drops keeps its distance from its neighbour while it fades
        const prev = statsB[Math.max(bi - 1, 0)] || sa;
        const prevA = statsA[Math.max(i - 1, 0)];
        return [sa, { x: prev.x + (sa.x - prevA.x), y: prev.y, w: sa.w, h: sa.h }];
      }
      return [sa, statsB[bi++] || sa];
    });
    geo.current = {
      // At rest the frame overhangs the card by 1px, so no card colour shows at its rounded edge.
      frame: [{ x: -1, y: -1, w: cr.width + 2, h: cr.height + 2 }, r(B.querySelector('.morph-gframe'))],
      title: [r(A.querySelector('.morph-t')), r(B.querySelector('.morph-t'))],
      byline: [r(A.querySelector('.morph-a')), r(B.querySelector('.morph-a'))],
      btn: [r(A.querySelector('.morph-gbtn')), r(B.querySelector('.morph-gbtn'))],
      stats: pairs,
      dividers: all(A, '.morph-gdiv').map(r),
      synopsis: r(B.querySelector('.morph-syn')),
    };
    draw();
  }, [draw, stats]);

  // ---- spring loop ------------------------------------------------------------
  const kick = useCallback(() => {
    const st = anim.current;
    if (st.raf) return;
    st.last = 0;
    const step = (now: number) => {
      const dt = st.last ? Math.min((now - st.last) / 1000, 1 / 30) : 1 / 60;
      st.last = now;
      const tg = target.current;
      if (st.reduced) {
        st.m = tg.m;
        st.mv = 0;
        st.s = tg.s;
        st.sv = 0;
      } else {
        [st.m, st.mv] = springStep(st.m, st.mv, tg.m, OMEGA, dt);
        [st.s, st.sv] = springStep(st.s, st.sv, tg.s, OMEGA_SLIDE, dt);
      }
      const settled = Math.abs(st.m - tg.m) < 5e-4 && Math.abs(st.mv) < 5e-3 && Math.abs(st.s - tg.s) < 5e-4 && Math.abs(st.sv) < 5e-3;
      if (settled) {
        st.m = tg.m;
        st.mv = 0;
        st.s = tg.s;
        st.sv = 0;
      }
      draw();
      st.raf = settled ? 0 : requestAnimationFrame(step);
    };
    st.raf = requestAnimationFrame(step);
  }, [draw]);

  useEffect(() => {
    target.current.m = isOpen ? 1 : 0;
    kick();
  }, [isOpen, kick]);

  useEffect(() => {
    target.current.s = index;
    kick();
  }, [index, kick]);

  useLayoutEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMq = () => {
      anim.current.reduced = mq.matches;
    };
    onMq();
    mq.addEventListener('change', onMq);
    // An initial face that is already open starts there, without a morph.
    if (open) {
      anim.current.m = 1;
      target.current.m = 1;
    }
    measure();
    // Measure again whenever the card or any ghost box changes size: a resize, or the web font arriving.
    const ro = new ResizeObserver(() => measure());
    if (cardRef.current) ro.observe(cardRef.current);
    for (const gh of [ghostA.current, ghostB.current]) {
      gh?.querySelectorAll('.morph-t,.morph-a,.morph-gbtn,.morph-gs,.morph-syn,.morph-gframe').forEach((el) => ro.observe(el));
    }
    let alive = true;
    const onFonts = () => {
      if (alive) measure();
    };
    document.fonts?.ready.then(onFonts);
    document.fonts?.addEventListener('loadingdone', onFonts);
    const st = anim.current;
    return () => {
      alive = false;
      ro.disconnect();
      document.fonts?.removeEventListener('loadingdone', onFonts);
      mq.removeEventListener('change', onMq);
      if (st.raf) cancelAnimationFrame(st.raf);
      st.raf = 0;
    };
    // `open` is only read for the face the card starts on; a later change is handled by the spring.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure]);

  // A tap outside closes a card that was opened by a tap.
  useEffect(() => {
    if (!tapped) return;
    const onDown = (e: PointerEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) setTapped(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [tapped]);

  const go = (d: number) => setIndex((i) => i + d);
  const goTo = (j: number) =>
    setIndex((i) => {
      const cur = ((i % n) + n) % n;
      let d = j - cur;
      if (d > n / 2) d -= n;
      if (d < -n / 2) d += n;
      return i + d;
    });
  const current = ((index % n) + n) % n;
  const stop = (e: SyntheticEvent) => e.stopPropagation();

  const L = live.current;
  const statBlock = (s: MorphStat) => (
    <>
      <span className="morph-sv">{s.value}</span>
      <span className="morph-sl">{s.label}</span>
    </>
  );

  return (
    <div
      ref={cardRef}
      className={`morph ${className ?? ''}`}
      tabIndex={0}
      role="group"
      aria-label={`${title}. ${byline}`}
      data-open={isOpen ? 'true' : 'false'}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setHovered(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') setHovered(false);
      }}
      onPointerUp={(e) => {
        if (e.pointerType === 'mouse') return;
        if ((e.target as Element).closest('button, a')) return;
        setTapped((v) => !v);
      }}
      onFocus={(e) => {
        // only focus that came from the keyboard opens the card; a click is already a hover or a tap
        if ((e.target as Element).matches(':focus-visible')) setFocusOpen(true);
      }}
      onBlur={(e) => {
        if (!cardRef.current || !cardRef.current.contains(e.relatedTarget as Node)) setFocusOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setFocusOpen(false);
          setTapped(false);
          return;
        }
        if (!isOpen || n < 2) return;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          go(1);
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          go(-1);
        }
      }}
    >
      {/* Ghost faces: laid out for real, never shown, measured for the morph. */}
      <div ref={ghostA} className="morph-ghost morph-ghost-a" aria-hidden="true">
        <div className="morph-head">
          <div className="morph-headtxt">
            <span className="morph-t" style={{ fontSize: titleSize }}>
              {title}
            </span>
            <span className="morph-a">{byline}</span>
          </div>
          <span className="morph-gbtn">{action}</span>
        </div>
        <div className="morph-gstats">
          {stats.map((s, i) => (
            <div key={i} style={{ position: 'relative' }}>
              {i > 0 ? <span className="morph-gdiv" style={{ position: 'absolute', left: 0, top: 2, bottom: 2, width: 1 }} /> : null}
              <div className="morph-gstat">
                <span className="morph-gs">{statBlock(s)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div ref={ghostB} className="morph-ghost morph-ghost-b" aria-hidden="true">
        <div className="morph-gframe" />
        <div className="morph-body">
          <span className="morph-t" style={{ fontSize: TITLE_OPEN }}>
            {title}
          </span>
          <span className="morph-a">{byline}</span>
          <p className="morph-syn">{synopsis}</p>
          <div className="morph-foot">
            <div className="morph-gstats">
              {shownStats.map((s, i) => (
                <div key={i} className="morph-gstat">
                  <span className="morph-gs">{statBlock(s)}</span>
                </div>
              ))}
            </div>
            <span className="morph-gbtn">{action}</span>
          </div>
        </div>
      </div>

      {/* Live layers. */}
      <div
        className="morph-frame"
        ref={(el) => {
          L.frame = el;
        }}
      >
        {scenes.map((sc, j) =>
          sc.video ? (
            <video
              key={sc.src}
              ref={(el) => {
                L.slides[j] = el;
              }}
              className="morph-slide"
              src={j === 0 || armed ? sc.video : undefined}
              poster={sc.src}
              aria-label={j === current ? sc.alt : undefined}
              aria-hidden={j === current ? undefined : true}
              width={1280}
              height={666}
              muted
              loop
              playsInline
              preload="none"
              data-play={isOpen && j === current ? 'true' : 'false'}
              style={{ objectPosition: sc.focus }}
            />
          ) : (
          <img
            key={sc.src}
            ref={(el) => {
              L.slides[j] = el;
            }}
            className="morph-slide"
            src={j === 0 || armed ? sc.src : undefined}
            alt={j === current ? sc.alt : ''}
            aria-hidden={j === current ? undefined : true}
            width={1280}
            height={666}
            loading={j === 0 ? 'lazy' : 'eager'}
            decoding="async"
            draggable={false}
            style={{ objectPosition: sc.focus }}
          />
          ),
        )}
        <div
          className="morph-scrim"
          ref={(el) => {
            L.scrim = el;
          }}
        />
        {n > 1 ? (
          <div
            className="morph-ctl"
            ref={(el) => {
              L.ctl = el;
            }}
            style={{ opacity: 0, visibility: 'hidden' }}
          >
            <button type="button" className="morph-arrow" style={{ left: 10 }} aria-label="Previous picture" onClick={() => go(-1)} onPointerUp={stop}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 3.5 5.5 8l4.5 4.5" />
              </svg>
            </button>
            <button type="button" className="morph-arrow" style={{ right: 10 }} aria-label="Next picture" onClick={() => go(1)} onPointerUp={stop}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 3.5 10.5 8 6 12.5" />
              </svg>
            </button>
            <div className="morph-dots">
              {scenes.map((sc, j) => (
                <button
                  key={sc.src}
                  type="button"
                  className="morph-dot"
                  aria-label={`Show picture ${j + 1} of ${n}`}
                  aria-current={j === current ? 'true' : 'false'}
                  onClick={() => goTo(j)}
                  onPointerUp={stop}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div
        className="morph-live morph-ink"
        ref={(el) => {
          L.title = el;
        }}
        style={{ zIndex: 2 }}
      >
        <div className="morph-inkl">
          <h3 className="morph-t">{title}</h3>
        </div>
        <div className="morph-inkd" aria-hidden="true">
          <span className="morph-t">{title}</span>
        </div>
      </div>
      <div
        className="morph-live morph-ink"
        ref={(el) => {
          L.byline = el;
        }}
        style={{ zIndex: 2 }}
      >
        <div className="morph-inkl">
          <span className="morph-a" style={{ marginTop: 0 }}>
            {byline}
          </span>
        </div>
        <div className="morph-inkd" aria-hidden="true">
          <span className="morph-a" style={{ marginTop: 0 }}>
            {byline}
          </span>
        </div>
      </div>
      <p
        className="morph-live morph-syn"
        ref={(el) => {
          L.syn = el;
        }}
        style={{ margin: 0, opacity: 0, zIndex: 1 }}
      >
        {synopsis}
      </p>
      {stats.map((s, i) => (
        <div
          key={i}
          className="morph-live morph-ink"
          ref={(el) => {
            L.stats[i] = el;
          }}
          style={{ zIndex: 2 }}
        >
          <div className="morph-inkl">{statBlock(s)}</div>
          <div className="morph-inkd" aria-hidden="true">
            {statBlock(s)}
          </div>
        </div>
      ))}
      {stats.slice(1).map((_, i) => (
        <div
          key={i}
          className="morph-live morph-div"
          ref={(el) => {
            L.dividers[i] = el;
          }}
          style={{ width: 1, zIndex: 2 }}
          aria-hidden="true"
        />
      ))}
      <div
        className="morph-btnshadow"
        ref={(el) => {
          L.btnShadow = el;
        }}
        aria-hidden="true"
      />
      <Link
        to={to}
        className="morph-btn"
        ref={(el) => {
          L.btn = el;
        }}
        onPointerUp={stop}
      >
        <span
          className="morph-glass"
          ref={(el) => {
            L.glass = el;
          }}
        />
        <span
          className="morph-solid"
          ref={(el) => {
            L.solid = el;
          }}
        />
        <span className="morph-bl">{action}</span>
      </Link>
    </div>
  );
}

export default MorphCard;
