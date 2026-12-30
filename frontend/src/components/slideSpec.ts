import type { Scene } from '../api/types';

/**
 * What a drawn scene shows. The script stores it in `visualSource` as JSON (see the slide kinds in
 * backend/src/scripts/gemini-script.provider.ts), or as plain code. This reads it the way the video
 * engine does (engine/src/vidforge/render/slides.py), so the storyboard and the video agree.
 */
export interface SlideSpec {
  kind: string;
  title?: string;
  file?: string;
  code?: string;
  [key: string]: unknown;
}

const KINDS = ['code', 'sort', 'search', 'array', 'flow', 'stack', 'queue', 'points', 'title', 'trick'];
const MAX_CODE_LINES = 22;

function parseObject(raw: string): Record<string, unknown> | null {
  if (!raw.startsWith('{')) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function readSpec(scene: Pick<Scene, 'visual' | 'visualSource' | 'title'>): SlideSpec | null {
  const raw = (scene.visualSource ?? '').trim();
  if (!raw || (scene.visual !== 'code' && scene.visual !== 'diagram')) return null;
  const o = parseObject(raw);
  if (o && KINDS.includes(String(o.kind))) {
    const spec = o as SlideSpec;
    return scene.title && !spec.title && spec.kind !== 'code' && spec.kind !== 'title' ? { ...spec, title: scene.title } : spec;
  }
  if (o && typeof o.code === 'string') return { ...o, kind: 'code', code: o.code };
  // Broken JSON is not code: better no picture than a slide full of brackets.
  if (raw.startsWith('{"')) return null;
  if (scene.visual === 'code') return { kind: 'code', code: raw, title: scene.title ?? undefined };
  if (/->|→/.test(raw) && !raw.includes('\n')) {
    return { kind: 'flow', nodes: raw.split(/->|→/).map((n) => n.trim()).filter(Boolean), title: scene.title ?? undefined };
  }
  return null;
}

/** The code's lines: tabs to spaces, markdown fences and blank edges dropped, long code cut. */
export function codeLines(code: unknown): string[] {
  const lines = String(code ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd().replace(/\t/g, '    '))
    .filter((l) => !l.trim().startsWith('```'));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.length > MAX_CODE_LINES ? [...lines.slice(0, MAX_CODE_LINES - 1), '...'] : lines;
}

/** The slide of one scene. Scenes in a row that walk through the same code share the first one's heading and file name. */
export function slideOf(scenes: Scene[], scene: Scene): SlideSpec | null {
  const spec = readSpec(scene);
  if (spec?.kind !== 'code') return spec;
  const prev = scenes.find((s) => s.index === scene.index - 1);
  const before = prev ? slideOf(scenes, prev) : null;
  if (before?.kind !== 'code' || codeLines(before.code).join('\n') !== codeLines(spec.code).join('\n')) return spec;
  return { ...spec, title: before.title, file: before.file };
}

/** The words under the narration that say what the slide is. */
export function slideCaption(spec: SlideSpec): string {
  const name = String(spec.title || (spec.kind === 'title' ? spec.text : '') || '').trim();
  const number = spec.kind === 'trick' && spec.number ? `${String(spec.number)}. ` : '';
  const parts = [name && number + name, spec.kind === 'code' ? String(spec.file ?? '').trim() : ''].filter(Boolean);
  return parts.join(' · ') || 'Drawn slide';
}

/** What the scene editor shows for a code slide: the code alone, without the JSON around it. */
export function editableSource(source: string | null | undefined): string {
  const o = parseObject((source ?? '').trim());
  return o && typeof o.code === 'string' && (o.kind === undefined || o.kind === 'code') ? o.code : (source ?? '');
}

/** Puts edited code back into the scene's slide, so its heading and highlighted lines are kept. */
export function withEditedSource(original: string | null | undefined, edited: string): string {
  const o = parseObject((original ?? '').trim());
  if (!o || editableSource(original) === original || parseObject(edited.trim())) return edited;
  return edited === o.code ? (original ?? '') : JSON.stringify({ ...o, code: edited });
}
