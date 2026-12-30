import { useId, type ReactNode } from 'react';
import './SlidePicture.css';
import { codeLines, slideCaption, type SlideSpec } from './slideSpec';

/**
 * A code, diagram or title slide drawn as a picture, for the storyboard before the video is made.
 * It follows the look of the video engine's own slides (engine/src/vidforge/render/slides.py), showing
 * each slide as it ends. Once the engine has drawn the scene, its real picture is shown instead.
 */

const C = {
  panel: '#131a2e',
  edge: '#2c385e',
  bar: '#1c2540',
  text: '#e8ecf7',
  muted: '#7d8aaa',
  cyan: '#40e0ff',
  magenta: '#ff5cdc',
  yellow: '#ffc846',
  green: '#46de8c',
};
const TOKEN_COLOURS: Record<string, string> = { comment: C.muted, string: '#d7ff3a', number: '#ffc14a', keyword: '#78a0ff', call: '#5fe0a0' };
const KEYWORDS =
  'def|class|return|if|elif|else|for|while|in|import|from|as|try|except|finally|with|lambda|yield|await|async|function|const|let|var|new|public|private|static|void|int|float|string|bool|true|false|True|False|None|null|undefined|switch|case|break|continue|struct|fn|pub|interface|type|enum|export|default|extends|implements|this|self|select|where';
const TOKEN = new RegExp(
  `(?<comment>#.*$|//.*$)|(?<string>"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`[^\`]*\`)|(?<number>\\b\\d+(?:\\.\\d+)?\\b)|(?<keyword>\\b(?:${KEYWORDS})\\b)|(?<call>\\b[A-Za-z_]\\w*(?=\\())`,
  'g',
);
/** Width of one letter as a share of the font size: exact for the mono font, a safe average for the bold one. */
const MONO_W = 0.6;
const SANS_W = 0.58;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const field = (v: unknown, key: string): unknown => (v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined);
const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const fit = (text: string, size: number, width: number, min = 18) => Math.max(min, Math.min(size, width / Math.max(1, text.length * SANS_W)));

function wrap(text: string, size: number, width: number): string[] {
  const max = Math.max(4, Math.floor(width / (size * SANS_W)));
  const out: string[] = [];
  for (const word of text.split(/\s+/)) {
    const last = out[out.length - 1];
    if (last !== undefined && last.length + word.length + 1 <= max) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
  }
  return out;
}

function tokens(line: string) {
  const out: { kind: string; text: string }[] = [];
  let pos = 0;
  for (const m of line.matchAll(TOKEN)) {
    if (m.index > pos) out.push({ kind: '', text: line.slice(pos, m.index) });
    out.push({ kind: Object.entries(m.groups ?? {}).find(([, v]) => v !== undefined)?.[0] ?? '', text: m[0] });
    pos = m.index + m[0].length;
  }
  if (pos < line.length) out.push({ kind: '', text: line.slice(pos) });
  return out;
}

/** The lines a step talks about: 3, [3, 4] or "3-4". */
function span(lines: unknown, count: number): [number, number] | null {
  const found = (typeof lines === 'string' ? lines.split('-') : Array.isArray(lines) ? lines : [lines]).map(Number).filter((n) => n >= 1 && n <= count);
  return found.length ? [Math.min(...found), Math.max(...found)] : null;
}

function Note({ text, cx, y, colour = C.yellow }: { text: string; cx: number; y: number; colour?: string }) {
  const size = fit(text, 36, 1500, 20);
  const w = text.length * size * SANS_W + 52;
  return (
    <g>
      <rect x={cx - w / 2} y={y} width={w} height={58} rx={29} fill={C.panel} stroke={colour} strokeWidth={2} />
      <text x={cx} y={y + 29} fontSize={size} fontWeight={700} fill={colour} textAnchor="middle" dominantBaseline="central">
        {text}
      </text>
    </g>
  );
}

function CodeBody({ spec, box }: { spec: SlideSpec; box: Box }) {
  const lines = codeLines(spec.code);
  if (!lines.length) return null;
  const steps = list(spec.steps)
    .map((s) => ({ at: span(field(s, 'lines') ?? field(s, 'line'), lines.length), note: str(field(s, 'note')).slice(0, 80) }))
    .filter((s) => s.at !== null);
  const last = steps[steps.length - 1];
  const on = last?.at ?? null;
  const longest = Math.max(...lines.map((l) => l.length), 1);
  const digits = String(lines.length).length + 2;
  const pad = 30;
  const barH = 54;
  const room = box.h - 80; // a note may sit under the panel
  const size = Math.max(14, Math.min(46, (box.w - 2 * pad) / ((longest + digits) * MONO_W), (room - barH - 2 * pad) / (lines.length * 1.4)));
  const lineH = size * 1.4;
  const w = Math.min(box.w, Math.max(box.w * 0.6, (longest + digits) * size * MONO_W + 2 * pad));
  const h = barH + 2 * pad + lineH * lines.length;
  const x = box.x + (box.w - w) / 2;
  const y = box.y + (room - h) / 2;
  const top = y + barH + pad;
  const textX = x + pad + digits * size * MONO_W;
  const maxChars = Math.floor((x + w - pad - textX) / (size * MONO_W) + 0.01);
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={22} fill={C.panel} stroke={C.edge} strokeWidth={2} />
      <path d={`M${x} ${y + barH}V${y + 22}a22 22 0 0 1 22-22H${x + w - 22}a22 22 0 0 1 22 22V${y + barH}Z`} fill={C.bar} />
      {['#ff5f56', '#ffbd2e', '#27c93f'].map((c, i) => (
        <circle key={c} cx={x + pad + i * 27} cy={y + barH / 2} r={8} fill={c} />
      ))}
      <text className="slide-mono" x={x + w / 2} y={y + barH / 2} fontSize={21} fill={C.muted} textAnchor="middle" dominantBaseline="central">
        {str(spec.file)}
      </text>
      {on && (
        <>
          <rect x={x + 6} y={top + (on[0] - 1) * lineH - lineH * 0.08} width={w - 12} height={(on[1] - on[0] + 1) * lineH + lineH * 0.1} rx={8} fill={C.cyan} opacity={0.16} />
          <rect x={x + 6} y={top + (on[0] - 1) * lineH - lineH * 0.08} width={5} height={(on[1] - on[0] + 1) * lineH + lineH * 0.1} fill={C.cyan} />
        </>
      )}
      {lines.map((full, i) => {
        const line = full.slice(0, maxChars);
        const active = !on || (i + 1 >= on[0] && i + 1 <= on[1]);
        const base = top + i * lineH + size;
        return (
          <g key={i} opacity={active ? 1 : 0.45}>
            <text className="slide-mono" x={textX - size * MONO_W * 1.2} y={base} fontSize={size * 0.8} fill={on && active ? C.cyan : C.muted} textAnchor="end">
              {i + 1}
            </text>
            {line.trim() && (
              <text className="slide-mono" x={textX} y={base} fontSize={size} textLength={line.length * size * MONO_W} lengthAdjust="spacingAndGlyphs">
                {tokens(line).map((t, k) => (
                  <tspan key={k} fill={TOKEN_COLOURS[t.kind] ?? C.text}>
                    {t.text}
                  </tspan>
                ))}
              </text>
            )}
          </g>
        );
      })}
      {last?.note && <Note text={last.note} cx={x + w / 2} y={y + h + 18} />}
    </g>
  );
}

function PointsBody({ spec, box }: { spec: SlideSpec; box: Box }) {
  const points = list(spec.points)
    .map((p) => (str(p) || str(field(p, 'text'))).slice(0, 110))
    .filter(Boolean)
    .slice(0, 6);
  let size = 46;
  const lay = () => points.map((p) => wrap(p, size, box.w * 0.9 - size));
  const height = (rows: string[][]) => rows.reduce((n, r) => n + r.length * size * 1.25, 0) + size * 0.9 * (rows.length - 1);
  while (size > 24 && height(lay()) > box.h) size -= 2;
  const rows = lay();
  let y = box.y + Math.max(0, (box.h - height(rows)) * 0.35);
  return (
    <g>
      {rows.map((row, i) => {
        const at = y;
        y += row.length * size * 1.25 + size * 0.9;
        return (
          <g key={i}>
            <circle cx={box.x + size * 0.22} cy={at + size * 0.62} r={size * 0.22} fill={C.cyan} />
            {row.map((l, k) => (
              <text key={k} x={box.x + size * 1.1} y={at + size * (0.95 + k * 1.25)} fontSize={size} fontWeight={700} fill={C.text}>
                {l}
              </text>
            ))}
          </g>
        );
      })}
    </g>
  );
}

function FlowBody({ spec, box, portrait }: { spec: SlideSpec; box: Box; portrait: boolean }) {
  const nodes = (list(spec.nodes).length ? list(spec.nodes) : list(spec.steps))
    .map((n) => (str(n) || str(field(n, 'text'))).slice(0, 60))
    .filter(Boolean)
    .slice(0, 8);
  if (!nodes.length) return null;
  const n = nodes.length;
  const perRow = portrait ? (n <= 5 ? 1 : 2) : n <= 4 ? n : Math.ceil(n / 2);
  const rows = Math.ceil(n / perRow);
  const gapX = 90;
  const bw = Math.min(400, (box.w - gapX * (perRow - 1)) / perRow);
  const bh = Math.min(170, bw * 0.55, (box.h - 110 * (rows - 1)) / rows);
  const gapY = rows > 1 ? Math.min(110, (box.h - bh * rows) / (rows - 1)) : 0;
  const left = box.x + (box.w - perRow * bw - (perRow - 1) * gapX) / 2;
  const top = box.y + (box.h - rows * bh - (rows - 1) * gapY) / 2;
  const at = nodes.map((_, i) => {
    const r = Math.floor(i / perRow);
    const c = r % 2 ? perRow - 1 - (i % perRow) : i % perRow; // rows turn back on themselves, so arrows stay short
    return { x: left + c * (bw + gapX), y: top + r * (bh + gapY) };
  });
  return (
    <g>
      {at.slice(1).map((b, i) => {
        const a = at[i];
        const [cx, cy] = [b.x + bw / 2, b.y + bh / 2];
        const dir = b.x > a.x ? 1 : -1;
        const [sx, sy, ex, ey] = a.y === b.y ? [a.x + bw / 2 + dir * (bw / 2 + 10), cy, cx - dir * (bw / 2 + 10), cy] : [cx, a.y + bh + 10, cx, b.y - 10];
        const turn = a.y !== b.y ? 90 : dir === 1 ? 0 : 180;
        return (
          <g key={i} stroke={C.cyan} fill={C.cyan}>
            <line x1={sx} y1={sy} x2={ex} y2={ey} strokeWidth={5} />
            <path d="M4 0L-20 12V-12Z" transform={`translate(${ex} ${ey}) rotate(${turn})`} stroke="none" />
          </g>
        );
      })}
      {at.map((b, i) => {
        let size = 40;
        while (size > 18 && (wrap(nodes[i], size, bw * 0.86).length > 2 || Math.max(...nodes[i].split(/\s+/).map((w) => w.length)) * size * SANS_W > bw * 0.9)) size -= 2;
        const lines = wrap(nodes[i], size, bw * 0.86).slice(0, 3);
        return (
          <g key={i}>
            <rect x={b.x} y={b.y} width={bw} height={bh} rx={bh * 0.18} fill={C.panel} stroke={C.cyan} strokeOpacity={i === n - 1 ? 1 : 0.55} strokeWidth={4} />
            {lines.map((l, k) => (
              <text key={k} x={b.x + bw / 2} y={b.y + bh / 2 + (k - (lines.length - 1) / 2) * size * 1.2} fontSize={size} fontWeight={700} fill={C.text} textAnchor="middle" dominantBaseline="central">
                {l}
              </text>
            ))}
          </g>
        );
      })}
    </g>
  );
}

/** A row of numbered boxes, or a column for a stack. */
function Cells({ values, box, vertical = false, colour, label }: { values: string[]; box: Box; vertical?: boolean; colour: (i: number) => string; label?: (i: number) => string }) {
  const n = Math.max(values.length, 1);
  const cell = vertical ? Math.min(130, box.h / (n * 1.12)) : Math.min(170, box.w / (n * 1.15));
  const w = vertical ? cell * 2.6 : cell;
  return (
    <g>
      {values.map((v, i) => {
        const x = vertical ? box.x + (box.w - w) / 2 : box.x + (box.w - n * cell * 1.15 + cell * 0.15) / 2 + i * cell * 1.15;
        const y = vertical ? box.y + (box.h + n * cell * 1.12) / 2 - (i + 1) * cell * 1.12 : box.y + (box.h - cell) / 2;
        return (
          <g key={i}>
            <rect x={x} y={y} width={w} height={cell} rx={cell * 0.16} fill={C.panel} stroke={colour(i)} strokeWidth={5} />
            <text x={x + w / 2} y={y + cell / 2} fontSize={cell * 0.42} fontWeight={800} fill={C.text} textAnchor="middle" dominantBaseline="central">
              {v}
            </text>
            {label?.(i) && (
              <text className="slide-mono" x={vertical ? x + w + 30 : x + w / 2} y={vertical ? y + cell / 2 : y + cell + 40} fontSize={30} fill={C.cyan} textAnchor={vertical ? 'start' : 'middle'} dominantBaseline="central">
                {label(i)}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}

function ArrayBody({ spec, box }: { spec: SlideSpec; box: Box }) {
  const values = list(list(spec.values).length ? spec.values : spec.array)
    .map((v) => str(v).slice(0, 4))
    .slice(0, 10);
  if (spec.kind === 'sort') {
    // Only a whole sort ends in order; a slide that shows some of the passes ends part of the way.
    if (spec.passes) return <Cells values={values} box={box} colour={() => C.cyan} />;
    return <Cells values={[...values].sort((a, b) => Number(a) - Number(b))} box={box} colour={() => C.green} />;
  }
  if (spec.kind === 'search') {
    const hit = values.indexOf(str(spec.target));
    return <Cells values={values} box={box} colour={(i) => (i === hit ? C.green : C.edge)} label={(i) => (i === hit ? 'found' : '')} />;
  }
  const marked = new Set<number>();
  const pointers = new Map<string, number>();
  for (const s of list(spec.steps)) {
    const op = field(s, 'op');
    const i = field(s, 'i');
    const j = field(s, 'j');
    if (op === 'swap' && typeof i === 'number' && typeof j === 'number' && values[i] !== undefined && values[j] !== undefined) [values[i], values[j]] = [values[j], values[i]];
    else if (op === 'set' && typeof i === 'number' && values[i] !== undefined) values[i] = str(field(s, 'value')).slice(0, 4);
    else if (op === 'pointer' && typeof i === 'number') pointers.set(str(field(s, 'label')), i);
    else if (op === 'done' || (op === 'mark' && i === 'all')) values.forEach((_, k) => marked.add(k));
    else if ((op === 'mark' || op === 'found') && typeof i === 'number') marked.add(i);
  }
  const names = (i: number) => [...pointers].filter(([, at]) => at === i).map(([name]) => name).join(', ');
  return <Cells values={values} box={box} colour={(i) => (marked.has(i) ? C.green : C.cyan)} label={names} />;
}

function StackBody({ spec, box }: { spec: SlideSpec; box: Box }) {
  const queue = spec.kind === 'queue';
  const held = list(spec.initial).map((v) => str(v).slice(0, 4));
  for (const o of list(list(spec.ops).length ? spec.ops : spec.steps).slice(0, 16)) {
    const [op, ...rest] = typeof o === 'string' ? o.trim().split(/\s+/) : [str(field(o, 'op')), str(field(o, 'value'))];
    const name = op.toLowerCase();
    if (['push', 'enqueue', 'add', 'append'].includes(name)) held.push(rest.join(' ').slice(0, 4) || '?');
    else if (['pop', 'dequeue', 'remove'].includes(name)) held.splice(queue ? 0 : -1, 1);
  }
  if (!held.length) return <Note text="Empty at the end" cx={box.x + box.w / 2} y={box.y + box.h / 2 - 29} />;
  const end = held.length - 1;
  return (
    <Cells
      values={held}
      box={box}
      vertical={!queue}
      colour={() => C.cyan}
      label={(i) => (queue ? [i === 0 && 'front', i === end && 'back'].filter(Boolean).join(', ') : i === end ? '← top' : '')}
    />
  );
}

function TitleBody({ spec, box }: { spec: SlideSpec; box: Box }) {
  const text = (str(spec.text) || str(spec.title)).slice(0, 90);
  const size = fit(text, 104, box.w * 1.7, 48);
  const lines = wrap(text, size, box.w * 0.94).slice(0, 3);
  const sub = str(spec.subtitle) ? wrap(str(spec.subtitle).slice(0, 120), 40, box.w * 0.9).slice(0, 2) : [];
  const cx = box.x + box.w / 2;
  const top = box.y + (box.h - lines.length * size * 1.15 - 60 - sub.length * 52) / 2;
  const under = top + lines.length * size * 1.15;
  return (
    <g textAnchor="middle">
      {lines.map((l, i) => (
        <text key={i} x={cx} y={top + size * (0.9 + i * 1.15)} fontSize={size} fontWeight={800} fill={C.text}>
          {l}
        </text>
      ))}
      <rect x={cx - 130} y={under + 12} width={260} height={8} fill={C.cyan} />
      {sub.map((l, i) => (
        <text key={i} x={cx} y={under + 84 + i * 52} fontSize={40} fontWeight={700} fill={C.muted}>
          {l}
        </text>
      ))}
    </g>
  );
}

/** One tip of a list: its number and name, a shortcut or a short snippet, and the boxes that explain it. */
function TrickSlide({ spec, box, portrait }: { spec: SlideSpec; box: Box; portrait: boolean }) {
  const number = str(spec.number);
  const title = str(spec.title).slice(0, 70);
  const left = box.x + (number ? 124 : 0);
  const keys = (typeof spec.keys === 'string' ? spec.keys.split('+') : list(spec.keys)).map((k) => str(k).slice(0, 14)).filter(Boolean).slice(0, 6);
  const hasCode = !keys.length && Boolean(str(spec.code));
  const boxes = (list(spec.boxes).length ? list(spec.boxes) : list(spec.points))
    .map((b) => (str(b) || str(field(b, 'text'))).slice(0, 100))
    .filter(Boolean)
    .slice(0, 4);
  const y0 = box.y + (number || title ? 136 : 0);
  const end = box.y + box.h;
  const split = keys.length || hasCode ? y0 + (end - y0) * (boxes.length ? 0.44 : 1) : y0;

  let keySize = 60;
  const widths = () => keys.map((k) => Math.max(keySize * 2.1, k.length * keySize * SANS_W + keySize * 1.1));
  const keysW = () => widths().reduce((a, b) => a + b, 0) + keySize * 1.05 * (keys.length - 1);
  while (keySize > 20 && keysW() > box.w) keySize -= 2;
  const keyH = keySize * 2.1;
  const keyY = (y0 + split) / 2 - keyH / 2;
  const starts = widths().map((_, i, w) => box.x + (box.w - keysW()) / 2 + w.slice(0, i).reduce((a, b) => a + b, 0) + i * keySize * 1.05);

  const gap = 36;
  const n = boxes.length;
  const bw = Math.min(1100, portrait ? box.w : (box.w - gap * (n - 1)) / Math.max(1, n));
  const room = portrait ? (end - split - gap * (n - 1)) / Math.max(1, n) : end - split;
  let size = 48;
  const rows = () => boxes.map((b) => wrap(b, size, bw - 72));
  const tall = () => Math.max(1, ...rows().map((r) => r.length)) * size * 1.25 + 72;
  while (size > 22 && tall() > room) size -= 2;
  const bh = Math.min(room, Math.max(170, tall()));
  const down = portrait ? n : 1;
  const bx = box.x + (box.w - (portrait ? bw : n * bw + (n - 1) * gap)) / 2;
  const by = split + (end - split - down * bh - (down - 1) * gap) / 2;
  return (
    <g>
      {number && (
        <>
          <circle cx={box.x + 48} cy={box.y + 48} r={48} fill={C.cyan} />
          <text x={box.x + 48} y={box.y + 48} fontSize={50} fontWeight={800} fill={C.panel} textAnchor="middle" dominantBaseline="central">
            {number}
          </text>
        </>
      )}
      <text x={left} y={box.y + 48} fontSize={fit(title, 64, box.x + box.w - left, 30)} fontWeight={800} fill={C.text} dominantBaseline="central">
        {title}
      </text>
      {keys.map((k, i) => (
        <g key={i} fontSize={keySize} fontWeight={700} textAnchor="middle" dominantBaseline="central">
          <rect x={starts[i]} y={keyY + keySize * 0.16} width={widths()[i]} height={keyH} rx={keySize * 0.35} fill={C.edge} />
          <rect x={starts[i]} y={keyY} width={widths()[i]} height={keyH} rx={keySize * 0.35} fill={C.bar} stroke={C.yellow} strokeWidth={4} />
          <text x={starts[i] + widths()[i] / 2} y={keyY + keyH / 2} fill={C.text}>
            {k}
          </text>
          {i > 0 && (
            <text x={starts[i] - keySize * 0.525} y={keyY + keyH / 2} fill={C.muted}>
              +
            </text>
          )}
        </g>
      ))}
      {hasCode && <CodeBody spec={{ kind: 'code', code: codeLines(spec.code).slice(0, 6).join('\n'), file: spec.file }} box={{ x: box.x, y: y0, w: box.w, h: split - y0 + 60 }} />}
      {rows().map((row, i) => {
        const x = bx + (portrait ? 0 : i * (bw + gap));
        const y = by + (portrait ? i * (bh + gap) : 0);
        return (
          <g key={i}>
            <rect x={x} y={y} width={bw} height={bh} rx={24} fill={C.panel} stroke={C.cyan} strokeOpacity={i === n - 1 ? 1 : 0.55} strokeWidth={4} />
            {row.map((l, k) => (
              <text key={k} x={x + bw / 2} y={y + bh / 2 + (k - (row.length - 1) / 2) * size * 1.25} fontSize={size} fontWeight={700} fill={C.text} textAnchor="middle" dominantBaseline="central">
                {l}
              </text>
            ))}
          </g>
        );
      })}
    </g>
  );
}

export function SlidePicture({ spec, portrait = false }: { spec: SlideSpec; portrait?: boolean }) {
  const id = useId();
  const [w, h] = portrait ? [1080, 1920] : [1920, 1080];
  const box: Box = portrait ? { x: 65, y: 154, w: 950, h: 1190 } : { x: 86, y: 65, w: 1748, h: 799 };
  const names: Record<string, string> = { stack: 'Stack', queue: 'Queue' };
  const heading = spec.kind === 'title' || spec.kind === 'trick' ? '' : (str(spec.title) || names[spec.kind] || '').slice(0, 70);
  const headSize = fit(heading, 50, box.w);
  const headH = heading ? headSize * 1.18 + 34 : 0;
  const body: Box = { ...box, y: box.y + headH, h: box.h - headH };
  const bodies: Record<string, ReactNode> = {
    code: <CodeBody spec={spec} box={body} />,
    points: <PointsBody spec={spec} box={body} />,
    flow: <FlowBody spec={spec} box={body} portrait={portrait} />,
    stack: <StackBody spec={spec} box={body} />,
    queue: <StackBody spec={spec} box={body} />,
    title: <TitleBody spec={spec} box={body} />,
    trick: <TrickSlide spec={spec} box={body} portrait={portrait} />,
  };
  return (
    <svg className="slide-picture" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Slide: ${slideCaption(spec)}`}>
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#090d1b" />
          <stop offset="1" stopColor="#121730" />
        </linearGradient>
        <radialGradient id={`${id}a`}>
          <stop offset="0" stopColor="#0a3c50" />
          <stop offset="1" stopColor="#0a3c50" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}b`}>
          <stop offset="0" stopColor="#3c1246" />
          <stop offset="1" stopColor="#3c1246" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width={w} height={h} fill={`url(#${id}bg)`} />
      <circle cx={100} cy={100} r={800} fill={`url(#${id}a)`} />
      <circle cx={w - 100} cy={h - 60} r={800} fill={`url(#${id}b)`} />
      {heading && (
        <>
          <text x={box.x} y={box.y + headSize * 0.9} fontSize={headSize} fontWeight={800} fill={C.text}>
            {heading}
          </text>
          <rect x={box.x} y={box.y + headSize * 1.18} width={110} height={6} fill={C.cyan} />
        </>
      )}
      {bodies[spec.kind] ?? <ArrayBody spec={spec} box={body} />}
    </svg>
  );
}
