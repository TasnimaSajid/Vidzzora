import { useId } from 'react';

// The double Z of the film splash (src/brand/VidzzoraFilmSplash), at rest: one top bar, two diagonals, one bottom bar,
// leaning the same way and carrying the same mint green gradient (the app's own green, since 19 Dec 2026).
// The three greens are --logo-1 to --logo-3 in styles/tokens.css: mint on dark and on pictures, deeper on light. Units are the splash's own: 72 wide, 50 tall.
const W = 72;
const H = 50;
const T = 11;
const SKEW = 0.16;
/** The two diagonals. They sit behind the bars and are a shade darker, like the folds of the film. */
const FOLDS = ['32,0 32,11 0,50 0,39', '72,0 72,11 40,50 40,39'];

export function Ribbon({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={className} viewBox={`0 0 ${W + H * SKEW} ${H}`} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}g`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={W} y2={H}>
          <stop offset="0" style={{ stopColor: 'var(--logo-1)' }} />
          <stop offset=".5" style={{ stopColor: 'var(--logo-2)' }} />
          <stop offset="1" style={{ stopColor: 'var(--logo-3)' }} />
        </linearGradient>
      </defs>
      <g transform={`matrix(1 0 ${-SKEW} 1 ${H * SKEW} 0)`}>
        {/* No dark overlay on the folds: it read as a black edge around the mark at small sizes. */}
        {FOLDS.map((points) => (
          <polygon key={points} points={points} fill={`url(#${id}g)`} />
        ))}
        <rect x="0" y="0" width={W} height={T} fill={`url(#${id}g)`} />
        <rect x="0" y={H - T} width={W} height={T} fill={`url(#${id}g)`} />
      </g>
    </svg>
  );
}

/** The Vidzzora mark: the double Z on its own, like a brand mark (since 19 Dec 2026 the "vid" and "ora" letters are
    gone). The name stays as the accessible label. `onImage` is kept for callers that sit on a picture. */
export function Logo({ size = 22, onImage = false }: { size?: number; onImage?: boolean }) {
  return (
    <span className={`logo logo--mark ${onImage ? 'on-image' : ''}`} style={{ fontSize: size * 1.45 }} role="img" aria-label="Vidzzora">
      <Ribbon className="ribbon" />
    </span>
  );
}
