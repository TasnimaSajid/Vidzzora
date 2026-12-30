import { scrubSecrets } from './audit.service';

describe('scrubSecrets', () => {
  it('removes passwords and tokens at any depth', () => {
    expect(
      scrubSecrets({
        title: 'ok',
        password: 'hunter2',
        changes: { refreshToken: 'abc', nested: [{ apiKey: 'k', name: 'n' }] },
      }),
    ).toEqual({ title: 'ok', password: '[removed]', changes: { refreshToken: '[removed]', nested: [{ apiKey: '[removed]', name: 'n' }] } });
  });
});
