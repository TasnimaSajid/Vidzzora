import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { rewriteTask, scriptTask } from './gemini-script.provider';
import { extractJson } from './pollinations-script.provider';
import { RewrittenScene, SceneRewriteRequest } from './scene-rewrite';
import { DetailsRequest, detailsTask, VideoDetails } from './video-details';
import { GeneratedScript, ScriptProvider, ScriptRequest, WritingTask } from './script-provider';

/**
 * Writes scripts with any service that speaks the OpenAI "chat completions" format:
 * Groq, OpenRouter and a local Ollama all do. Used as free fallbacks behind Gemini.
 */
@Injectable()
export class OpenAiCompatibleScriptProvider implements ScriptProvider {
  private readonly logger = new Logger(OpenAiCompatibleScriptProvider.name);

  constructor(
    readonly name: string,
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly models: string[],
    private readonly timeoutMs = 120_000,
  ) {}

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
    const prompt = `${task.prompt}\n\n${task.shape}`;
    let last = 'no answer';
    for (const model of this.models) {
      for (const jsonMode of [true, false]) {
        let res: Response;
        try {
          res = await fetch(`${this.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
              'X-Title': 'Vidzzora',
            },
            body: JSON.stringify({
              model,
              messages: [
                {
                  role: 'system',
                  content:
                    'You write tight, entertaining scripts for narrated videos. You answer only with valid JSON.',
                },
                { role: 'user', content: prompt },
              ],
              ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
              temperature: 0.8,
            }),
            signal: AbortSignal.timeout(this.timeoutMs),
          });
        } catch (e) {
          last = `${model} unreachable (${(e as Error).message})`;
          this.logger.warn(`${this.name}: ${last}`);
          break;
        }
        if (!res.ok) {
          last = `${model} answered ${res.status}`;
          this.logger.warn(`${this.name} ${model} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
          if (res.status === 401 || res.status === 403) {
            throw new BadGatewayException(`${this.name} refused the key (${res.status}). Check it in backend/.env.`);
          }
          // Some services do not take the JSON switch: ask once more without it.
          if (jsonMode && (res.status === 400 || res.status === 422)) continue;
          break;
        }
        const body = (await res.json().catch(() => null)) as {
          choices?: { finish_reason?: string; message?: { content?: string } }[];
        } | null;
        const text = body?.choices?.[0]?.message?.content;
        try {
          if (body?.choices?.[0]?.finish_reason === 'length') throw new Error('it ran out of room before the script was finished');
          if (!text) throw new Error('empty answer');
          return task.parse(extractJson(text));
        } catch (e) {
          last = `${model} gave an unusable answer (${(e as Error).message})`;
          this.logger.warn(`${this.name}: ${last}`);
        }
        break;
      }
    }
    throw new ServiceUnavailableException(`${this.name} could not write the script (${last}).`);
  }
}
