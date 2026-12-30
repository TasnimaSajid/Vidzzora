/**
 * Turns limits, busy services and other stops into plain words for a friendly card.
 * The backend sends `details.problem` for script writers; picture limits come from the
 * engine as text, so those are read from the message itself.
 */
import { ApiError } from './client';

export type ProblemKind =
  | 'script_limit'
  | 'script_busy'
  | 'image_limit'
  | 'image_shared_limit'
  | 'image_busy'
  | 'image_account'
  | 'offline'
  | 'server'
  | 'forbidden'
  | 'not_found'
  | 'restart'
  | 'other';

export interface Problem {
  kind: ProblemKind;
  title: string;
  text: string;
  /** When the free allowance comes back, if known. */
  resetsAt?: Date;
  /** Seconds to wait before "Try again" is worth pressing. */
  retryAfterSec?: number;
  /** Ways to keep going, shown under "What can I do?". */
  tips: string[];
  /** Pictures the user may make per day, when the message says. */
  dailyPictures?: number;
  /** Limits and busy services get the big friendly card; the rest stay small. */
  friendly: boolean;
}

const UTC_TIME = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC/;

function utc(text: string): Date | undefined {
  const m = UTC_TIME.exec(text);
  if (!m) return undefined;
  const d = new Date(`${m[1]}T${m[2]}:00Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** The next midnight UTC, when the free daily allowances reset. */
function nextUtcMidnight(): Date {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
}

/** Engine and server errors that are file paths, Python exceptions or stack traces. */
export function isTechnical(text: string): boolean {
  return /Errno|Traceback|Exception|[A-Za-z]:\\|\/(app|tmp|usr|data|work)\/|\.py\b|ENOENT|EACCES|\.env\b|_TOKEN\b|_KEY\b|start\.bat|vf (run|serve)|ECONN|stack|HTTP \d{3}|\{.*\}|undefined|null is not/i.test(
    text,
  );
}

export function explain(error: unknown): Problem {
  const status = error instanceof ApiError ? error.status : undefined;
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const text = raw.replace(/^Paused:\s*/i, '').trim();
  const details = error instanceof ApiError && error.details && typeof error.details === 'object' && !Array.isArray(error.details)
    ? (error.details as { problem?: string; retryAfterSec?: number })
    : undefined;

  if (details?.problem === 'script_limit' || (!details && /script|gemini|writer/i.test(text) && /limit|quota|429/i.test(text))) {
    return {
      kind: 'script_limit',
      title: 'The script writers need a breather',
      text: 'The free AI writers have used up their limit for the moment. Nothing is lost: your project and settings are saved.',
      retryAfterSec: details?.retryAfterSec ?? 300,
      tips: [
        'Wait a few minutes and press Try again. Free limits refill on their own.',
        'Gemini resets its daily allowance at midnight Pacific time.',
      ],
      friendly: true,
    };
  }
  if (details?.problem === 'script_busy' || (!details && /script|gemini|writer/i.test(text) && /busy|503|unreachable|overloaded/i.test(text))) {
    return {
      kind: 'script_busy',
      title: 'Lots of people are writing right now',
      text: 'Every free script writer is busy at the moment. This usually clears up within a minute.',
      retryAfterSec: details?.retryAfterSec ?? 60,
      tips: [
        'Press Try again when the timer runs out.',
        'Your project is saved, so you can leave and come back later.',
      ],
      friendly: true,
    };
  }

  if (details?.problem === 'image_account' || /cloudflare (account|login)\b.*\b(images page first|has ended|can no longer be read|not connected any more)/i.test(text)) {
    const again = !/images page first/i.test(text);
    return {
      kind: 'image_account',
      title: again ? 'Connect Cloudflare again' : 'Connect your free Cloudflare account first',
      text: again
        ? 'Your Cloudflare connection has stopped working. Your video and finished pictures are kept.'
        : "Your videos' pictures are made on your own free Cloudflare account, about 95 a day. Your video is saved and waits for you.",
      tips: [],
      friendly: true,
    };
  }
  const pictures = /used your (\d+) pictures for today/i.exec(text);
  if (pictures) {
    return {
      kind: 'image_limit',
      title: `You made all ${pictures[1]} pictures for today`,
      text: 'Great work! Your finished pictures are kept. The render carries on from where it stopped once your daily pictures refill.',
      resetsAt: utc(text) ?? nextUtcMidnight(),
      dailyPictures: Number(pictures[1]),
      tips: [
        'Come back when the timer runs out and press Render again. Finished pictures are not made twice.',
      ],
      friendly: true,
    };
  }
  if (/neurons are used up|daily (allowance|limit)|free allowance|quota/i.test(text) && /picture|image|cloudflare|neuron/i.test(text)) {
    return {
      kind: 'image_shared_limit',
      title: 'The picture studio is closed for today',
      text: 'The free Cloudflare picture allowance for today is used up. Your finished pictures are kept.',
      resetsAt: utc(text) ?? nextUtcMidnight(),
      tips: [
        'Come back when the timer runs out and render again. It picks up where it stopped.',
      ],
      friendly: true,
    };
  }
  if (/image service .* not answering|picture service/i.test(text)) {
    return {
      kind: 'image_busy',
      title: 'The picture service is not answering',
      text: 'The free picture service did not respond. Finished pictures are kept, so nothing has to be made twice.',
      retryAfterSec: 60,
      tips: ['Check your internet connection.', 'Wait a minute and try again.'],
      friendly: true,
    };
  }

  if (status === 0 || /cannot reach the server|failed to fetch|network/i.test(text)) {
    return {
      kind: 'offline',
      title: 'Cannot reach Vidzzora',
      text: 'Vidzzora could not be reached just now. Check your internet connection; the site may also be taking a short break.',
      retryAfterSec: 5,
      tips: ['Check your internet connection, then try again.', 'If it keeps happening, wait a few minutes. Nothing you made is lost.'],
      friendly: true,
    };
  }
  if (status === 403) {
    return { kind: 'forbidden', title: 'Not allowed', text: text || 'You do not have permission to do this.', tips: [], friendly: false };
  }
  const fields = error instanceof ApiError ? error.fieldErrors : [];
  // The page is newer than the server it talks to: the app was updated while it was running.
  if ((status === 404 && /^Cannot (GET|POST|PUT|PATCH|DELETE) \//.test(text)) || (status === 400 && fields.some((f) => /^property \S+ should not exist$/.test(f)))) {
    return {
      kind: 'restart',
      title: 'Vidzzora is being updated',
      text: 'Nothing was saved or sent. Refresh the page in a few minutes and try once more.',
      tips: [],
      friendly: false,
    };
  }
  if (status === 404) {
    return { kind: 'not_found', title: 'Not found', text: 'This item is gone or was never there.', tips: [], friendly: false };
  }
  if ((status !== undefined && status >= 500) || isTechnical(text)) {
    return {
      kind: 'server',
      title: 'Something went wrong on our side',
      text: isTechnical(text) || !text ? 'The server hit a problem that is not your fault. Try again in a moment.' : text,
      tips: [],
      friendly: false,
    };
  }
  return {
    kind: 'other',
    title: 'That did not work',
    text: [text || 'Something went wrong.', ...fields].join(' '),
    tips: [],
    friendly: false,
  };
}

/** One line for a toast or a form: plain words, never a stack trace. */
export function friendlyText(error: unknown): string {
  const p = explain(error);
  return p.kind === 'other' || p.kind === 'forbidden' ? p.text : `${p.title}. ${p.text}`;
}
