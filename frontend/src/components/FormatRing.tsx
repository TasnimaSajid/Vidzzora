import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Link } from 'react-router';
import { FORMAT_CARDS } from '../brand/formats';
import { useMedia } from '../hooks/useMedia';
import { reducedMotion } from '../hooks/useScrollFx';
import { Icon } from './Icon';
import { MorphCard } from './MorphCard';
import { WarpCarousel, buttonBox, type WarpCard } from './WarpCarousel';
import './FormatRing.css';

const N = FORMAT_CARDS.length;
const wrap = (n: number) => ((n % N) + N) % N;
const focus = (at = '50% 50%') => at.split(' ').map((v) => parseFloat(v) / 100) as [number, number];

const CARDS: WarpCard[] = FORMAT_CARDS.map((f) => ({
  image: f.scenes[0].src,
  focus: focus(f.scenes[0].focus),
  title: f.title,
  byline: f.byline,
  action: f.action,
  stats: f.stats,
  glow: f.glow,
  label: `${f.title}: ${f.byline}. ${f.synopsis}`,
}));

/** The smallest size an open card can be and still hold its words, in pixels. On a phone the card grows to it. */
const OPEN_W = 300;
const OPEN_H = 430;

/**
 * The six formats on a ring of flipping cards. It turns by itself until the visitor points at it or presses pause.
 * Point at the front card, or tap it, and it opens: the picture draws back into a frame with more pictures to look
 * through, and the description comes up under it. The open card is a MorphCard laid exactly over the painted one.
 */
export function FormatRing() {
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [held, setHeld] = useState(false);
  const link = useRef<HTMLAnchorElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  // Pixels per card unit, the card that is standing still at the front (-1 while the ring turns), and what points at it.
  const [unit, setUnit] = useState(1.36);
  const [resting, setResting] = useState(-1);
  const [over, setOver] = useState(false);
  const [tapped, setTapped] = useState(false);
  const press = useRef<[number, number] | null>(null);
  // A phone shows little more than the front card, so there it comes to the middle promptly instead of drifting in.
  const narrow = useMedia('(max-width: 640px)');
  const card = FORMAT_CARDS[at];
  const wanted = over || tapped;
  const open = wanted && resting === at;

  // The button's words are painted on the card, so they turn with it. The real link lies over them while the card rests.
  const place = useCallback(
    (position: number, unit: number) => {
      setUnit(unit);
      setResting(Math.abs(position - Math.round(position)) < 0.012 ? wrap(Math.round(position)) : -1);
      const el = link.current;
      if (!el) return;
      const front = Math.round(position);
      const b = buttonBox(card.action);
      el.style.visibility = Math.abs(position - front) < 0.09 && wrap(front) === at ? 'visible' : 'hidden';
      el.style.left = `calc(50% + ${(b.x - 128) * unit}px)`;
      el.style.top = `calc(50% + ${(b.y - 160) * unit}px)`;
      el.style.width = `${b.w * unit}px`;
      el.style.height = `${b.h * unit}px`;
      el.style.borderRadius = `${7 * unit}px`;
    },
    [at, card.action],
  );

  // A tap anywhere else closes a card that was opened by a tap.
  useEffect(() => {
    if (!tapped) return;
    const away = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.fr-stage')) setTapped(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [tapped]);

  /** Whether the pointer is on the front card. An open card on a phone is larger than the painted one. */
  const onCard = (e: ReactPointerEvent) => {
    const r = stage.current?.getBoundingClientRect();
    if (!r) return false;
    const w = open ? Math.max(256 * unit, OPEN_W) : 256 * unit;
    const h = open ? Math.max(320 * unit, OPEN_H) : 320 * unit;
    return Math.abs(e.clientX - r.left - r.width / 2) < w / 2 && Math.abs(e.clientY - r.top - r.height / 2) < h / 2;
  };

  return (
    <div className="fr">
      <div
        ref={stage}
        className="fr-stage"
        onPointerMove={(e) => e.pointerType === 'mouse' && setOver(!e.buttons || open ? onCard(e) : false)}
        onPointerDown={(e) => {
          press.current = [e.clientX, e.clientY];
        }}
        onPointerUp={(e) => {
          const from = press.current;
          press.current = null;
          if (e.pointerType === 'mouse' || !from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 8) return;
          if ((e.target as Element).closest('a, button')) return;
          setTapped(onCard(e) && !tapped);
        }}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setHeld(true)}
        onPointerLeave={() => {
          setHeld(false);
          setOver(false);
        }}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      >
        <WarpCarousel cards={CARDS} index={at} onIndexChange={setAt} autoplay={playing && !held && !tapped} settle={wanted || narrow} interval={4} step={1} background="#0a0a0b" cover ariaLabel="Video formats" onFrame={place} />
        <Link ref={link} className="fr-hit" to={`/register?format=${card.format}`} aria-label={card.action} />
        <div
          className={`fr-face${resting === at ? '' : ' is-turning'}`}
          data-open={open}
          inert={!open}
          style={{
            width: open ? Math.max(256 * unit, OPEN_W) : 256 * unit,
            height: open ? Math.max(320 * unit, OPEN_H) : 320 * unit,
            ['--u' as string]: `${unit}px`,
          }}
        >
          <MorphCard
            key={card.title}
            title={card.title}
            byline={card.byline}
            synopsis={card.synopsis}
            stats={card.stats}
            scenes={card.scenes}
            action={card.action}
            to={`/register?format=${card.format}`}
            open={open}
            radius={13 * unit}
            titleSize={19 * unit}
          />
        </div>
      </div>
      <div className="fr-bar">
        <button type="button" className="fr-ctl" aria-label="Previous format" onClick={() => setAt(wrap(at - 1))}>
          <Icon name="chevron-left" size={18} />
        </button>
        <div className="fr-dots">
          {FORMAT_CARDS.map((f, i) => (
            <button key={f.title} type="button" aria-label={f.title} aria-current={i === at} onClick={() => setAt(i)}>
              <span />
            </button>
          ))}
        </div>
        <button type="button" className="fr-ctl" aria-label="Next format" onClick={() => setAt(wrap(at + 1))}>
          <Icon name="chevron-right" size={18} />
        </button>
        <button type="button" className="fr-ctl" aria-label={playing ? 'Pause the cards' : 'Play the cards'} onClick={() => setPlaying(!playing)}>
          <Icon name={playing ? 'pause' : 'play'} size={16} />
        </button>
      </div>
    </div>
  );
}
