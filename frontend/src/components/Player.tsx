import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Icon } from './Icon';
import { formatDuration } from './Bits';

type FullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

/**
 * The Vidzzora player. It is a normal <video> with its own quiet controls resting on the bottom edge of the picture:
 * play, the timecode in mono, a scrub line, sound and full screen. They step back while the video plays.
 * Every control is a real button or range input, so keyboard and screen readers work.
 */
export function Player({ src, poster, portrait = false, label, preload = 'metadata' }: { src: string; poster?: string; portrait?: boolean; label: string; preload?: 'none' | 'metadata' }) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<FullscreenVideo>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [failed, setFailed] = useState(false);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => undefined);
    else v.pause();
  };
  const seek = (t: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = t;
    setTime(t);
  };
  const toggleMute = () => {
    const v = video.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };
  // Arrow keys move five seconds and Page Up or Down thirty, the steps people know from other players.
  const seekKeys = (e: KeyboardEvent<HTMLInputElement>) => {
    const v = video.current;
    const jump = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 30, PageDown: -30 }[e.key];
    if (!v || !jump || !Number.isFinite(v.duration)) return;
    e.preventDefault();
    seek(Math.min(v.duration, Math.max(0, v.currentTime + jump)));
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else if (box.current?.requestFullscreen) void box.current.requestFullscreen().catch(() => undefined);
    else video.current?.webkitEnterFullscreen?.();
  };

  const known = Number.isFinite(duration) && duration > 0;
  const played = known ? Math.min(100, (time / duration) * 100) : 0;

  return (
    <div ref={box} className={`vplayer ${portrait ? 'portrait' : ''} ${playing ? 'is-playing' : ''}`}>
      <div className="vplayer-screen">
        <video
          ref={video}
          playsInline
          preload={preload}
          poster={poster}
          src={src}
          aria-label={label}
          onClick={toggle}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
          onDurationChange={(e) => setDuration(e.currentTarget.duration)}
          onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
          onError={() => setFailed(true)}
        />
        {!playing && !failed && (
          <button type="button" className="vplayer-big" onClick={toggle} aria-label="Play video">
            <Icon name="play" size={28} />
          </button>
        )}
        {failed && <p className="vplayer-error" role="alert">This video could not be loaded. Try Download instead.</p>}
      </div>
      <div className="vplayer-bar">
        <button type="button" className="vplayer-btn" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
          <Icon name={playing ? 'pause' : 'play'} size={18} />
        </button>
        <span className="vplayer-time" aria-hidden="true">
          {formatDuration(time)} / {known ? formatDuration(duration) : '--:--'}
        </span>
        <input
          type="range"
          className="vplayer-scrub"
          min={0}
          max={known ? duration : 0}
          step={0.1}
          value={time}
          disabled={!known}
          onChange={(e) => seek(Number(e.target.value))}
          onKeyDown={seekKeys}
          aria-label="Seek"
          aria-valuetext={`${formatDuration(time)} of ${known ? formatDuration(duration) : 'unknown length'}`}
          style={{ '--played': `${played}%` } as CSSProperties}
        />
        <button type="button" className="vplayer-btn" onClick={toggleMute} aria-label={muted ? 'Turn sound on' : 'Turn sound off'} aria-pressed={muted}>
          <Icon name={muted ? 'mute' : 'volume'} size={18} />
        </button>
        <button type="button" className="vplayer-btn" onClick={fullscreen} aria-label="Full screen">
          <Icon name="expand" size={18} />
        </button>
      </div>
    </div>
  );
}
