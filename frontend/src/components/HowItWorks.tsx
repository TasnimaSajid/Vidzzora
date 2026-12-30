import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { reducedMotion, useScrollFx } from '../hooks/useScrollFx';
import { HOW_VIDEO, pad, still } from '../brand/showcase';
import { Player } from './Player';
import './HowItWorks.css';
import './HowDemo.css';

/* How it works, second pass (19 Dec 2026): one real video followed from its sentence to the finished film, as a
   storyboard. On a wide screen the steps scroll on the left while one stage stays in view on the right and changes
   with them; on a phone every step carries its own stage. Everything shown is the storybook video made in the app
   (src/brand/showcase.ts): its sentence, its six lines, its six paintings, a moving shot cut from it
   (public/landing/how/move.mp4) and the finished film. */

// 27 Dec: the examples moved on to other videos, but Tasnima asked for this section to keep following the lost-girl one.
const V = HOW_VIDEO;

function Write() {
  return (
    <div className="hw-stage hw-write">
      <p className="hw-label">Your sentence</p>
      <p className="hw-sentence">{V.topic}</p>
      <p className="hw-label">The script</p>
      <ol className="hw-lines">
        {V.scenes.map((s) => (
          <li key={s.n}>
            <span className="hw-n">{pad(s.n)}</span>
            <span>{s.line}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Paint() {
  return (
    <div className="hw-stage hw-paint">
      <ul className="hw-grid">
        {V.scenes.map((s) => (
          <li key={s.n}>
            <img src={still(V.slug, s.n)} alt={`Painting for line ${s.n}`} loading="lazy" />
            <span className="hw-n">{pad(s.n)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Move({ active }: { active: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (active) v.play().catch(() => undefined);
    else v.pause();
  }, [active]);
  return (
    <div className="hw-stage hw-move">
      <video ref={ref} src="/landing/how/move.mp4?v=3" poster="/landing/how/move.jpg?v=3" muted loop playsInline preload="metadata" aria-label="Scene five of the storybook video as the camera moves through it" />
    </div>
  );
}

function Finish() {
  return (
    <div className="hw-stage hw-finish">
      <Player src={`/showcase/proof/${V.slug}.mp4`} poster="/landing/how/finished.jpg?v=3" label={`${V.topic}: the finished storybook video, with sound`} />
    </div>
  );
}

type Step = { verb: string; title: string; text: string; stage: (active: boolean) => ReactNode };
const STEPS: Step[] = [
  {
    verb: 'Write',
    title: 'One sentence becomes a script.',
    text: 'Vidzzora turns the sentence into a script, one line for each scene. You read it and change any line before a single picture is made.',
    stage: () => <Write />,
  },
  {
    verb: 'Paint',
    title: 'Every line is painted.',
    text: 'Each line gets its own painting in the style you picked, with the same girl in the same cardigan from the first scene to the last. Repaint any you don’t like.',
    stage: () => <Paint />,
  },
  {
    verb: 'Move',
    title: 'The camera moves through each painting.',
    text: 'Slow pushes and pans bring every still to life, timed to the line it belongs to.',
    stage: (active) => <Move active={active} />,
  },
  {
    verb: 'Narrate and post',
    title: 'A narrator reads it, then it goes to YouTube.',
    text: 'Pick one of eight voices, or use your own. Captions are added, and Vidzzora posts the video to your channel at the time you choose. Press play to hear this one.',
    stage: () => <Finish />,
  },
];

/** Which demo to show: the scroll-driven one on a wide screen with motion allowed, the stacked steps otherwise. */
export function HowItWorks() {
  const [demo] = useState(() => !reducedMotion() && window.matchMedia('(min-width: 1024px)').matches);
  return demo ? <HowDemo /> : <HowStacked />;
}

function HowHead() {
  return (
    <div className="lp3-head">
      <p className="lp3-kicker">How it works</p>
      <h2 id="how-h" className="lp3-h2">
        From one sentence to YouTube
      </h2>
      <p className="lp3-lede">Follow one real video, from the words “{V.topic}”.</p>
    </div>
  );
}

function HowStacked() {
  const [at, setAt] = useState(0);
  // One set of stages at a time: beside the steps on a wide screen, inside each step on a narrow one.
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 900px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const refs = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setAt(Number((e.target as HTMLElement).dataset.i));
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    refs.current.forEach((n) => n && io.observe(n));
    return () => io.disconnect();
  }, []);

  return (
    <section id="how" className="lp3-sec wrap hw" aria-labelledby="how-h">
      <HowHead />
      <div className="hw-body">
        <ol className="hw-steps">
          {STEPS.map((s, i) => (
            <li
              key={s.verb}
              data-i={i}
              ref={(n) => {
                refs.current[i] = n;
              }}
              className={`hw-step ${i === at ? 'is-on' : ''}`}
            >
              <p className="hw-verb">
                <span className="hw-n">{pad(i + 1)}</span> {s.verb}
              </p>
              <h3>{s.title}</h3>
              <p className="hw-text">{s.text}</p>
              {narrow && <div className="hw-inline">{s.stage(i === at)}</div>}
            </li>
          ))}
        </ol>
        {!narrow && (<div className="hw-sticky">
          {STEPS.map((s, i) => (
            <div key={s.verb} className={`hw-slot ${i === at ? 'is-on' : ''}`} aria-hidden={i !== at}>
              {s.stage(i === at)}
            </div>
          ))}
        </div>)}
      </div>
    </section>
  );
}

/* The demo (motion audit M4): one pinned stage, about three screens of scrolling, scrubbed both ways. The sentence
   becomes six script lines; each line drops into a tile and its painting fades up behind it; the fifth tile opens to
   fill the stage and starts moving; the shot settles into a YouTube card that plays the finished film. --p runs 0 to
   1 across the run and the CSS works out each phase from it (HowItWorks.css). */
function HowDemo() {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [step, setStep] = useState(0);
  useScrollFx(root, 'pin', { onChange: (p) => setStep(p < 0.23 ? 0 : p < 0.52 ? 1 : p < 0.79 ? 2 : 3) });

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (step === 2) v.play().catch(() => undefined);
    else v.pause();
  }, [step]);

  return (
    <section id="how" className="lp3-sec hw hwd" aria-labelledby="how-h">
      <div className="wrap">
        <HowHead />
      </div>
      <div className="hwd-run" ref={root}>
        <div className="hwd-pin wrap">
          <ol className="hwd-steps">
            {STEPS.map((s, i) => (
              <li key={s.verb} className={i === step ? 'is-on' : ''} aria-current={i === step ? 'step' : undefined}>
                <p className="hw-verb">
                  <span className="hw-n">{pad(i + 1)}</span> {s.verb}
                </p>
                <h3>{s.title}</h3>
                <p className="hw-text">{s.text}</p>
              </li>
            ))}
          </ol>
          <div className="hwd-stage">
            <div className="hwd-script">
              <p className="hw-label">Your sentence</p>
              <p className="hw-sentence">{V.topic}</p>
              <ol className="hw-lines">
                {V.scenes.map((s, i) => (
                  <li key={s.n} style={{ '--i': i } as CSSProperties}>
                    <span className="hw-n">{pad(s.n)}</span>
                    <span>{s.line}</span>
                  </li>
                ))}
              </ol>
            </div>
            <ul className="hwd-grid">
              {V.scenes.map((s, i) => (
                <li key={s.n} style={{ '--i': i } as CSSProperties}>
                  <span className="hwd-line">{s.line}</span>
                  <img src={still(V.slug, s.n)} alt={`Painting for line ${s.n}`} loading="lazy" />
                  <span className="hw-n">{pad(s.n)}</span>
                </li>
              ))}
            </ul>
            <div className="hwd-shot">
              <video ref={video} src="/landing/how/move.mp4?v=3" poster="/landing/how/move.jpg?v=3" muted loop playsInline preload="none" aria-label="Scene five of the storybook video as the camera moves through it" />
            </div>
            <div className={`hwd-yt ${step === 3 ? 'is-on' : ''}`}>
              <div className="hwd-yt-card">
                <Player src={`/showcase/proof/${V.slug}.mp4`} poster="/landing/how/finished.jpg?v=3" label={`${V.topic}: the finished storybook video, with sound`} />
                <div className="hwd-yt-meta">
                  <p className="hwd-yt-title">{V.topic}</p>
                  <p>Your channel · Storybook</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
