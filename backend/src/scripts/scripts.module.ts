import { Logger, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { SCRIPT_PROVIDER, ScriptProvider } from './script-provider';
import { FakeScriptProvider } from './fake-script.provider';
import { GeminiScriptProvider } from './gemini-script.provider';
import { PollinationsScriptProvider } from './pollinations-script.provider';
import { OpenAiCompatibleScriptProvider } from './openai-compatible-script.provider';
import { FallbackScriptProvider } from './fallback-script.provider';

const models = (list: string) => list.split(',').map((m) => m.trim()).filter(Boolean);

/**
 * The free script services to try, best first. Services without a key are left out.
 * Gemini (flash, then flash-lite) > Groq > Cerebras > OpenRouter free models > NVIDIA >
 * Cloudflare > local Ollama > Pollinations (no key).
 */
export function freeScriptChain(s: AppConfig['script']): ScriptProvider[] {
  const chain: ScriptProvider[] = [];
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  if (s.geminiKey) chain.push(new GeminiScriptProvider(s.geminiKey, s.geminiModel, sleep, 2, 60_000));
  if (s.groqKey) chain.push(new OpenAiCompatibleScriptProvider('groq', 'https://api.groq.com/openai/v1', s.groqKey, models(s.groqModel)));
  if (s.cerebrasKey) {
    chain.push(new OpenAiCompatibleScriptProvider('cerebras', 'https://api.cerebras.ai/v1', s.cerebrasKey, models(s.cerebrasModel)));
  }
  if (s.openrouterKey) {
    chain.push(new OpenAiCompatibleScriptProvider('openrouter', 'https://openrouter.ai/api/v1', s.openrouterKey, models(s.openrouterModel)));
  }
  if (s.nvidiaKey) {
    chain.push(new OpenAiCompatibleScriptProvider('nvidia', 'https://integrate.api.nvidia.com/v1', s.nvidiaKey, models(s.nvidiaModel)));
  }
  if (s.cloudflareAccountId && s.cloudflareToken) {
    const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(s.cloudflareAccountId)}/ai/v1`;
    chain.push(new OpenAiCompatibleScriptProvider('cloudflare', base, s.cloudflareToken, models(s.cloudflareModel)));
  }
  if (s.ollamaUrl) {
    const base = `${s.ollamaUrl.replace(/\/+$/, '').replace(/\/v1$/, '')}/v1`;
    chain.push(new OpenAiCompatibleScriptProvider('ollama', base, '', models(s.ollamaModel), 300_000));
  }
  chain.push(new PollinationsScriptProvider(s.pollinationsToken));
  return chain;
}

@Module({
  providers: [
    {
      provide: SCRIPT_PROVIDER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => {
        const s = config.script;
        // "auto": every free service that is set up, one after another until one works.
        if (s.provider === 'auto') {
          const chain = freeScriptChain(s);
          const backups = chain.filter((p) => p.name !== 'gemini' && !(p.name === 'pollinations' && !s.pollinationsToken));
          new Logger('Scripts').log(`Script writers, in order: ${chain.map((p) => p.name).join(' > ')}`);
          if (!backups.length) {
            new Logger('Scripts').warn(
              'No backup script writer has a key, so when Gemini is busy only the keyless Pollinations service is left, and it often refuses. ' +
                'Add a free GROQ_API_KEY (console.groq.com/keys) or CEREBRAS_API_KEY to backend/.env.',
            );
          }
          return new FallbackScriptProvider(chain);
        }
        if (s.provider === 'gemini') return new GeminiScriptProvider(s.geminiKey, s.geminiModel);
        if (s.provider === 'pollinations') return new PollinationsScriptProvider(s.pollinationsToken);
        return new FakeScriptProvider();
      },
    },
  ],
  exports: [SCRIPT_PROVIDER],
})
export class ScriptsModule {}
