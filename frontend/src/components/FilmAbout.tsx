import { useEffect, useRef, useState, type ReactNode } from 'react';
import { reducedMotion } from '../hooks/useScrollFx';
import { Icon } from './Icon';
import './FilmAbout.css';

/* "A film about ..." (25 Dec 2026, chosen by Tasnima from the preview): the one light section on the page. The last
   word of the headline rolls through subjects; below it a photograph stays put while the four moments of making a
   video pass beside it, each with its own small panel, ending on the week's plan for the channel. The pictures (hand-painted look since 26 Dec, at Tasnima's request)
   were made for this page (public/landing/film). */

const PIC = '/landing/film';
const SUBJECTS = ['lost cities', 'deep water', 'old money', 'good books', 'stick men'];
const WAVE = [30, 62, 88, 44, 70, 96, 52, 36, 78, 60, 90, 40, 66, 84, 48, 72, 34, 58, 92, 46, 64, 30];
const WEEK: { day: string; name: string; pic?: string }[] = [
  { day: 'M', name: 'Monday' },
  { day: 'T', name: 'Tuesday', pic: 'meadow' },
  { day: 'W', name: 'Wednesday' },
  { day: 'T', name: 'Thursday', pic: 'lane' },
  { day: 'F', name: 'Friday' },
  { day: 'S', name: 'Saturday' },
  { day: 'S', name: 'Sunday', pic: 'viaduct' },
];

const STEPS: { icon: string; title: string; text: string; pic: string; video?: boolean; panel: ReactNode }[] = [
  {
    icon: 'edit',
    title: 'Read the script first',
    text: 'One line for each scene. Change any of them before a single picture is made.',
    // 26 Dec: first her Roman rations video (rome.mp4, still in public/landing/film; set pic: 'rome', video: true to bring it back), then at her request a painted scene from the same set as the tiles below.
    pic: 'path',
    panel: (
      <>
        <b>The red coat</b>
        <ol className="fa-lines">
          <li>The traveller left at dawn with one brown suitcase.</li>
          <li>The path ran down through the daisies to the river.</li>
          <li>Past the last pines, the village was waking up.</li>
        </ol>
        <span className="fa-act">
          Approve the script <Icon name="arrow-right" size={16} />
        </span>
      </>
    ),
  },
  {
    icon: 'image',
    title: 'Every line gets its picture',
    text: 'The same face, coat and light from the first scene to the last. Remake any you don’t like.',
    // 26 Dec: one traveller in a red coat across the scenes, so the pictures show the consistency the text promises.
    pic: 'meadow',
    panel: (
      <>
        <b>Scene 7 of 24</b>
        <span className="fa-four">
          {['meadow', 'lane', 'snow', 'viaduct'].map((p) => (
            <img key={p} src={`${PIC}/${p}-small.webp?v=13`} alt="" loading="lazy" />
          ))}
        </span>
        <span className="fa-act">
          Remake this picture <Icon name="refresh" size={16} />
        </span>
      </>
    ),
  },
  {
    icon: 'mic',
    title: 'A narrator reads it',
    text: 'Pick one of eight voices or bring your own. Captions are timed to every word.',
    pic: 'mic',
    panel: (
      <>
        <b>Narrator</b>
        <span className="fa-wave">
          {WAVE.map((h, i) => (
            <i key={i} style={{ height: `${h}%`, animationDelay: `${-0.13 * i}s` }} />
          ))}
        </span>
        <span className="fa-act">
          Use this voice <Icon name="mic" size={16} />
        </span>
      </>
    ),
  },
  {
    icon: 'calendar',
    title: 'It goes out on your schedule',
    text: 'Vidzzora posts the video to your channel at the time you choose.',
    pic: 'viaduct',
    panel: (
      <>
        <b>This week on your channel</b>
        <span className="fa-week">
          {WEEK.map((d) => (
            <span key={d.name}>
              {d.day}
              <i>{d.pic && <img src={`${PIC}/${d.pic}-small.webp?v=13`} alt="" loading="lazy" />}</i>
            </span>
          ))}
        </span>
        <span className="fa-act">
          Sunday, 6:00 PM <Icon name="calendar" size={16} />
        </span>
      </>
    ),
  },
];

export function FilmAbout() {
  const [at, setAt] = useState(0);
  const steps = useRef<(HTMLLIElement | null)[]>([]);

  // The step crossing the middle of the window is the current one; on a phone the photograph fills the top, so there
  // the line sits lower.
  useEffect(() => {
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.isIntersecting) setAt(Number((e.target as HTMLElement).dataset.i));
      },
      { rootMargin: '-49% 0px -49% 0px' },
    );
    steps.current.forEach((n) => n && io.observe(n));
    return () => io.disconnect();
  }, []);

  return (
    <section className="fa" data-tone="light" aria-labelledby="fa-h">
      <div className="wrap">
        <div className="lp3-head">
          <h2 id="fa-h" className="lp3-h2">
            A film about
            <Rolling />
            <span className="lp-sr"> anything</span>
          </h2>
          <p className="lp3-lede">You make the decisions. Vidzzora does the work between them.</p>
        </div>
        <div className="fa-body">
          <div className="fa-stage" aria-hidden="true">
            {STEPS.map((s, i) =>
              s.video ? (
                <video key={s.pic} className={`fa-pic ${i === at ? 'is-on' : ''}`} src={`${PIC}/${s.pic}.mp4`} poster={`${PIC}/${s.pic}.webp`} muted loop playsInline autoPlay={!reducedMotion()} preload="metadata" />
              ) : (
                <img key={s.pic} className={`fa-pic ${i === at ? 'is-on' : ''}`} src={`${PIC}/${s.pic}.webp?v=13`} alt="" loading="lazy" />
              ),
            )}
            {STEPS.map((s, i) => (
              <div key={s.pic} className={`fa-panel ${i === at ? 'is-on' : ''}`}>
                {s.panel}
              </div>
            ))}
          </div>
          <ol className="fa-steps">
            {STEPS.map((s, i) => (
              <li
                key={s.pic}
                data-i={i}
                ref={(n) => {
                  steps.current[i] = n;
                }}
                className={i === at ? 'is-on' : ''}
              >
                {/* 26 Dec: on a phone each step carries its own picture and panel, so nothing rides over the text. */}
                <div className="fa-mini" aria-hidden="true">
                  <img src={PIC + '/' + s.pic + '.webp?v=13'} alt="" loading="lazy" />
                  <div className="fa-panel is-on">{s.panel}</div>
                </div>
                <span className="fa-ico">
                  <Icon name={s.icon} size={26} />
                </span>
                <div>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/** The headline's last line. A copy of the first subject closes the loop, then the strip jumps back unseen. */
function Rolling() {
  const [i, setI] = useState(0);
  const [jump, setJump] = useState(false);
  useEffect(() => {
    if (reducedMotion()) return;
    const t = window.setInterval(() => {
      if (document.hidden) return;
      setJump(false);
      setI((n) => Math.min(n + 1, SUBJECTS.length));
    }, 2300);
    return () => window.clearInterval(t);
  }, []);
  return (
    <span className="fa-roll" aria-hidden="true">
      <span
        style={{ transform: `translateY(${(-100 * i) / (SUBJECTS.length + 1)}%)`, transition: jump ? 'none' : undefined }}
        onTransitionEnd={() => {
          if (i < SUBJECTS.length) return;
          setJump(true);
          setI(0);
        }}
      >
        {[...SUBJECTS, SUBJECTS[0]].map((s, n) => (
          <i key={n}>{s}</i>
        ))}
      </span>
    </span>
  );
}
