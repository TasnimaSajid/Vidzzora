import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useAuth } from '../context/AuthContext';
import { Icon } from '../components/Icon';
import { Logo } from '../components/Logo';
import { SeasonsHero } from '../components/SeasonsHero';
import { HowItWorks } from '../components/HowItWorks';
import { FormatRing } from '../components/FormatRing';
import { FilmAbout } from '../components/FilmAbout';
import { Loading } from '../components/States';
import { FAQ } from '../brand/faq';
import { SHOWCASE, clock, pad, still } from '../brand/showcase';
import '../components/ClosingParallax.css';
import '../styles/landing-pika.css';
import '../styles/landing-motion.css';
import '../styles/landing-night.css';
import { reducedMotion, useCursorDepth, useScrollFx } from '../hooks/useScrollFx';

/* The landing page, third pass (21 Dec 2026), rebuilt after a section-by-section review of pika.art, in Vidzzora's
   own words and pictures. Pika's lessons used here: a warm light page with framed media blocks; one display face in
   capitals for headlines; a framed hero whose one job is a large white field with ready ideas; real output shown big
   on one stage with a strip of thumbnails under it (Pika's Styles block) instead of a 3D carousel; pill tabs to pick
   between examples; a closing frame with one short call. The earlier pages are in snapshots/2026-12-19-*. */
/** Logged-out visitors see the landing page; logged-in ones go straight to their studio. */
export function HomeRoute() {
  const { user, loading } = useAuth();
  if (loading) return <Loading text="Checking your session…" />;
  if (user) return <Navigate to="/dashboard" replace />;
  return <LandingPage />;
}

/** M7: every section headline rises once from behind a mask when it first comes into view. */
function useHeadlineEntrances() {
  useEffect(() => {
    const heads = Array.from(document.querySelectorAll<HTMLElement>('.lp3 .lp3-h2, .lp3 .end3-h'));
    if (reducedMotion()) return;
    heads.forEach((h) => h.classList.add('rv'));
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-in');
            io.unobserve(e.target);
          }
        }),
      { rootMargin: '0px 0px -12% 0px' },
    );
    heads.forEach((h) => io.observe(h));

    // 25 Dec: what sits around the headlines follows them in, one after another: it rises a little and comes into
    // focus, once. The classes come off afterwards so nothing here changes how these parts behave at rest.
    const parts = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.lp3 .lp3-kicker, .lp3 .lp3-lede, .lp3 .lp3-tabs, .lp3 .faq3-list > details, .lp3 .end3-in > p, .lp3 .end3-form, .lp3 .lp3-foot-in',
      ),
    );
    parts.forEach((el) => el.classList.add('mv'));
    const timers: number[] = [];
    const io2 = new IntersectionObserver(
      (es) => {
        es.filter((e) => e.isIntersecting).forEach((e, i) => {
          const el = e.target as HTMLElement;
          el.style.setProperty('--d', `${0.12 + i * 0.08}s`);
          el.classList.add('is-in');
          io2.unobserve(el);
          timers.push(
            window.setTimeout(() => {
              el.classList.remove('mv', 'is-in');
              el.style.removeProperty('--d');
            }, 1900 + i * 80),
          );
        });
      },
      // No bottom margin: the footer is the last thing on the page and could never rise past one.
      { rootMargin: '0px' },
    );
    parts.forEach((el) => io2.observe(el));
    return () => {
      io.disconnect();
      io2.disconnect();
      timers.forEach((t) => window.clearTimeout(t));
      parts.forEach((el) => el.classList.remove('mv', 'is-in'));
    };
  }, []);
}

/** M2: a framed picture opens from a slightly smaller rounded window as it arrives (once; never on the way back). */
function useFrameReveal() {
  const ref = useRef<HTMLDivElement>(null);
  useScrollFx(ref, 'enter', { name: '--e', once: true });
  return ref;
}

export function LandingPage() {
  const navigate = useNavigate();
  useHeadlineEntrances();
  // The sentence travels with the visitor: through sign-up and into the new video form.
  // With nothing typed, sign-up still ends in the new video form.
  const start = (topic: string) => navigate(topic ? `/register?topic=${encodeURIComponent(topic)}` : '/register?start=video');

  return (
    <div className="site lp3" data-theme="dark">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <LandNav />

      <main id="main">
        <SeasonsHero onStart={start} />
        <Showcase />
        <HowItWorks />
        <Formats />
        <FilmAbout />
        <Faq />
        <Closing onStart={start} />
      </main>

      <footer className="lp3-foot">
        <div className="wrap lp3-foot-in">
          <Logo size={18} />
          <nav aria-label="Account and legal">
            <Link to="/login">Log in</Link>
            <Link to="/register">Create account</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

const LINKS = [
  { label: 'Examples', href: '#examples' },
  { label: 'How it works', href: '#how' },
  { label: 'Formats', href: '#formats' },
  { label: 'Questions', href: '#faq' },
];

/** Pika-like bar: the mark on the left, the page's chapters in the middle, and the account links on the right. It
    sits on the hero picture in white, and turns to the page colour once the page scrolls. */
function LandNav() {
  const [scrolled, setScrolled] = useState(false);
  const [light, setLight] = useState(false);
  const [open, setOpen] = useState(false);
  // 26 Dec, Tasnima: the links step out of the way while the page is being scrolled and come back when it rests;
  // a pointer near the top of the window keeps them there.
  const [away, setAway] = useState(false);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let t = 0;
    let near = false;
    const rest = () => setAway(false);
    const scroll = () => {
      if (near) return;
      setAway(true);
      window.clearTimeout(t);
      t = window.setTimeout(rest, 650);
    };
    const move = (e: MouseEvent) => {
      near = e.clientY < 96;
      if (near) {
        window.clearTimeout(t);
        rest();
      }
    };
    window.addEventListener('scroll', scroll, { passive: true });
    window.addEventListener('mousemove', move, { passive: true });
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('scroll', scroll);
      window.removeEventListener('mousemove', move);
    };
  }, []);
  useEffect(() => {
    // Clear for as long as any of the hero picture is under the bar, solid only once it has gone, so the bar never
    // sits as a dark slab on the carriage. The hero fades its own closing field as it leaves, so nothing mixes with
    // the bar's words on the way up.
    const on = () => {
      const hero = document.querySelector('.sn');
      setScrolled(hero ? hero.getBoundingClientRect().bottom < 76 : window.scrollY > window.innerHeight * 0.7);
      // Dark lettering while the bar rests on a light section.
      const under = Array.from(document.querySelectorAll('[data-tone="light"]'), (el) => el.getBoundingClientRect());
      setLight(under.some((r) => r.top < 40 && r.bottom > 40));
      // 26 Dec, Tasnima: once the footer is showing, the whole bar steps away; the footer carries the same links.
      const foot = document.querySelector('.lp3-foot');
      setGone(!!foot && foot.getBoundingClientRect().top < window.innerHeight - 40);
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <header className={`ln ${scrolled ? 'is-solid' : ''} ${light ? 'is-light' : ''} ${open ? 'is-open' : ''} ${away && !open ? 'is-away' : ''} ${gone && !open ? 'is-gone' : ''}`}>
      <div className="ln-in">
        <Link to="/" className="ln-brand" aria-label="Vidzzora home">
          <Logo size={20} />
        </Link>
        <nav className="ln-links" aria-label="Page sections">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href}>
              {l.label}
            </a>
          ))}
        </nav>
        <div className="ln-act">
          <Link to="/login" className="ln-login">
            Log in
          </Link>
          <Link to="/register" className="ln-cta">
            Start free
          </Link>
          <button type="button" className="ln-menu" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name={open ? 'x' : 'rows'} size={20} />
          </button>
        </div>
      </div>
      {open && (
        <nav className="ln-panel" aria-label="Menu">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} onClick={() => setOpen(false)}>
              {l.label}
            </a>
          ))}
          <Link to="/login" onClick={() => setOpen(false)}>
            Log in
          </Link>
        </nav>
      )}
    </header>
  );
}

/** The proof, Pika's Styles block in Vidzzora's terms: pick a video with the pill tabs, its six paintings play on one
    big stage with the line each was made for, the strip under it jumps to any of them, and "Watch the video" plays the
    finished film in the same frame. */
function Showcase() {
  const [vi, setVi] = useState(0);
  const [at, setAt] = useState(0);
  const [watch, setWatch] = useState(false);
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [seen, setSeen] = useState(false);
  const frame = useFrameReveal();
  const v = SHOWCASE[vi];
  const scene = v.scenes[at] ?? v.scenes[0];

  // M3: the paintings only advance while the stage is on screen.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => setSeen(es.some((e) => e.isIntersecting)), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, [frame]);

  useEffect(() => {
    if (!playing || watch || !seen) return;
    const t = window.setTimeout(() => setAt((a) => (a + 1) % v.scenes.length), 4200);
    return () => window.clearTimeout(t);
  }, [playing, watch, seen, at, v.scenes.length]);

  const pick = (i: number) => {
    setVi(i);
    setAt(0);
    setWatch(false);
  };

  return (
    <section id="examples" className="lp3-sec sc" aria-labelledby="sc-h">
      <div className="wrap lp3-head">
        <h2 id="sc-h" className="lp3-h2">
          Every line gets its own painting
        </h2>
        <p className="lp3-lede">Five videos, each from one sentence.</p>
        <div className="lp3-tabs" role="tablist" aria-label="Example videos">
          {SHOWCASE.map((s, i) => (
            <button key={s.slug} type="button" role="tab" aria-selected={i === vi} className={i === vi ? 'is-on' : ''} onClick={() => pick(i)}>
              {s.style}
            </button>
          ))}
        </div>
      </div>

      <div className="sc-stage-wrap">
        <div className="sc-stage rv-frame" ref={frame} data-kind={v.slug === 'css-tricks-code' ? 'code' : undefined}>
          {watch ? (
            <video key={v.slug} className="sc-video" src={`/showcase/proof/${v.slug}.mp4`} poster={`/showcase/proof/${v.slug}.jpg`} controls autoPlay playsInline />
          ) : (
            <>
              <div className="sc-pics">
              {v.scenes.map((s, i) => (
                <img key={`${v.slug}-${s.n}`} className={`sc-pic ${i === at ? 'is-on' : ''}`} src={still(v.slug, s.n)} alt={i === at ? `Painting ${s.n} of ${v.scenes.length}: ${s.line}` : ''} loading={i === 0 ? 'eager' : 'lazy'} />
              ))}
              <div className="sc-shade" aria-hidden="true" />
              </div>
              <div className="sc-cap" aria-live="polite">
                <p className="sc-topic">“{v.topic}”</p>
                <p className="sc-line" key={`${v.slug}-${at}`}>
                  <span className="lp-sr">{scene.line}</span>
                  {scene.line.split(' ').map((w, i) => (
                    <span key={i} aria-hidden="true" style={{ animationDelay: `${0.25 + i * 0.045}s` }}>
                      {w}{' '}
                    </span>
                  ))}
                </p>
              </div>
              <div className="sc-bar">
                <button type="button" className="sc-ctl" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause the paintings' : 'Play the paintings'} aria-pressed={!playing}>
                  <Icon name={playing ? 'pause' : 'play'} size={16} />
                </button>
                <ol className="sc-thumbs" aria-label="Paintings">
                  {v.scenes.map((s, i) => (
                    <li key={s.n}>
                      <button type="button" className={i === at ? 'is-on' : ''} onClick={() => setAt(i)} aria-label={`Painting ${pad(s.n)}`} aria-current={i === at}>
                        <img src={still(v.slug, s.n)} alt="" loading="lazy" />
                        <span>{pad(s.n)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                <button type="button" className="sc-watch" onClick={() => setWatch(true)}>
                  <Icon name="play" size={14} /> Watch the video · {clock(v.duration)}
                </button>
              </div>
            </>
          )}
        </div>
        {watch && (
          <div className="wrap sc-after">
            <p>
              “{v.topic}” · {v.style} · {v.scenes.length} scenes · {clock(v.duration)}
            </p>
            <button type="button" className="lp3-pill lp3-pill--quiet" onClick={() => setWatch(false)}>
              Back to the paintings
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** M5: the formats as a ring of flipping cards: the front one is sharp, its neighbours are turned away and blurred. */
function Formats() {
  return (
    <section id="formats" className="lp3-sec fm" aria-labelledby="formats-h">
      <div className="wrap lp3-head">
        <p className="lp3-kicker">Formats</p>
        <h2 id="formats-h" className="lp3-h2">
          A format for every story
        </h2>
        <p className="lp3-lede">Each one has its own way of writing, its own picture style and its own pace. Pick one to start.</p>
      </div>
      <FormatRing />
    </section>
  );
}

/** Answers at the moment of doubt, before the last call (Pika, LTX and Flow all end this way). The text is in brand/faq.ts. */
function Faq() {
  return (
    <section id="faq" className="lp3-sec faq3" aria-labelledby="faq-h">
      <div className="wrap faq3-in">
        <h2 id="faq-h" className="lp3-h2">
          Questions
        </h2>
        <div className="faq3-list">
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>
                {f.q}
                <Icon name="plus" size={18} />
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/** M6, the last call: back at the lake from the first screen, now at night. As it arrives the frame opens from a small
    rounded window to nearly the full screen, the dock rises into place (the hero's dolly in reverse) and two lanterns
    lift off. The headline sits behind the girl, the field in front. A mouse adds the same few pixels of depth. */
function Closing({ onStart }: { onStart: (topic: string) => void }) {
  const [topic, setTopic] = useState('');
  const root = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  useScrollFx(root, 'enter', { name: '--e' });
  useCursorDepth(frame);
  return (
    <section className="end3" aria-labelledby="closing-h" ref={root}>
      <div className="end3-frame" ref={frame}>
        {/* 26 Dec: phones get an upright painting of the same scene, so the whale is whole instead of a slice of the wide one. */}
        <picture style={{ display: 'contents' }}>
          <source media="(max-width: 700px)" srcSet="/landing/new/hero-c-tall.jpg?v=2" />
          <img className="end3-pic end3-pic--whale" src="/landing/new/hero-c.jpg" alt="" loading="lazy" />
        </picture>
        <div className="end3-shade" aria-hidden="true" />
        <div className="end3-in">
          <h2 id="closing-h" className="end3-h">
            Make your first video
          </h2>
          <p>Start with a sentence. Leave with a film only you would have thought of.</p>
          <form
            className="end3-form"
            onSubmit={(e) => {
              e.preventDefault();
              onStart(topic.trim());
            }}
          >
            <input aria-label="What is your video about?" placeholder="What is your video about?" value={topic} onChange={(e) => setTopic(e.target.value)} autoComplete="off" />
            <button type="submit">Make this video</button>
          </form>
        </div>
      </div>
    </section>
  );
}
