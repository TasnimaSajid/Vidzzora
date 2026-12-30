import { useEffect, useRef, useState } from 'react';
import { EXAMPLE_TOPICS } from '../brand/examples';
import { useCursorDepth, useScrollFx } from '../hooks/useScrollFx';
import { Icon } from './Icon';
import './DreamHero.css';

/* The first screen (motion audit M1, 21 Dec 2026): a dolly into the painting. The lakeside scene is three layers made
   for it with the app's own picture tool (public/landing/px): the lake and sky, the dock with the girl, and two near
   lanterns. As the page scrolls the camera pushes in, the way The Goonies site does it: the far layer grows a little,
   the dock grows a lot and passes out of frame, the lanterns pass fastest, and the headline, which sits between the
   lake and the dock, is overtaken by the dock. Soft focus is a pre-blurred copy of the lake fading in, never a live
   blur. The frame is held for 0.7 of a screen while the push-in plays, never longer. A mouse adds a few pixels of depth. */

/** Set when the brand splash is about to hand over to the page; the hero then waits for it before its entrance. */
export const SPLASH_EXIT_EVENT = 'vidzzora:splash-exit';

/** The kind of video each example makes, shown beside it like Pika's "Video / Image / Photo edit" tags. */
const KIND: Record<string, string> = {
  'A girl playing in the woods gets lost': 'Storybook',
  'How the pyramids were built': 'Timeline',
  'Why we put things off until tomorrow': 'Stickman',
};

const INCLUDES = ['Script', 'Paintings', 'Camera moves', 'Narration', 'Captions', 'Posting to YouTube'];

export function ParallaxHero({ onStart }: { onStart: (topic: string) => void }) {
  const root = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [topic, setTopic] = useState('');
  const [entered, setEntered] = useState(() => document.documentElement.dataset.splash !== 'on');

  useEffect(() => {
    if (entered) return;
    const go = () => setEntered(true);
    window.addEventListener(SPLASH_EXIT_EVENT, go);
    return () => window.removeEventListener(SPLASH_EXIT_EVENT, go);
  }, [entered]);

  useScrollFx(root, 'pin');
  useCursorDepth(frame);

  const submit = (value: string) => {
    field.current?.blur();
    onStart(value.trim());
  };

  return (
    <section className={`ph ${entered ? 'is-entered' : ''}`} aria-labelledby="hero-h" ref={root}>
      <div className="ph-frame" ref={frame}>
        <div className="ph-layer ph-far" aria-hidden="true">
          <picture>
            <source media="(max-width: 760px)" srcSet="/landing/px/back-1080.jpg" />
            <img src="/landing/px/back.jpg" alt="" fetchPriority="high" />
          </picture>
          <img className="ph-soft" src="/landing/px/back-soft.jpg" alt="" />
        </div>
        <div className="ph-shade" aria-hidden="true" />

        <h1 id="hero-h" className="ph-h1">
          One sentence in.
          <br />A finished film out.
        </h1>

        <img className="ph-layer ph-mid" src="/landing/px/dock.webp" alt="" aria-hidden="true" />

        <div className="ph-in">
          <p className="ph-sub">Vidzzora writes the script, paints every scene, records the voice and posts it to YouTube.</p>
          <form
            className="ph-box"
            onSubmit={(e) => {
              e.preventDefault();
              submit(topic);
            }}
          >
            <div className="ph-field">
              <input
                ref={field}
                aria-label="What is your video about?"
                name="topic"
                placeholder="What is your video about?"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                autoComplete="off"
              />
              <button type="submit" className="ph-go" aria-label="Make this video">
                <Icon name="arrow-right" size={18} />
              </button>
            </div>
            <div className="ph-ideas">
              <p className="ph-ideas-h">Try an idea like</p>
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
        </div>

        <span className="ph-layer ph-near ph-near-a" aria-hidden="true">
          <img src="/landing/px/lantern-a.webp" alt="" />
        </span>
        <span className="ph-layer ph-near ph-near-b" aria-hidden="true">
          <img src="/landing/px/lantern-b.webp" alt="" />
        </span>

        <ul className="ph-includes" aria-label="Every video includes">
          {INCLUDES.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
