/** Reads and checks environment variables once at startup. */
export interface AppConfig {
  /** NODE_ENV=production: the app is live, so unsafe settings stop it from starting. */
  production: boolean;
  port: number;
  /** Which network address to listen on. 127.0.0.1: only this computer. */
  host: string;
  /** How many reverse proxies stand in front of the backend. */
  trustProxy: number;
  corsOrigin: string;
  db: { host: string; port: number; user: string; password: string; name: string };
  jwt: { secret: string; expiresIn: string };
  tokenEncryptionKey: string;
  engine: { mode: 'fake' | 'http'; url: string; token: string; dataDir: string };
  /** Pictures each creator may make per UTC day. Null means no limit. */
  dailyImagesPerUser: number | null;
  script: {
    provider: 'fake' | 'gemini' | 'pollinations' | 'auto';
    geminiKey: string;
    geminiModel: string;
    pollinationsToken: string;
    groqKey: string;
    groqModel: string;
    openrouterKey: string;
    openrouterModel: string;
    ollamaUrl: string;
    ollamaModel: string;
    cerebrasKey: string;
    cerebrasModel: string;
    nvidiaKey: string;
    nvidiaModel: string;
    cloudflareAccountId: string;
    cloudflareToken: string;
    cloudflareModel: string;
  };
  /** "Log in with Cloudflare" for users' own image accounts. Off until clientId and clientSecret are set. */
  cloudflare: { clientId: string; clientSecret: string; redirectUri: string; scopes: string };
  /** The email service for confirmations and new passwords. An empty host: letters are only printed in the backend's window. */
  mail: { host: string; port: number; user: string; password: string; from: string };
  /** Who runs the site, for the privacy policy and the terms. */
  operator: { name: string; email: string };
  /** Who gets a letter when something breaks. Empty: problems are only logged. */
  alertEmail: string;
  /** A file the backup job touches after each good backup. Empty where there is no such job. */
  backupStatusFile: string;
  youtube: { mode: 'fake' | 'live'; clientId: string; clientSecret: string; redirectUri: string };
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. See backend/.env.example.`);
  return v;
}

/** 0 switches the limit off; anything that is not a whole number stops the app at startup. */
function dailyImages(env: NodeJS.ProcessEnv): number | null {
  const n = Number(env.DAILY_IMAGES_PER_USER || 80);
  if (!Number.isInteger(n) || n < 0) throw new Error('DAILY_IMAGES_PER_USER must be a whole number, or 0 for no limit.');
  return n || null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const engineMode = (env.ENGINE_MODE ?? 'fake') as AppConfig['engine']['mode'];
  const scriptProvider = (env.SCRIPT_PROVIDER ?? 'fake') as AppConfig['script']['provider'];
  const youtubeMode = (env.YOUTUBE_MODE ?? 'fake') as AppConfig['youtube']['mode'];
  const jwtSecret = required(env, 'JWT_SECRET');
  // Whoever knows this secret can sign in as anyone.
  if (jwtSecret.length < 32 || jwtSecret.startsWith('change-me')) {
    throw new Error('JWT_SECRET must be a random text of at least 32 characters. Run setup again, or see backend/.env.example.');
  }
  const production = env.NODE_ENV === 'production';
  const tokenKey = env.TOKEN_ENCRYPTION_KEY ?? '';
  if (tokenKey && !/^[0-9a-f]{64}$/i.test(tokenKey)) throw new Error('TOKEN_ENCRYPTION_KEY must be 64 hex characters.');
  const trustProxy = Number(env.TRUST_PROXY || 0);
  if (!Number.isInteger(trustProxy) || trustProxy < 0) throw new Error('TRUST_PROXY must be the number of proxies in front of the backend, or 0.');
  if (production) {
    if (!tokenKey) throw new Error('Set TOKEN_ENCRYPTION_KEY before going live: it locks the saved YouTube and API keys.');
    const open = (env.CORS_ORIGIN ?? '').split(',').filter((o) => !o.startsWith('https://'));
    if (!env.SMTP_HOST) throw new Error('Set SMTP_HOST and the other SMTP settings before going live: people confirm their email and reset their password with it.');
    if (!env.CONTACT_EMAIL) throw new Error('Set CONTACT_EMAIL before going live: the privacy policy must say how to reach you.');
    if (open.length) throw new Error('CORS_ORIGIN must be the https:// address of the live site.');
  }
  return {
    production,
    port: Number(env.PORT ?? 3000),
    host: env.HOST || '127.0.0.1',
    trustProxy,
    corsOrigin: env.CORS_ORIGIN ?? 'http://localhost:5173',
    db: {
      host: env.DB_HOST ?? 'localhost',
      port: Number(env.DB_PORT ?? 5432),
      user: required(env, 'DB_USER'),
      password: required(env, 'DB_PASSWORD'),
      name: required(env, 'DB_NAME'),
    },
    jwt: { secret: jwtSecret, expiresIn: env.JWT_EXPIRES_IN ?? '2h' },
    tokenEncryptionKey: tokenKey,
    engine: {
      mode: engineMode,
      url: env.VF_API_URL ?? 'http://127.0.0.1:8765/api/v1',
      token: engineMode === 'http' ? required(env, 'VF_API_TOKEN') : (env.VF_API_TOKEN ?? ''),
      dataDir: env.VF_ENGINE_DIR ?? '../engine',
    },
    dailyImagesPerUser: dailyImages(env),
    script: {
      provider: scriptProvider,
      geminiKey: scriptProvider === 'gemini' ? required(env, 'GEMINI_API_KEY') : (env.GEMINI_API_KEY ?? ''),
      geminiModel: env.GEMINI_MODEL ?? 'gemini-flash-latest',
      pollinationsToken: env.POLLINATIONS_TOKEN || env.POLLINATIONS_API_KEY || '',
      groqKey: env.GROQ_API_KEY ?? '',
      groqModel: env.GROQ_MODEL || 'llama-3.3-70b-versatile,openai/gpt-oss-120b',
      openrouterKey: env.OPENROUTER_API_KEY ?? '',
      openrouterModel: env.OPENROUTER_MODEL || 'openrouter/free,meta-llama/llama-3.3-70b-instruct:free',
      ollamaUrl: env.OLLAMA_URL ?? '',
      ollamaModel: env.OLLAMA_MODEL || 'llama3.2',
      cerebrasKey: env.CEREBRAS_API_KEY ?? '',
      cerebrasModel: env.CEREBRAS_MODEL || 'gpt-oss-120b,llama-3.3-70b',
      nvidiaKey: env.NVIDIA_API_KEY ?? '',
      nvidiaModel: env.NVIDIA_MODEL || 'meta/llama-3.3-70b-instruct,openai/gpt-oss-120b',
      cloudflareAccountId: env.SCRIPT_CLOUDFLARE_ACCOUNT_ID ?? '',
      cloudflareToken: env.SCRIPT_CLOUDFLARE_API_TOKEN ?? '',
      cloudflareModel: env.SCRIPT_CLOUDFLARE_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast,@cf/openai/gpt-oss-120b',
    },
    cloudflare: {
      clientId: env.CLOUDFLARE_OAUTH_CLIENT_ID ?? '',
      clientSecret: env.CLOUDFLARE_OAUTH_CLIENT_SECRET ?? '',
      redirectUri: env.CLOUDFLARE_OAUTH_REDIRECT_URI || `${env.CORS_ORIGIN ?? 'http://localhost:5173'}/images`,
      scopes: env.CLOUDFLARE_OAUTH_SCOPES || 'account-settings.read ai.read ai.write offline_access',
    },
    mail: {
      host: env.SMTP_HOST ?? '',
      port: Number(env.SMTP_PORT || 587),
      user: env.SMTP_USER ?? '',
      // Google shows its app passwords in groups of four with spaces between them.
      password: /gmail|google/.test(env.SMTP_HOST ?? '') ? (env.SMTP_PASSWORD ?? '').replace(/\s/g, '') : (env.SMTP_PASSWORD ?? ''),
      from: env.MAIL_FROM || (env.SMTP_USER ? `Vidzzora <${env.SMTP_USER}>` : 'Vidzzora <no-reply@vidzzora.local>'),
    },
    operator: { name: env.OPERATOR_NAME ?? '', email: env.CONTACT_EMAIL ?? '' },
    alertEmail: env.ALERT_EMAIL || env.CONTACT_EMAIL || '',
    backupStatusFile: env.BACKUP_STATUS_FILE ?? '',
    youtube: {
      mode: youtubeMode,
      clientId: env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
      redirectUri: env.GOOGLE_REDIRECT_URI ?? 'http://localhost:3000/api/channels/youtube/callback',
    },
  };
}

export const APP_CONFIG = 'APP_CONFIG';
