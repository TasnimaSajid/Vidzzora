import { useRef, useState } from 'react';
import { useTheme, type Theme } from '../context/ThemeContext';
import { useCursorDepth } from '../hooks/useScrollFx';
import { EXAMPLE_TOPICS } from '../brand/examples';
import { Composer } from './Composer';

/** The views behind the first screen: the landing page's own valley in four seasons, and its lake at night. */
const VIEWS = [
  { key: 'spring', label: 'Spring', src: '/landing/seasons/spring.jpg', small: '/landing/seasons/spring-1080.jpg' },
  { key: 'summer', label: 'Summer', src: '/landing/seasons/summer.jpg', small: '/landing/seasons/summer-1080.jpg' },
  { key: 'autumn', label: 'Autumn', src: '/landing/seasons/autumn.jpg', small: '/landing/seasons/autumn-1080.jpg' },
  { key: 'winter', label: 'Winter', src: '/landing/seasons/winter.jpg', small: '/landing/seasons/winter-1080.jpg' },
  { key: 'night', label: 'Night', src: '/landing/px/back.jpg', small: '/landing/px/back-1080.jpg' },
] as const;
type View = (typeof VIEWS)[number]['key'];

/** Each theme remembers its own view: spring in the light, the lake at night in the dark, until another is picked. */
const keyFor = (theme: Theme) => `vidzzora.view.${theme}`;
function savedView(theme: Theme): View {
  const got = localStorage.getItem(keyFor(theme));
  return VIEWS.find((v) => v.key === got)?.key ?? (theme === 'light' ? 'spring' : 'night');
}

/** The first screen of the studio, framed like the landing page: one painting, one line, one white field. */
export function HomeHero({ title, onStart }: { title: string; onStart: (topic: string) => void }) {
  const { theme } = useTheme();
  const root = useRef<HTMLElement>(null);
  useCursorDepth(root);
  const [picked, setPicked] = useState<Partial<Record<Theme, View>>>({});
  const view = picked[theme] ?? savedView(theme);
  // A view is only fetched once it is shown, then it stays so going back to it is instant.
  const [seen, setSeen] = useState<View[]>([]);
  const shown = seen.includes(view) ? seen : [...seen, view];
  const pick = (v: View) => {
    setSeen([...new Set([...shown, v])]);
    setPicked({ ...picked, [theme]: v });
    localStorage.setItem(keyFor(theme), v);
  };

  return (
    <header className="hh" ref={root}>
      <div className="hh-pics" aria-hidden="true">
        {VIEWS.filter((v) => shown.includes(v.key)).map((v) => (
          <img key={v.key} className={`hh-pic ${v.key === view ? 'is-on' : ''}`} src={v.src} srcSet={`${v.small} 1080w, ${v.src} 1920w`} sizes="100vw" alt="" />
        ))}
      </div>
      <div className="hh-shade" aria-hidden="true" />
      <div className="hh-words">
        <h1>{title}</h1>
        <Composer onSubmit={onStart} placeholder="What is the video about?" cta="Start a video" tries={EXAMPLE_TOPICS} />
      </div>
      <div className="hh-views" role="group" aria-label="Background view">
        {VIEWS.map((v) => (
          <button key={v.key} type="button" aria-pressed={v.key === view} aria-label={v.label} title={v.label} onClick={() => pick(v.key)}>
            <span className={`hh-dot is-${v.key}`} />
          </button>
        ))}
      </div>
    </header>
  );
}
