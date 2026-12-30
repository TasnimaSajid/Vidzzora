import { useEffect, useMemo, useRef, useState } from 'react';
import { api, mediaUrl, styleCoverUrl } from '../api/client';
import type { Preset, Project, ProjectMedia } from '../api/types';
import { FORMAT_LABELS } from '../api/types';
import { formatDuration } from './Bits';

/** Statuses where the engine may already have pictures on disk. */
export const HAS_FILES = ['IMAGES_REVIEW', 'RENDERING', 'READY', 'PUBLISHED'];

// One media request per project, shared by every poster that shows it. An answer is kept for a few minutes only,
// so the media token in it stays fresh, and a failed request is not remembered at all.
const KEEP_MS = 3 * 60 * 1000;
const cache = new Map<string, { at: number; media: Promise<ProjectMedia | null> }>();
const keyOf = (id: string, status: string, updatedAt: string) => `${id}:${status}:${updatedAt}`;
function loadMedia(id: string, key: string, fresh: boolean): Promise<ProjectMedia | null> {
  const hit = cache.get(key);
  if (hit && !fresh && Date.now() - hit.at < KEEP_MS) return hit.media;
  const media = api<ProjectMedia>(`/projects/${id}/media`).catch(() => {
    cache.delete(key);
    return null;
  });
  cache.set(key, { at: Date.now(), media });
  return media;
}

/**
 * Picture states of a project, or null while it has none. `fresh` makes the first request skip the shared answer:
 * the workspace uses it so a picture made again a moment ago is the one that shows.
 */
export function useProjectMedia(p: Project, fresh = false): ProjectMedia | null {
  const { id, status, updatedAt } = p;
  const [loaded, setLoaded] = useState<{ id: string; media: ProjectMedia | null } | null>(null);
  const firstRun = useRef(true);
  const key = keyOf(id, status, updatedAt);
  useEffect(() => {
    if (!HAS_FILES.includes(status)) return;
    let live = true;
    const skipShared = fresh && firstRun.current;
    firstRun.current = false;
    loadMedia(id, key, skipShared).then((media) => live && setLoaded({ id, media }));
    return () => {
      live = false;
    };
  }, [id, status, key, fresh]);
  // The last answer stays up while a newer one loads, but never for another project or once the files are gone.
  return loaded && loaded.id === id && HAS_FILES.includes(status) ? loaded.media : null;
}

/** Forget the shared answer for a project, for when one of its pictures fails to load (an expired link, most likely). */
function forgetMedia(p: Project) {
  cache.delete(keyOf(p.id, p.status, p.updatedAt));
}

/** How many pictures a poster steps through when the pointer moves across it. */
const SCRUB_SHOTS = 8;
/** How long the pointer rests on a poster before its other pictures are asked for. */
const SCRUB_DWELL_MS = 220;

/**
 * The first real scene picture of a project, laid over a typographic title card that shows while there is none.
 * `cover` shows the style's cover while the video has no picture yet. `bare` leaves the title card out, for places that set their own words over the picture.
 * With a mouse, moving across the poster steps through the video's other pictures, start to end, and leaving it goes
 * back to the first. (The hover preview pattern, as in the 21st.dev component library.)
 */
export function ProjectPoster({
  project: p,
  width = 640,
  showDuration = true,
  bare = false,
  scrub = true,
  cover = false,
}: {
  project: Project;
  width?: number;
  showDuration?: boolean;
  bare?: boolean;
  scrub?: boolean;
  /** Until the video has a picture of its own, show its style's cover instead of the title card. */
  cover?: boolean;
}) {
  const media = useProjectMedia(p);
  // The pictures of a code video are slides full of words. Where the title stands over the picture, its style's cover is used.
  const wordy = bare && p.preset?.brandId === 'code-explainers';
  const first = wordy ? undefined : media?.scenes.find((s) => s.hasImage);
  const src = media && first ? mediaUrl(p.id, `scene/${first.index}`, media.token, { w: width, v: first.version ?? undefined }) : null;
  // Remembered per link, so a new picture starts again from the title card and an old failure does not stick.
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  const loaded = src !== null && loadedSrc === src;
  const broken = src !== null && brokenSrc === src;
  const portrait = p.aspect === 'PORTRAIT';
  // Only when there is nothing to wait for: no pictures made, none in the answer, or the one there is does not load.
  const stand = wordy ? styleCover(p.preset) : cover && (!HAS_FILES.includes(p.status) || broken || (media !== null && !first)) ? styleCover(p.preset) : undefined;

  // Pictures spread evenly over the video. They are asked for only once the pointer has come in.
  const shots = useMemo(() => {
    if (!scrub || !media) return [];
    const have = media.scenes.filter((sc) => sc.hasImage);
    if (have.length < 3) return [];
    const n = Math.min(SCRUB_SHOTS, have.length);
    return Array.from({ length: n }, (_, i) => have[Math.round((i * (have.length - 1)) / (n - 1))]).map((sc) =>
      mediaUrl(p.id, `scene/${sc.index}`, media.token, { w: width, v: sc.version ?? undefined }),
    );
  }, [scrub, media, p.id, width]);
  const [armed, setArmed] = useState(false);
  const [shot, setShot] = useState(0);
  const canScrub = shots.length > 0 && loaded;
  const scrubbing = armed && canScrub;
  // The pointer has to rest on the poster for a moment first, so passing over a row of posters on the way
  // somewhere else does not ask the engine for pictures nobody will look at.
  const dwell = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(dwell.current), []);
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || !canScrub) return;
    if (!armed) {
      if (dwell.current === undefined) dwell.current = window.setTimeout(() => setArmed(true), SCRUB_DWELL_MS);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.max(0, Math.min(shots.length - 1, Math.floor(((e.clientX - r.left) / r.width) * shots.length)));
    if (i !== shot) setShot(i);
  };
  const onLeave = () => {
    window.clearTimeout(dwell.current);
    dwell.current = undefined;
    setShot(0);
  };

  return (
    <div
      className={`poster spot ${portrait ? 'is-portrait' : ''} ${HAS_FILES.includes(p.status) && !loaded && !broken && !wordy ? 'is-loading' : ''} fmt-${p.preset?.format ?? 'NONE'}`}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
    >
      {stand && <img src={stand.src} alt="" loading="lazy" className="is-loaded" style={{ objectPosition: stand.focus }} />}
      {!loaded && !bare && !(cover && styleCover(p.preset)) && (
        <div className="title-card" aria-hidden="true">
          <span className="tc-format">{p.preset ? FORMAT_LABELS[p.preset.format] : ''}</span>
          <span className="tc-title">{p.title}</span>
          <span className="tc-shape">{portrait ? '9:16' : '16:9'}</span>
        </div>
      )}
      {src && !broken ? (
        <img
          key={src}
          src={src}
          alt=""
          loading="lazy"
          className={loaded ? 'is-loaded' : ''}
          onLoad={() => setLoadedSrc(src)}
          onError={() => {
            forgetMedia(p);
            setBrokenSrc(src);
          }}
        />
      ) : null}
      {scrubbing && shots.slice(1).map((u, i) => <img key={u} src={u} alt="" className={`poster-shot ${shot === i + 1 ? 'is-on' : ''}`} />)}
      <i className="spot-light" aria-hidden="true" />
      {showDuration && p.durationSeconds ? <span className="poster-time">{formatDuration(p.durationSeconds)}</span> : null}
    </div>
  );
}

/** The cover picture of each style, keyed by the engine brand whose look it shows. */
const BRAND_FRAMES: Record<string, { src: string; focus?: string; video?: string }> = {
  'story-time': { src: '/art/styles/story-time.jpg', focus: '50% 40%' },
  storybook: { src: '/art/styles/storybook.jpg', focus: '50% 36%' },
  'ancient-history': { src: '/art/styles/ancient-history.jpg', focus: '50% 40%' },
  'book-reviews': { src: '/art/styles/book-reviews.jpg', focus: '50% 40%' },
  'money-stories': { src: '/art/styles/money-stories.jpg', focus: '50% 45%' },
  'stickman-stories': { src: '/art/styles/stickman-stories.jpg', focus: '50% 25%' },
  'code-explainers': { src: '/art/styles/code-explainers.jpg', focus: '50% 38%', video: '/landing/tiles/code-explainer.mp4' },
};
/** Stickman Shorts shares its brand with Stickman Stories, so the upright one has a cover of its own. */
const PORTRAIT_FRAMES: typeof BRAND_FRAMES = {
  'stickman-stories': { src: '/art/styles/stickman-shorts.jpg', focus: '50% 42%' },
};

/** Two storybook styles share one brand. The Ghibli one has a cover of its own, so the two cards never look the same. */
const GHIBLI_FRAME: (typeof BRAND_FRAMES)[string] = { src: '/art/styles/storybook-ghibli.jpg', focus: '40% 40%' };

/** The cover picture of a style, for places that show it behind glass. Undefined for a style with no picture yet. */
export function styleCover(p: Preset | undefined): { src: string; focus?: string; video?: string } | undefined {
  if (!p) return undefined;
  if (p.brandId === 'storybook' && /ghibli/i.test(p.name)) return GHIBLI_FRAME;
  // A cover the admin uploaded wins over the built-in one.
  if (p.coverVersion > 0) return { src: styleCoverUrl(p.id, p.coverVersion) };
  return (p.aspect === 'PORTRAIT' && PORTRAIT_FRAMES[p.brandId]) || BRAND_FRAMES[p.brandId];
}

/** The same cover seen through pebbled glass (made from it by hand: blurred, bent by the bumps and lit from above). */
export const glassCover = (src: string) => src.replace(/styles\/(.+)\.jpg$/, 'styles/glass/$1.webp');

/**
 * A style preset as a picture tile. A brand with no example yet loads public/landing/tiles/style-<brand>.jpg, and
 * while that file is missing shows a brand-coloured gradient with its picture style in words.
 */
export function PresetPoster({ preset: p }: { preset: Preset }) {
  const frame = styleCover(p);
  const src = frame?.src ?? `/landing/tiles/style-${p.brandId}.jpg`;
  const [failed, setFailed] = useState<string | null>(null);
  const clip = useRef<HTMLVideoElement>(null);
  const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // A style with a sample clip plays it, muted, while the pointer is over the card.
  const play = () => {
    if (frame?.video && !still()) clip.current?.play().catch(() => undefined);
  };
  const stop = () => {
    const v = clip.current;
    if (!v) return;
    v.pause();
    v.currentTime = 0;
  };
  return (
    <div className={`poster preset-poster spot fmt-${p.format}`} aria-hidden="true" onPointerEnter={play} onPointerLeave={stop}>
      {frame?.video && failed !== src && <video ref={clip} className="preset-clip" src={frame.video} muted loop playsInline preload="none" />}
      {failed !== src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          className="is-loaded"
          style={frame?.focus ? { objectPosition: frame.focus } : undefined}
          onError={() => setFailed(src)}
        />
      ) : (
        <div className="title-card tile-gradient">
          <span className="tc-format">Picture style</span>
          <span className="tc-style">{p.imageStyle}</span>
        </div>
      )}
      <i className="spot-light" aria-hidden="true" />
      <span className="poster-time">{p.aspect === 'PORTRAIT' ? '9:16' : '16:9'}</span>
    </div>
  );
}
