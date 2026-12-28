import { loadConfig } from './configuration';

const base = { JWT_SECRET: 'x'.repeat(32), DB_USER: 'u', DB_PASSWORD: 'p', DB_NAME: 'n' };
const limit = (value?: string) => loadConfig({ ...base, DAILY_IMAGES_PER_USER: value }).dailyImagesPerUser;

describe('DAILY_IMAGES_PER_USER', () => {
  it('is 80 unless set, and 0 means no limit', () => {
    expect(limit()).toBe(80);
    expect(limit('')).toBe(80);
    expect(limit('12')).toBe(12);
    expect(limit('0')).toBeNull();
  });

  it('refuses anything that is not a whole number', () => {
    expect(() => limit('lots')).toThrow('DAILY_IMAGES_PER_USER');
    expect(() => limit('-1')).toThrow('DAILY_IMAGES_PER_USER');
  });
});

describe('secrets', () => {
  const live = { ...base, NODE_ENV: 'production', TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32), CORS_ORIGIN: 'https://vidzzora.example', SMTP_HOST: 'smtp.example', CONTACT_EMAIL: 'owner@example.com' };

  it('refuses a short or placeholder JWT_SECRET', () => {
    expect(() => loadConfig({ ...base, JWT_SECRET: 'short' })).toThrow('JWT_SECRET');
    expect(() => loadConfig({ ...base, JWT_SECRET: 'change-me-to-a-long-random-string' })).toThrow('JWT_SECRET');
  });

  it('refuses to go live without an encryption key or https', () => {
    expect(loadConfig(live).production).toBe(true);
    expect(() => loadConfig({ ...live, TOKEN_ENCRYPTION_KEY: '' })).toThrow('TOKEN_ENCRYPTION_KEY');
    expect(() => loadConfig({ ...live, CORS_ORIGIN: 'http://vidzzora.example' })).toThrow('https://');
  });

  it('refuses to go live without email or a contact address', () => {
    expect(() => loadConfig({ ...live, SMTP_HOST: '' })).toThrow('SMTP_HOST');
    expect(() => loadConfig({ ...live, CONTACT_EMAIL: '' })).toThrow('CONTACT_EMAIL');
  });

  it('takes a Google app password the way Google shows it', () => {
    expect(loadConfig({ ...base, SMTP_HOST: 'smtp.gmail.com', SMTP_PASSWORD: 'abcd efgh ijkl mnop' }).mail.password).toBe('abcdefghijklmnop');
  });
});
