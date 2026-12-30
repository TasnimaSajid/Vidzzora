import { useCallback, useEffect, useRef, useState } from 'react';
import { EXAMPLE_TOPICS } from '../brand/examples';
import { useScrollFx } from '../hooks/useScrollFx';
import { Icon } from './Icon';
import { SPLASH_EXIT_EVENT } from './ParallaxHero';
import './SeasonsHero.css';

/* The first screen (22 Dec 2026): one valley, four seasons, seen from a train. The spring painting fills the frame
   and drifts sideways on its own. As the page scrolls the camera pulls back into an old carriage, so the valley is
   now the view from its window; from there the view goes soft and melts into summer, autumn and winter, and the
   field arrives again at the end. All four paintings are the same valley made with the app's picture tool
   (public/landing/seasons). Only transform, opacity and one blur on the small window view change while scrolling.
   With reduced motion the section is one still screen: spring, the words and the field. */


const KIND: Record<string, string> = {
  'A girl playing in the woods gets lost': 'Storybook',
  'How the pyramids were built': 'Timeline',
  'Why we put things off until tomorrow': 'Stickman',
};
const INCLUDES = ['Script', 'Paintings', 'Camera moves', 'Narration', 'Captions', 'Posting to YouTube'];
const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;

/* The carriage picture is 1819 x 1003 (trimmed on the left and bottom so the window is dead centre and the pull-back zooms from the middle of the screen); its window opening is 789 x 469, centred at 50% 50% (26 Dec: one whole repaint in a 90s hand-painted film look, window cut from green). */
/* 26 Dec: phones get their own upright carriage (1068 x 1840, tall window 643 x 802) so they are not shown a slice of the wide one. Its window is off centre, so everything zooms about the window's own point (ox, oy). */
const WIDE = { src: '/landing/seasons/cabin.webp?v=14', w: 1819, h: 1003, ww: 789, wh: 469, ox: 0.5, oy: 0.5 };
const TALL = { src: '/landing/seasons/cabin-tall.webp?v=2', w: 1068, h: 1840, ww: 643, wh: 802, ox: 0.5037, oy: 0.4486 }; // 27 Dec: a calmer wall, only the window and one lamp

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a));
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export function SeasonsHero({ onStart }: { onStart: (topic: string) => void }) {
  const root = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const out = useRef<HTMLDivElement>(null);
  const pan = useRef<HTMLDivElement>(null);
  const cab = useRef<HTMLImageElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const pics = useRef<(HTMLElement | null)[]>([]);
  const win = useRef(0.42);
  const full = useRef(2.4);
  const exit = useRef(0);
  const last = useRef(0);
  const [topic, setTopic] = useState('');
  const [tall, setTall] = useState(() => window.innerWidth / window.innerHeight < 0.8);
  const [entered, setEntered] = useState(() => document.documentElement.dataset.splash !== 'on');

  useEffect(() => {
    if (entered) return;
    const go = () => setEntered(true);
    window.addEventListener(SPLASH_EXIT_EVENT, go);
    return () => window.removeEventListener(SPLASH_EXIT_EVENT, go);
  }, [entered]);

  const draw = useCallback((p: number) => {
    last.current = p;
    const ws = win.current;
    // One sideways movement across the whole scene.
    if (pan.current) pan.current.style.transform = `translate3d(${(4 - p * 8).toFixed(3)}%,0,0)`;
    // The words leave first.
    if (words.current) {
      const o = 1 - seg(p, 0.02, 0.1);
      words.current.style.opacity = o.toFixed(3);
      words.current.style.transform = `translate3d(0,${(-seg(p, 0, 0.12) * 50).toFixed(1)}px,0)`;
      words.current.style.visibility = o < 0.01 ? 'hidden' : 'visible';
    }
    // Pull back into the carriage: the carriage shrinks from "window fills the frame" to its real size.
    const k = ease(seg(p, 0.2, 0.44));
    const s0 = full.current;
    const c = s0 + (1 - s0) * k;
    if (cab.current) {
      cab.current.style.opacity = seg(p, 0.2, 0.25).toFixed(3);
      cab.current.style.transform = `scale(${c.toFixed(4)})`;
    }
    if (out.current) out.current.style.transform = `scale(${Math.min(1, c * ws).toFixed(4)})`;
    if (glow.current) glow.current.style.opacity = k.toFixed(3);
    // Seasons, seen from the window: each one goes soft and melts into the next.
    const sv = seg(p, 0.48, 0.88) * 3;
    const j = Math.min(2, Math.floor(sv));
    const u = seg(sv - j, 0.25, 0.75);
    const moving = sv < 3 && u > 0 && u < 1;
    const blur = moving ? Math.sin(u * Math.PI) * 12 : 0;
    pics.current.forEach((el, i) => {
      if (!el) return;
      el.style.opacity = (sv >= 3 || i <= j ? 1 : i === j + 1 ? ease(u) : 0).toFixed(3);
      el.style.filter = blur > 0.3 ? `blur(${blur.toFixed(1)}px)` : 'none';
    });
    // The field again, once winter has arrived.
    if (end.current) {
      const o = seg(p, 0.9, 0.97) * (1 - exit.current);
      end.current.style.opacity = o.toFixed(3);
      end.current.style.visibility = o < 0.01 ? 'hidden' : 'visible';
    }
  }, []);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      // The window opening as drawn on this frame (the carriage covers the frame, cropped around the window).
      const isTall = w / h < 0.8;
      setTall(isTall);
      const C = isTall ? TALL : WIDE;
      el.style.setProperty('--ox', C.ox * 100 + '%');
      el.style.setProperty('--oy', C.oy * 100 + '%');
      const cover = Math.max(w / C.w, h / C.h);
      const ww = C.ww * cover;
      const wh = C.wh * cover;
      // Everything scales about the window's point, so the nearer edge of the frame sets how far the valley must reach.
      const nx = Math.min(C.ox, 1 - C.ox) * 2;
      const ny = Math.min(C.oy, 1 - C.oy) * 2;
      const fx = Math.max(C.ox, 1 - C.ox) * 2;
      const fy = Math.max(C.oy, 1 - C.oy) * 2;
      el.style.setProperty('--win-b', C.oy * h + (wh / 2) * 1.16 + 'px');
      // The valley is shrunk until it just covers the opening in both directions, so no edge of it ever shows.
      win.current = Math.max(ww / (w * nx), wh / (h * ny)) * 1.06;
      // The carriage starts enlarged until the opening covers the whole frame.
      full.current = Math.max(1, Math.max((w * fx * 1.026) / ww, (h * fy * 1.033) / wh) * 1.02);
      draw(last.current);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [draw]);

  useScrollFx(root, 'pin', { onChange: draw });
  // While the held frame scrolls away, the closing field fades so it never passes under the bar.
  useScrollFx(root, 'leave', {
    name: '--leave',
    onChange: () => {
      const el = root.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const e = clamp((vh - r.bottom) / (vh * 0.35));
      if (Math.abs(e - exit.current) > 0.004) {
        exit.current = e;
        draw(last.current);
      }
    },
  });

  const submit = (value: string) => onStart(value.trim());
  const field = (id: string) => (
    <div className="sn-field">
      <input
        id={id}
        aria-label="What is your video about?"
        name="topic"
        placeholder="What is your video about?"
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        autoComplete="off"
      />
      <button type="submit" className="sn-go" aria-label="Make this video">
        <Icon name="arrow-right" size={18} />
      </button>
    </div>
  );

  return (
    <section className={`sn ${entered ? 'is-entered' : ''}`} aria-labelledby="hero-h" ref={root}>
      <div className="sn-frame" ref={frame}>
        <div className="sn-out" ref={out} aria-hidden="true">
          <div className="sn-pan" ref={pan}>
            <div className="sn-drift">
              {SEASONS.map((s, i) => (
                <picture
                  key={s}
                  className="sn-pic"
                  ref={(el) => {
                    pics.current[i] = el;
                  }}
                >
                  <source media="(max-width: 760px)" srcSet={`/landing/seasons/${s}-1080.jpg`} />
                  <img src={`/landing/seasons/${s}.jpg`} alt="" fetchPriority={i === 0 ? 'high' : 'low'} />
                </picture>
              ))}
            </div>
          </div>
        </div>
        <div className="sn-shade" aria-hidden="true" />

        <div className="sn-words" ref={words}>
          <h1 id="hero-h" className="sn-h1">
            One sentence in.
            <br />A finished film out.
          </h1>
          <p className="sn-sub">Vidzzora writes the script, paints every scene, records the voice and posts it to YouTube.</p>
          <form
            className="sn-box"
            onSubmit={(e) => {
              e.preventDefault();
              submit(topic);
            }}
          >
            {field('hero-topic')}
            <div className="sn-ideas">
              <p className="sn-ideas-h">Try an idea like</p>
              <ul>
                {EXAMPLE_TOPICS.map((t) => (
                  <li key={t}>
                    <button type="button" onClick={() => submit(t)}>
                      <span>{t}</span>
                      <em>{KIND[t] ?? 'Video'}</em>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </form>
          <ul className="sn-includes" aria-label="Every video includes">
            {INCLUDES.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>

        <img className="sn-cab" ref={cab} src={tall ? TALL.src : WIDE.src} alt="" aria-hidden="true" />
        <div className="sn-glow" ref={glow} aria-hidden="true" />

        <div className="sn-end" ref={end}>
          <p className="sn-end-h">Any season, any story. Start with one sentence.</p>
          <form
            className="sn-box"
            onSubmit={(e) => {
              e.preventDefault();
              submit(topic);
            }}
          >
            {field('hero-topic-2')}
          </form>
        </div>
      </div>
    </section>
  );
}
