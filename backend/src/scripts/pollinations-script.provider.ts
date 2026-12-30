import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { rewriteTask, scriptTask } from './gemini-script.provider';
import { RewrittenScene, SceneRewriteRequest } from './scene-rewrite';
import { DetailsRequest, detailsTask, VideoDetails } from './video-details';
import { GeneratedScript, ScriptProvider, ScriptRequest, WritingTask } from './script-provider';

/** The keyless service (old, often refused now) and the current one, which needs a free key from enter.pollinations.ai. */
const KEYLESS_URL = 'https://text.pollinations.ai/openai';
const KEYED_URL = 'https://gen.pollinations.ai/v1/chat/completions';

/** Pulls the JSON object out of a model answer that may wrap it in a code fence or prose. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in the answer');
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * Writes scripts with Pollinations' free text service. It needs no account or key, so it
 * is what the app uses when no GEMINI_API_KEY is set. Free services change and have rate
 * limits: when it is busy the user gets a clear "try again" message.
 */
@Injectable()
export class PollinationsScriptProvider implements ScriptProvider {
  readonly name = 'pollinations';
  private readonly logger = new Logger(PollinationsScriptProvider.name);

  constructor(private readonly token: string = '') {}

  generate(req: ScriptRequest): Promise<GeneratedScript> {
    return this.ask(scriptTask(req));
  }

  rewriteScenes(req: SceneRewriteRequest): Promise<RewrittenScene[]> {
    return this.ask(rewriteTask(req));
  }

  writeDetails(req: DetailsRequest): Promise<VideoDetails> {
    return this.ask(detailsTask(req));
  }

  private async ask<T>(task: WritingTask<T>): Promise<T> {
    let lastError = 'no answer';
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await fetch(this.token ? KEYED_URL : KEYLESS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
        body: JSON.stringify({
          model: 'openai',
          messages: [
            { role: 'system', content: 'You write tight, entertaining scripts for narrated videos. You answer only with valid JSON.' },
            { role: 'user', content: `${task.prompt}\n\n${task.shape}` },
          ],
          response_format: { type: 'json_object' },
          private: true,
        }),
        signal: AbortSignal.timeout(90_000),
      }).catch((e: Error) => {
        throw new ServiceUnavailableException(`The free script service is unreachable (${e.message}). Check your internet, or set GEMINI_API_KEY.`);
      });
      if (res.status === 429) {
        throw new ServiceUnavailableException('The free script service is busy. Wait a minute and try again, or set GEMINI_API_KEY.');
      }
      if (!res.ok) {
        lastError = `status ${res.status}`;
        this.logger.warn(`Pollinations ${res.status}: ${(await res.text()).slice(0, 300)}`);
        // No key, or a refused one: asking again will not help.
        if (res.status === 401 || res.status === 402 || res.status === 403) {
          throw new ServiceUnavailableException(
            this.token
              ? `Pollinations refused the key (${res.status}). Check POLLINATIONS_TOKEN in backend/.env.`
              : `The keyless Pollinations service refused the request (${res.status}). Add a free key from enter.pollinations.ai as POLLINATIONS_TOKEN.`,
          );
        }
        continue;
      }
      const body = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
      const text = body?.choices?.[0]?.message?.content;
      if (!text) {
        lastError = 'empty answer';
        continue;
      }
      try {
        return task.parse(extractJson(text));
      } catch (e) {
        lastError = (e as Error).message;
        this.logger.warn(`Pollinations answer not usable (attempt ${attempt}): ${lastError}`);
      }
    }
    throw new BadGatewayException(`The free script service did not return a usable script (${lastError}). Try again.`);
  }
}
