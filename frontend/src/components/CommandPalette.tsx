import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import type { Paginated, Project } from '../api/types';
import { STATUS_LABELS } from '../api/types';
import { useDebounced } from '../hooks/useDebounced';
import { Icon } from './Icon';

export interface Command {
  id: string;
  group: string;
  label: string;
  icon: string;
  /** Extra words the search also matches. */
  words?: string;
  hint?: string;
  run: () => void;
}

/**
 * Quick search, opened with Ctrl+K (or Cmd+K) or from the top bar: type to jump to a page, start an action, or open
 * a project by its title. Arrow keys move, Enter opens, Escape closes.
 * The pattern is the command palette found across the 21st.dev component library, written here without a library.
 */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const q = useDebounced(text.trim(), 180);
  const [found, setFound] = useState<{ q: string; items: Project[] }>({ q: '', items: [] });
  const list = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  // Projects are looked up by title as you type; the newest ones are offered before you do.
  useEffect(() => {
    let live = true;
    api<Paginated<Project>>('/projects', { query: { search: q, limit: 6 } })
      .then((res) => live && setFound({ q, items: res.items }))
      .catch(() => live && setFound({ q, items: [] }));
    return () => {
      live = false;
    };
  }, [q]);

  // Focus returns to whatever opened the palette, and the page behind does not scroll while it is open.
  useEffect(() => {
    opener.current = document.activeElement;
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);

  const rows = useMemo(() => {
    const needle = text.trim().toLowerCase();
    const own = commands.filter((c) => !needle || `${c.label} ${c.words ?? ''} ${c.group}`.toLowerCase().includes(needle));
    const projects: Command[] = found.items.map((p) => ({
      id: `project-${p.id}`,
      group: needle ? 'Projects' : 'Recent projects',
      label: p.title,
      icon: 'film',
      hint: STATUS_LABELS[p.status],
      run: () => navigate(`/projects/${p.id}`),
    }));
    return [...own, ...projects];
  }, [commands, found, text, navigate]);

  const pick = Math.min(at, Math.max(0, rows.length - 1));
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [pick, rows]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length) setAt((pick + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
    } else if (e.key === 'Home' && rows.length) {
      e.preventDefault();
      setAt(0);
    } else if (e.key === 'End' && rows.length) {
      e.preventDefault();
      setAt(rows.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(rows[pick]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      // the box is the only stop, so focus stays inside the palette
      e.preventDefault();
    }
  };

  return createPortal(
    <div
      className="cmdk-veil"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Quick search">
        <div className="cmdk-box">
          <Icon name="search" size={18} />
          <input
            autoFocus
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setAt(0);
            }}
            onKeyDown={onKey}
            placeholder="Search pages, actions and projects"
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
            aria-activedescendant={rows[pick] ? `cmdk-${rows[pick].id}` : undefined}
            aria-autocomplete="list"
            aria-label="Search pages, actions and projects"
            spellCheck={false}
            autoComplete="off"
          />
          <kbd>Esc</kbd>
        </div>
        <div className="cmdk-list" id="cmdk-list" role="listbox" aria-label="Results" ref={list}>
          {rows.length === 0 && <p className="cmdk-none">Nothing matches “{text.trim()}”.</p>}
          {rows.map((c, i) => (
            <div key={c.id}>
              {(i === 0 || rows[i - 1].group !== c.group) && <div className="cmdk-group">{c.group}</div>}
              <div
                id={`cmdk-${c.id}`}
                className="cmdk-row"
                role="option"
                aria-selected={i === pick}
                onPointerMove={() => i !== pick && setAt(i)}
                onClick={() => run(c)}
              >
                <Icon name={c.icon} size={16} />
                <span className="truncate">{c.label}</span>
                {c.hint && <span className="cmdk-hint">{c.hint}</span>}
              </div>
            </div>
          ))}
        </div>
        <div className="cmdk-foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>Enter</kbd> open
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
