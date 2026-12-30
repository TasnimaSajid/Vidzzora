import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { RewrittenScene, SceneRewriteRequest } from './scene-rewrite';
import { DetailsRequest, VideoDetails } from './video-details';
import { GeneratedScript, ScriptProvider, ScriptRequest } from './script-provider';

/**
 * Tries each free script service in order and returns the first good script.
 * When one is busy (503), rate limited (429), times out or has a bad key, the next one gets a go.
 */
/** Words in a failure that mean "free allowance used up" rather than "busy". */
const LIMIT_WORDS = /\b429\b|limit|quota|exhausted|too many requests/i;

export class FallbackScriptProvider implements ScriptProvider {
  private readonly logger = new Logger(FallbackScriptProvider.name);
  private lastUsed = '';

  constructor(private readonly providers: ScriptProvider[]) {
    if (providers.length === 0) throw new Error('FallbackScriptProvider needs at least one provider');
  }

  /** The service that wrote the last script, for the project history. */
  get name(): string {
    return this.lastUsed || this.providers.map((p) => p.name).join(' > ');
  }

  generate(req: ScriptRequest): Promise<GeneratedScript> {
    return this.firstGood('Script written', (p) => p.generate(req));
  }

  rewriteScenes(req: SceneRewriteRequest): Promise<RewrittenScene[]> {
    return this.firstGood('Scenes rewritten', (p) => p.rewriteScenes(req));
  }

  writeDetails(req: DetailsRequest): Promise<VideoDetails> {
    return this.firstGood('YouTube details written', (p) => p.writeDetails(req));
  }

  private async firstGood<T>(done: string, ask: (p: ScriptProvider) => Promise<T>): Promise<T> {
    const failures: string[] = [];
    for (const p of this.providers) {
      try {
        const answer = await ask(p);
        this.lastUsed = p.name;
        if (failures.length) this.logger.log(`${done} by ${p.name} after: ${failures.join('; ')}`);
        return answer;
      } catch (e) {
        const msg = (e as Error).message;
        failures.push(`${p.name}: ${msg}`);
        this.logger.warn(`${p.name} failed, trying the next service. ${msg}`);
      }
    }
    this.logger.warn(`${done}: every service failed. ${failures.join(' | ')}`);
    // The app shows this on a friendly card: plain words, no codes. The details say what kind of stop it is.
    const limited = failures.some((f) => LIMIT_WORDS.test(f));
    throw new ServiceUnavailableException({
      message: limited
        ? 'The free script writers have used up their limit for now. Your project is safe; try again in a little while.'
        : 'The free script writers are all busy right now. Your project is safe; try again in a minute.',
      details: {
        problem: limited ? 'script_limit' : 'script_busy',
        retryAfterSec: limited ? 300 : 60,
        tried: this.providers.map((p) => p.name),
      },
    });
  }
}
