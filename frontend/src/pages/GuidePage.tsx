import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { ProjectStatus } from '../api/types';
import { HOW_VIDEO, clock, pad, still } from '../brand/showcase';
import { PageHead, StatusBadge } from '../components/Bits';
import { Icon } from '../components/Icon';
import { Player } from '../components/Player';
import '../styles/guide.css';

/* How to use Vidzzora, as a tour (28 Dec 2026). One real video, the lost-girl storybook, is followed through the five
   steps on a small screen that plays like a trailer: it moves on by itself, and every button on it can be pressed.
   Nothing on the screen touches the person's own videos; it is a model of the app, built from that video's own
   sentence, lines, paintings and finished film (src/brand/showcase.ts). */

const V = HOW_VIDEO;
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Button names here are the ones on the buttons themselves. Change them together. `secs` is how long the tour rests on the step. */
const STEPS: { title: string; secs: number; text: ReactNode }[] = [
  {
    title: 'Say what the video is about',
    secs: 8,
    text: (
      <>
        Press <strong>New video</strong>, write one sentence and pick a style. The style decides how the script is written, who reads it and how the
        pictures look. You can also set the length, from half a minute to 30 minutes. Then press <strong>Create project</strong>.
      </>
    ),
  },
  {
    title: 'Read the script and approve it',
    secs: 9,
    text: (
      <>
        Press <strong>Write the script</strong> and Vidzzora writes it scene by scene. Edit any line, add a scene or rewrite the whole script. You can
        also choose the voice here. When you like it, press <strong>Approve script</strong>.
      </>
    ),
  },
  {
    title: 'Start the render',
    secs: 9,
    text: (
      <>
        Press <strong>Start render</strong>. Vidzzora records the voice and makes a picture for each scene, then waits for you.
      </>
    ),
  },
  {
    title: 'Check the pictures',
    secs: 9,
    text: (
      <>
        If one does not fit, press <strong>New picture</strong> to try again, or <strong>Change prompt</strong> to say what it should show. Press{' '}
        <strong>Accept pictures</strong> and the video is put together with captions and camera moves.
      </>
    ),
  },
  {
    title: 'Watch it and post it',
    secs: 7,
    text: 'Play the finished video, check its title and description, then post it now or schedule it. You can also download it.',
  },
];

const MORE = [
  {
    icon: 'image',
    title: 'Connect Cloudflare for your pictures',
    text: 'Do this before your first video. A free Cloudflare account gives you about 95 pictures a day.',
    to: '/images',
    link: 'Open Images',
  },
  {
    icon: 'channel',
    title: 'Connect YouTube',
    text: 'Sign in with Google once. After that, Vidzzora can post finished videos to your channel.',
    to: '/channels',
    link: 'Open Channels',
  },
  {
    icon: 'mic',
    title: 'Use your own voice',
    text: "Record yourself for half a minute and Vidzzora reads your videos in a copy of your voice. You can also read a script yourself on the video's page.",
    to: '/voice',
    link: 'Open Voice',
  },
  {
    icon: 'repeat',
    title: 'Make one video a day',
    text: 'Give Vidzzora a list of topics and a posting time. It makes each video the day before, and posts it once you have watched it and approved it.',
    to: '/schedules',
    link: 'Open Schedules',
  },
  { icon: 'calendar', title: 'See what is booked', text: 'Every booked and finished upload, sorted by day.', to: '/uploads', link: 'Open Uploads' },
];

/** In the order a video passes through them; Failed can happen at any point, so it stands apart at the end. */
const STATES: [ProjectStatus, string][] = [
  ['DRAFT', 'It has no script yet. Write one.'],
  ['SCRIPTED', 'The script is waiting for you to approve it.'],
  ['APPROVED', 'The script is approved. Start the render.'],
  ['RENDERING', 'Vidzzora is making it. There is nothing to do.'],
  ['IMAGES_REVIEW', 'The pictures are waiting for you to check them.'],
  ['READY', 'It is finished. Watch it, post it or download it.'],
  ['PUBLISHED', 'It is on YouTube.'],
  ['FAILED', 'Something stopped it. Open it to see why, then render again.'],
];

/** Runs `fn` once, `ms` after the scene opens, while the tour is playing by itself. */
function useAuto(on: boolean, ms: number, fn: () => void) {
  const f = useRef(fn);
  f.current = fn;
  useEffect(() => {
    if (!on) return;
    const id = window.setTimeout(() => f.current(), ms);
    return () => window.clearTimeout(id);
  }, [on, ms]);
}

type SceneProps = {
  /** The tour is playing by itself, so the scene presses its own buttons. */
  auto: boolean;
  /** The person pressed something: stop moving on by itself. */
  hold: () => void;
  /** Go to the next step. */
  next: () => void;
};

/* ---- Step 1: the sentence, the style and the length ---- */

const STYLES = [
  { name: 'Storybook', art: 'storybook' },
  { name: 'Story', art: 'story-time' },
  { name: 'Timeline', art: 'ancient-history' },
  { name: 'Book review', art: 'book-reviews' },
  { name: 'Stickman story', art: 'stickman-stories' },
  { name: 'Explainer', art: 'code-explainers' },
];
const LENGTHS = [0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30];

function SayScene({ hold, next }: SceneProps) {
  const [typed, setTyped] = useState(() => (reduced() ? V.topic.length : 0));
  const [style, setStyle] = useState(0);
  const [len, setLen] = useState(5);
  useEffect(() => {
    if (typed >= V.topic.length) return;
    const id = window.setTimeout(() => setTyped((n) => n + 1), typed === 0 ? 500 : 42);
    return () => window.clearTimeout(id);
  }, [typed]);
  const minutes = LENGTHS[len];
  // A picture about every eight seconds, as on the landing page (brand/formats.ts).
  const pictures = Math.round((minutes * 60) / 8);
  const length = minutes < 1 ? '30 seconds' : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;

  return (
    <div className="gs gs-say">
      <div className="gs-field">
        <span className="gs-label">Your sentence</span>
        <p className="gs-typed">
          <span className="sr-only">{V.topic}</span>
          <span aria-hidden="true">{V.topic.slice(0, typed)}</span>
          <i className={`gs-caret ${typed >= V.topic.length ? 'is-rest' : ''}`} aria-hidden="true" />
        </p>
      </div>

      <div role="group" aria-label="Style" className="gs-styles">
        {STYLES.map((s, i) => (
          <button
            key={s.art}
            type="button"
            className="gs-style"
            aria-pressed={i === style}
            onClick={() => {
              hold();
              setStyle(i);
            }}
          >
            <img src={`/art/styles/${s.art}.jpg`} alt="" loading="lazy" />
            <span>{s.name}</span>
          </button>
        ))}
      </div>

      <div className="gs-foot">
        <label className="gs-length">
          <span className="gs-label">Length</span>
          <input
            type="range"
            min={0}
            max={LENGTHS.length - 1}
            step={1}
            value={len}
            onChange={(e) => {
              hold();
              setLen(Number(e.target.value));
            }}
            aria-valuetext={`${length}, about ${pictures} pictures`}
            style={{ '--at': `${(len / (LENGTHS.length - 1)) * 100}%` } as CSSProperties}
          />
          <span className="gs-length-say">
            <strong>{length}</strong> · about {pictures} pictures
          </span>
        </label>
        <button type="button" className="btn btn-primary" onClick={next}>
          Create project
        </button>
      </div>
    </div>
  );
}

/* ---- Step 2: the script ---- */

function ScriptScene({ auto, hold, next }: SceneProps) {
  const [approved, setApproved] = useState(false);
  useAuto(auto && !approved, 6800, () => setApproved(true));
  const moveOn = useRef(false);
  useEffect(() => {
    if (!approved || !moveOn.current) return;
    const id = window.setTimeout(next, 900);
    return () => window.clearTimeout(id);
  }, [approved, next]);

  return (
    <div className={`gs gs-script ${approved ? 'is-approved' : ''}`}>
      <div className="gs-row">
        <p className="gs-topic">{V.topic}</p>
        <StatusBadge status={approved ? 'APPROVED' : 'SCRIPTED'} />
      </div>
      <ol className="gs-lines">
        {V.scenes.map((s, i) => (
          <li key={s.n} style={{ '--i': i } as CSSProperties}>
            <span className="mono">{pad(s.n)}</span>
            <span>{s.line}</span>
          </li>
        ))}
      </ol>
      <div className="gs-foot is-end">
        <button
          type="button"
          className="btn btn-primary"
          disabled={approved}
          onClick={() => {
            hold();
            moveOn.current = true;
            setApproved(true);
          }}
        >
          <Icon name="check" size={16} /> {approved ? 'Approved' : 'Approve script'}
        </button>
      </div>
    </div>
  );
}

/* ---- Step 3: the render ---- */

function RenderScene({ auto, hold, next }: SceneProps) {
  const total = V.scenes.length;
  // -1: not started. 0 to total: how many pictures are made.
  const [made, setMade] = useState(-1);
  const moveOn = useRef(false);
  useAuto(auto && made < 0, 900, () => setMade(0));
  useEffect(() => {
    if (made < 0) return;
    if (made >= total) {
      if (!moveOn.current) return;
      const id = window.setTimeout(next, 1400);
      return () => window.clearTimeout(id);
    }
    const id = window.setTimeout(() => setMade((n) => n + 1), 820);
    return () => window.clearTimeout(id);
  }, [made, total, next]);
  const done = made >= total;
  const share = made < 0 ? 0 : made / total;

  return (
    <div className="gs gs-render">
      <div className="gs-row">
        <p className="gs-label">Voice</p>
        <StatusBadge status={made < 0 ? 'APPROVED' : done ? 'IMAGES_REVIEW' : 'RENDERING'} />
      </div>
      <div className={`gs-wave ${made >= 0 && !done ? 'is-live' : ''}`} aria-hidden="true">
        {V.wave.map((w, i) => (
          <i key={i} className={i < share * V.wave.length ? 'is-on' : ''} style={{ '--h': w, '--i': i } as CSSProperties} />
        ))}
      </div>
      <ul className="gs-tiles" aria-label="Pictures">
        {V.scenes.map((s, i) => (
          <li key={s.n} className={i < made ? 'is-made' : i === made ? 'is-making' : ''}>
            <img src={still(V.slug, s.n)} alt={i < made ? `Picture ${s.n}` : ''} loading="lazy" />
            <span className="mono">{pad(s.n)}</span>
          </li>
        ))}
      </ul>
      <div className="gs-foot">
        <p className="gs-say" aria-live="polite">
          {made < 0 ? 'Nothing is made yet.' : done ? 'All six pictures are made. Vidzzora waits for you.' : `Making picture ${Math.min(total, made + 1)} of ${total}`}
        </p>
        <button
          type="button"
          className="btn btn-primary"
          disabled={made >= 0}
          onClick={() => {
            hold();
            moveOn.current = true;
            setMade(0);
          }}
        >
          <Icon name="play" size={15} /> Start render
        </button>
      </div>
    </div>
  );
}

/* ---- Step 4: the pictures ---- */

function CheckScene({ auto, hold, next }: SceneProps) {
  const [picked, setPicked] = useState(2);
  const [busy, setBusy] = useState<number | null>(null);
  // A new picture is shown as the same painting seen the other way round: this screen makes no real pictures.
  const [turned, setTurned] = useState<boolean[]>(() => V.scenes.map(() => false));
  const repaint = () => setBusy((b) => b ?? picked);
  useEffect(() => {
    if (busy === null) return;
    const id = window.setTimeout(() => {
      setTurned((t) => t.map((x, i) => (i === busy ? !x : x)));
      setBusy(null);
    }, 1300);
    return () => window.clearTimeout(id);
  }, [busy]);
  useAuto(auto, 2200, repaint);

  return (
    <div className="gs gs-check">
      <div className="gs-row">
        <p className="gs-label">Pick a picture that does not fit</p>
        <StatusBadge status="IMAGES_REVIEW" />
      </div>
      <div role="group" aria-label="Pictures" className="gs-tiles is-pick">
        {V.scenes.map((s, i) => (
          <button
            key={s.n}
            type="button"
            className={`${busy === i ? 'is-making' : 'is-made'} ${turned[i] ? 'is-turned' : ''}`}
            aria-pressed={i === picked}
            aria-label={`Picture ${pad(s.n)}`}
            onClick={() => {
              hold();
              setPicked(i);
            }}
          >
            <img src={still(V.slug, s.n)} alt="" loading="lazy" />
            <span className="mono">{pad(s.n)}</span>
          </button>
        ))}
      </div>
      <div className="gs-foot">
        <button
          type="button"
          className="btn"
          disabled={busy !== null}
          onClick={() => {
            hold();
            repaint();
          }}
        >
          <Icon name="refresh" size={14} /> New picture
        </button>
        <button type="button" className="btn btn-primary" onClick={next}>
          <Icon name="check" size={16} /> Accept pictures
        </button>
      </div>
    </div>
  );
}

/* ---- Step 5: the finished video ---- */

function WatchScene({ hold }: SceneProps) {
  return (
    <div className="gs gs-watch" onPlayCapture={hold}>
      <Player src={`/showcase/proof/${V.slug}.mp4`} poster="/landing/how/finished.jpg?v=3" label={`${V.topic}: the finished storybook video, with sound`} />
      <div className="gs-row">
        <div className="gs-film">
          <p className="gs-topic">{V.topic}</p>
          <p className="gs-label">
            {V.style} · {clock(V.duration)}
          </p>
        </div>
        <StatusBadge status="PUBLISHED" />
      </div>
    </div>
  );
}

const SCENES = [SayScene, ScriptScene, RenderScene, CheckScene, WatchScene];

/** The tour: the five steps beside a screen that acts each one out. */
function Tour() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(() => !reduced());
  const [seen, setSeen] = useState(false);
  const [calm] = useState(reduced);
  const stage = useRef<HTMLDivElement>(null);
  const last = STEPS.length - 1;

  // The tour only runs while its screen is in view, so nobody scrolls back to find it three steps on.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => setSeen(es.some((e) => e.isIntersecting)), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const hold = () => setPlaying(false);
  const next = () => setStep((s) => Math.min(last, s + 1));
  const pick = (i: number) => {
    setPlaying(false);
    setStep(i);
  };
  const toggle = () => {
    if (!playing && step === last) setStep(0);
    setPlaying(!playing);
  };
  const ended = () => {
    if (step < last) setStep(step + 1);
    else setPlaying(false);
  };

  const Scene = SCENES[step];
  const glow = V.scenes[Math.min(step, V.scenes.length - 1)].glow;
  const again = !playing && step === last;

  return (
    <section className="gd" aria-label="Make a video, step by step">
      <ol className="gd-rail">
        {STEPS.map((s, i) => (
          <li key={s.title} className={i === step ? 'is-on' : i < step ? 'is-done' : ''}>
            <button type="button" onClick={() => pick(i)} aria-current={i === step ? 'step' : undefined}>
              <span className="gd-n" aria-hidden="true">
                {i < step ? <Icon name="check" size={14} /> : i + 1}
              </span>
              <span className="gd-t">{s.title}</span>
            </button>
            <div className="gd-more">
              <p>{s.text}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="gd-stage" data-theme="dark" ref={stage} style={{ '--glow': glow } as CSSProperties}>
        <div className="gd-bars" aria-hidden="true">
          {STEPS.map((s, i) => (
            <span key={s.title} className={i < step ? 'is-done' : ''}>
              {i === step && !calm && (
                <i
                  key={step}
                  style={{ animationDuration: `${s.secs}s`, animationPlayState: playing && seen ? 'running' : 'paused' }}
                  onAnimationEnd={ended}
                />
              )}
            </span>
          ))}
        </div>
        <div className="gd-top">
          <p className="mono">
            Step {step + 1} of {STEPS.length}
          </p>
          {!calm && (
            <button type="button" className="gd-play" onClick={toggle}>
              <Icon name={playing ? 'pause' : again ? 'refresh' : 'play'} size={14} />
              {playing ? 'Pause the tour' : again ? 'Play the tour again' : 'Play the tour'}
            </button>
          )}
        </div>
        <div className="gd-scene" key={step}>
          <Scene auto={playing && seen} hold={hold} next={next} />
        </div>
      </div>

      <div className="gd-cap" aria-live="polite">
        <h2>{STEPS[step].title}</h2>
        <p>{STEPS[step].text}</p>
      </div>
    </section>
  );
}

/** What each status means: the path a video takes, one stop at a time. */
function Statuses() {
  const [at, setAt] = useState(0);
  return (
    <section className="guide-part" aria-labelledby="guide-states-h">
      <h2 id="guide-states-h">What each status means</h2>
      <div className="gst">
        <div role="group" aria-label="Statuses" className="gst-track">
          {STATES.map(([status], i) => (
            <button key={status} type="button" className={status === 'FAILED' ? 'is-apart' : ''} aria-pressed={i === at} onClick={() => setAt(i)}>
              <StatusBadge status={status} />
            </button>
          ))}
        </div>
        <p className="gst-say" aria-live="polite" key={at}>
          {STATES[at][1]}
        </p>
      </div>
    </section>
  );
}

/** How to use Vidzzora: the five steps of a video as a tour, what else there is, and what each status means. */
export function GuidePage() {
  return (
    <>
      <PageHead art="spring" title="How to use Vidzzora" sub="From one sentence to a video on YouTube, in five steps." />

      <Tour />

      <section className="guide-part" aria-labelledby="guide-more-h">
        <h2 id="guide-more-h">Do more</h2>
        <ul className="guide-more">
          {MORE.map((m) => (
            <li key={m.to}>
              <Link to={m.to}>
                <span className="guide-more-icon">
                  <Icon name={m.icon} size={20} />
                </span>
                <h3>{m.title}</h3>
                <p>{m.text}</p>
                <span className="guide-more-go">
                  {m.link} <Icon name="arrow-right" size={16} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <Statuses />
    </>
  );
}
