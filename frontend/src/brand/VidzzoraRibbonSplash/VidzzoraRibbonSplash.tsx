import { useEffect, useRef } from 'react';
import './VidzzoraRibbonSplash.css';

/* The splash (24 Dec 2026): on the app's own black, a green satin ribbon runs out and folds at each corner into the
   double Z, settles into the logo's plain green, and glides to the side into the page's logo while the page comes up out of the black behind it. */

type Pt = [number, number];
type Rgb = [number, number, number];
type Props = {
  /** The page's own logo. The mark lands on it; without one it fades where it stands. */
  handoffTarget?: () => HTMLElement | null;
  /** The page may begin its entrance. */
  onHandoff?: () => void;
  onFinish?: () => void;
};

/** When things happen, in seconds: the ribbon has settled into the plain mark, the mark leaves, and how long its flight takes. */
const FLAT_FROM = 1.75;
const FLAT_BY = 2.35;
const EXIT = 2.8;
const EXIT_LEN = 1.05;
/** How far into the flight the page's words start to arrive, when the mark has left the middle of the screen. */
const REVEAL_AT = 0.5;
/** The mark's height in the middle of the screen, in pixels: small, a little larger than the page's own logo. */
const SIZE = 44;

/* Shared-bar double Z on a 72 x 50 grid: a top bar, two diagonals, a bottom bar. */
const W = 72;
const H = 50;
const T = 11;
const SKEW = 0.16;
const MARK_W = (W + H * SKEW) / H;
const TOP: Pt[] = [[0, 0], [W, 0], [W, T], [0, T]];
const BOTTOM: Pt[] = [[0, H - T], [W, H - T], [W, H], [0, H]];
const LEFT: Pt[] = [[32, 0], [32, T], [0, H], [0, H - T]];
const RIGHT: Pt[] = [[72, 0], [72, T], [40, H], [40, H - T]];
const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** The four runs of the ribbon. The diagonals show its underside and lie beneath the bars. */
const RUNS: { p: Pt[]; from: Pt; to: Pt; at: number; time: number; fold: boolean }[] = [
  { p: LEFT, from: mid(LEFT[0], LEFT[1]), to: mid(LEFT[2], LEFT[3]), at: 0.72, time: 0.54, fold: true },
  { p: RIGHT, from: mid(RIGHT[0], RIGHT[1]), to: mid(RIGHT[2], RIGHT[3]), at: 0.55, time: 0.54, fold: true },
  { p: TOP, from: [0, T / 2], to: [W, T / 2], at: 0.1, time: 0.64, fold: false },
  { p: BOTTOM, from: [0, H - T / 2], to: [W, H - T / 2], at: 1.02, time: 0.64, fold: false },
];

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const prog = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const inOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const lerp = (a: number, b: number, x: number) => a + (b - a) * x;
/** The app's black, and the logo's greens on it (tokens.css, dark). */
const NIGHT = '#0a0a0b';
const GREEN: Rgb[] = [[168, 245, 207], [95, 224, 160], [31, 157, 107]];

/** The three colours of the page's logo: the greens above, or the deeper ones on a light page. */
function logoColours(el: HTMLElement): Rgb[] {
  const cs = getComputedStyle(el);
  return ['--logo-1', '--logo-2', '--logo-3'].map((n, at) => {
    const c = cs.getPropertyValue(n).trim();
    if (/^#[0-9a-f]{3}$/i.test(c)) return [1, 2, 3].map((i) => parseInt(c[i] + c[i], 16)) as Rgb;
    if (/^#[0-9a-f]{6}$/i.test(c)) return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as Rgb;
    return GREEN[at];
  });
}

function trace(c: CanvasRenderingContext2D, p: Pt[]) {
  p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
}

/** The logo's own gradient, corner to corner across the mark. */
function markColours(c: CanvasRenderingContext2D, colours: Rgb[]) {
  const g = c.createLinearGradient(0, 0, W, H);
  colours.forEach((k, i) => g.addColorStop(i / 2, `rgb(${k.map(Math.round).join(',')})`));
  return g;
}

function drawRibbon(c: CanvasRenderingContext2D, t: number) {
  const flat = inOut(prog(t, FLAT_FROM, FLAT_BY));
  for (const s of RUNS) {
    const run = inOut(prog(t, s.at, s.at + s.time));
    if (run <= 0) continue;
    c.save();
    c.beginPath();
    trace(c, s.p);
    c.clip();
    // The colour runs across the whole mark, exactly as it does in the logo.
    const dye = markColours(c, GREEN);
    const upright = c.getTransform();
    // Turn the grid so that x runs along the ribbon.
    const dx = s.to[0] - s.from[0];
    const dy = s.to[1] - s.from[1];
    const len = Math.hypot(dx, dy);
    c.translate(s.from[0], s.from[1]);
    c.rotate(Math.atan2(dy, dx));
    const reach = run * (len + 9);
    c.beginPath();
    c.moveTo(-14, -30);
    c.lineTo(reach, -30);
    // The free end is not straight: it curls as it runs.
    c.quadraticCurveTo(reach + 5 * (1 - run), 0, reach, 30);
    c.lineTo(-14, 30);
    c.clip();
    const turned = c.getTransform();
    c.setTransform(upright);
    c.fillStyle = dye;
    c.fillRect(-10, -5, W + 20, H + 10);
    c.setTransform(turned);
    // Satin: the underside, seen on the diagonals, is in shade, and the light slides along as the ribbon moves.
    const satin = 1 - flat;
    const slide = clamp(((0.25 + t * 0.3) % 1) * 0.8 + 0.08, 0.02, 0.98);
    const shade = c.createLinearGradient(-6, 0, len + 6, 0);
    shade.addColorStop(0, `rgba(2,44,30,${(s.fold ? 0.62 : 0.2) * satin})`);
    shade.addColorStop(slide, `rgba(2,44,30,${(s.fold ? 0.16 : 0) * satin})`);
    shade.addColorStop(1, `rgba(2,44,30,${(s.fold ? 0.58 : 0.26) * satin})`);
    c.fillStyle = shade;
    c.fillRect(-14, -30, len + 28, 60);
    const sheen = c.createLinearGradient(-6, 0, len + 6, 0);
    sheen.addColorStop(Math.max(0, slide - 0.3), 'rgba(236,255,246,0)');
    sheen.addColorStop(slide, `rgba(236,255,246,${(s.fold ? 0.3 : 0.6) * satin})`);
    sheen.addColorStop(Math.min(1, slide + 0.3), 'rgba(236,255,246,0)');
    c.fillStyle = sheen;
    c.fillRect(-14, -30, len + 28, 60);
    // The lifted end catches the light and throws a shadow behind it.
    if (run < 1) {
      const lift = c.createLinearGradient(reach - 12, 0, reach + 2, 0);
      lift.addColorStop(0, 'rgba(2,44,30,0)');
      lift.addColorStop(0.55, 'rgba(2,44,30,.45)');
      lift.addColorStop(0.8, 'rgba(214,255,235,.9)');
      lift.addColorStop(1, 'rgba(226,255,241,1)');
      c.fillStyle = lift;
      c.fillRect(reach - 12, -30, 24, 60);
    }
    c.restore();
  }
  // Where a bar folds over a diagonal it leaves a soft crease.
  const crease = (1 - flat) * prog(t, 1.1, 1.5);
  if (crease <= 0) return;
  for (const [f, y, dir] of [[LEFT, T, 1], [RIGHT, T, 1], [LEFT, H - T, -1], [RIGHT, H - T, -1]] as const) {
    c.save();
    c.beginPath();
    trace(c, f);
    c.clip();
    const g = c.createLinearGradient(0, y, 0, y + 7 * dir);
    g.addColorStop(0, `rgba(2,30,20,${0.55 * crease})`);
    g.addColorStop(1, 'rgba(2,30,20,0)');
    c.fillStyle = g;
    c.fillRect(0, dir > 0 ? y : y - 7, W, 7);
    c.restore();
  }
}

/** The finished mark, in the colours it is turning to. One path, so no seams show between its parts. */
function drawMark(c: CanvasRenderingContext2D, colours: Rgb[]) {
  c.fillStyle = markColours(c, colours);
  c.beginPath();
  RUNS.forEach((s) => trace(c, s.p));
  c.fill('nonzero');
}

export default function VidzzoraRibbonSplash({ handoffTarget, onHandoff, onFinish }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const calls = useRef({ handoffTarget, onHandoff, onFinish });
  useEffect(() => {
    calls.current = { handoffTarget, onHandoff, onFinish };
  });

  useEffect(() => {
    const cv = canvas.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    // The mark is drawn apart, so its soft shadow falls behind all of it at once.
    const layer = document.createElement('canvas');
    const mark = layer.getContext('2d')!;
    let vw = 0;
    let vh = 0;
    let dpr = 1;
    let raf = 0;
    let quiet = 0;
    let t0 = 0;
    let leaving = false;
    let revealed = false;
    let logo: HTMLElement | null = null;

    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      vw = window.innerWidth;
      vh = window.innerHeight;
      cv.width = layer.width = Math.round(vw * dpr);
      cv.height = layer.height = Math.round(vh * dpr);
    };
    /** The flight starts: find the page's logo and hide it until the mark is in its place. */
    const leave = () => {
      leaving = true;
      const el = calls.current.handoffTarget?.() ?? null;
      const r = el?.getBoundingClientRect();
      if (!el || !r || r.width < 4 || r.bottom < 0 || r.top > vh) return;
      logo = el;
      logo.style.visibility = 'hidden';
    };
    const reveal = () => {
      revealed = true;
      calls.current.onHandoff?.();
    };
    const finish = () => {
      if (logo) logo.style.visibility = '';
      logo = null;
      calls.current.onFinish?.();
    };

    const frame = (now: number) => {
      const t = (now - t0) / 1000;
      if (t >= EXIT && !leaving) leave();
      const k = prog(t, EXIT, EXIT + EXIT_LEN);
      const e = inOut(k);
      if (!revealed && k >= REVEAL_AT) reveal();

      const r = logo?.getBoundingClientRect();
      const h = lerp(SIZE, r ? r.width / MARK_W : SIZE, e);
      const cx = lerp(vw / 2, r ? r.left + r.width / 2 : vw / 2, e);
      const cy = lerp(vh / 2, r ? r.top + r.height / 2 : vh / 2, e);

      // Black until the mark is on its way; then the page comes up behind it.
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, vh);
      const lift = prog(k, 0.3, 0.92);
      const black = 1 - lift * lift * (3 - 2 * lift);
      ctx.globalAlpha = black;
      ctx.fillStyle = NIGHT;
      ctx.fillRect(0, 0, vw, vh);
      if (black < 1) cv.parentElement!.style.background = 'none';

      mark.setTransform(1, 0, 0, 1, 0, 0);
      mark.clearRect(0, 0, layer.width, layer.height);
      const s = h / H;
      mark.setTransform(dpr, 0, 0, dpr, cx * dpr, cy * dpr);
      mark.transform(s, 0, -SKEW * s, s, 0, 0);
      mark.translate(-W / 2, -H / 2);
      if (t < FLAT_BY) drawRibbon(mark, t);
      else drawMark(mark, (logo ? logoColours(logo) : GREEN).map((c, i) => c.map((v, j) => lerp(GREEN[i][j], v, prog(k, 0.55, 1))) as Rgb));

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = !logo && leaving ? 1 - e : 1;
      ctx.drawImage(layer, 0, 0);
      ctx.restore();

      if (k >= 1) finish();
      else raf = requestAnimationFrame(frame);
    };

    resize();
    window.addEventListener('resize', resize);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // No movement: the page simply appears.
      quiet = window.setTimeout(() => {
        reveal();
        finish();
      }, 0);
    } else {
      raf = requestAnimationFrame((now) => {
        t0 = now;
        frame(now);
      });
    }
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(quiet);
      window.removeEventListener('resize', resize);
      if (logo) logo.style.visibility = '';
    };
  }, []);

  return (
    <div className="vz-ribbon" role="img" aria-label="Vidzzora">
      <canvas ref={canvas} aria-hidden="true" />
    </div>
  );
}
