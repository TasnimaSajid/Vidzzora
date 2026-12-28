import { randomBytes } from 'crypto';
import { decryptSecret, encryptSecret } from './crypto.util';

describe('token encryption', () => {
  const key = randomBytes(32).toString('hex');

  it('round-trips and never stores the plain token', () => {
    const blob = encryptSecret('1//refresh-token', key);
    expect(blob).not.toContain('refresh');
    expect(decryptSecret(blob, key)).toBe('1//refresh-token');
  });

  it('rejects a tampered value', () => {
    const blob = Buffer.from(encryptSecret('secret', key), 'base64');
    blob[blob.length - 1] ^= 1;
    expect(() => decryptSecret(blob.toString('base64'), key)).toThrow();
  });

  it('rejects a key of the wrong length', () => {
    expect(() => encryptSecret('x', 'abcd')).toThrow(/64 hex/);
  });
});
