import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { explain, friendlyText } from '../api/problems';
import { LimitCard } from '../components/LimitCard';

type Kind = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  kind: Kind;
  text: string;
}
export interface ToastOptions {
  /** The error itself, so limits and busy services get the friendly card with a countdown. */
  error?: unknown;
  /** What "Try again" on that card does. */
  retry?: () => void;
}
interface Sheet {
  id: number;
  error: unknown;
  retry?: () => void;
}

const ToastContext = createContext<(kind: Kind, text: string, opts?: ToastOptions) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const push = useCallback((kind: Kind, text: string, opts?: ToastOptions) => {
    const id = Date.now() + Math.random();
    if (kind === 'error') {
      // A limit or a busy service is not a mistake: show the friendly card, which stays until closed.
      const source = opts?.error ?? text;
      if (explain(source).friendly) {
        setSheet({ id, error: source, retry: opts?.retry });
        return;
      }
      text = opts?.error ? friendlyText(opts.error) : friendlyText(text);
    }
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 4500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
      {sheet && (
        <LimitCard
          key={sheet.id}
          variant="sheet"
          error={sheet.error}
          onClose={() => setSheet(null)}
          onRetry={
            sheet.retry
              ? () => {
                  const again = sheet.retry!;
                  setSheet(null);
                  again();
                }
              : undefined
          }
        />
      )}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
