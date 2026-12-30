import { useId, useRef, useState, type FormEvent } from 'react';
import { Icon } from './Icon';

/**
 * The one-line way in: say what the video is about, press Enter.
 * It only collects the sentence; the caller decides where it goes next.
 */
export function Composer({
  onSubmit,
  placeholder,
  cta,
  label = 'What should the video be about?',
  onImage = false,
  tries,
}: {
  onSubmit: (topic: string) => void;
  placeholder: string;
  cta: string;
  label?: string;
  onImage?: boolean;
  /** Example sentences. Pressing one puts it in the box, ready to edit or send. */
  tries?: string[];
}) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const [topic, setTopic] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(topic.trim());
  };
  return (
    <div className="composer-box">
      <form className={`composer ${onImage ? 'on-image' : ''}`} onSubmit={submit}>
        <label className="sr-only" htmlFor={id}>
          {label}
        </label>
        <input ref={box} id={id} type="text" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder={placeholder} maxLength={300} autoComplete="off" enterKeyHint="go" />
        <button type="submit" className="composer-go">
          <span>{cta}</span>
          <Icon name="arrow-right" size={18} />
        </button>
      </form>
      {tries && tries.length > 0 && (
        <div className="composer-tries">
          <span aria-hidden="true">Try</span>
          {tries.map((t) => (
            <button
              key={t}
              type="button"
              aria-label={`Try: ${t}`}
              onClick={() => {
                setTopic(t);
                box.current?.focus();
              }}
            >
              {t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
