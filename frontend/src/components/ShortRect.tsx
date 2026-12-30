import { useRef, type CSSProperties, type ReactNode } from 'react';
import type { Project } from '../api/types';
import { inkOn, usePictureTint } from '../hooks/usePictureTint';
import { formatDuration } from './Bits';
import { ProjectPoster } from './Poster';
import '../styles/short-rect.css';

/**
 * A short in a wide 16:9 rectangle. The upright picture is shown whole, and the rest of the rectangle is filled with
 * the picture's own background colour: a yellow picture gets a yellow rectangle. With `children` the picture moves to
 * the left and the words stand on the colour beside it, in black or white, whichever reads better.
 */
export function ShortRect({ project: p, width = 480, showDuration = false, scrub = true, children }: { project: Project; width?: number; showDuration?: boolean; scrub?: boolean; children?: ReactNode }) {
  const { tint, read } = usePictureTint();
  const box = useRef<HTMLDivElement>(null);
  // The poster steps through the video's pictures under the pointer, and the colour goes with it.
  const follow = () =>
    // A moment later, once the poster has changed its picture.
    window.setTimeout(() => {
      const img = box.current?.querySelector<HTMLImageElement>('.poster-shot.is-on') ?? box.current?.querySelector<HTMLImageElement>('img:not(.poster-shot)');
      if (img?.complete && img.naturalWidth > 0) read(img);
    }, 50);
  const style = tint ? ({ '--tint': `rgb(${tint.join(' ')})`, '--tint-ink': inkOn(tint) } as CSSProperties) : undefined;
  return (
    <div
      ref={box}
      className={`short-rect ${children ? 'has-words' : ''}`}
      style={style}
      onLoadCapture={(e) => e.target instanceof HTMLImageElement && !e.target.classList.contains('poster-shot') && read(e.target)}
      onPointerMove={scrub ? follow : undefined}
      onPointerLeave={scrub ? follow : undefined}
    >
      <div className="short-rect-pic">
        <ProjectPoster project={p} width={width} bare cover showDuration={false} scrub={scrub} />
      </div>
      {showDuration && p.durationSeconds ? <span className="poster-time">{formatDuration(p.durationSeconds)}</span> : null}
      {children && <div className="short-rect-words">{children}</div>}
    </div>
  );
}
