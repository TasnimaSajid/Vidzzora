import type { DataSource } from 'typeorm';
import type { AppConfig } from '../config/configuration';
import type { MailService } from '../mail/mail.service';
import { AlertsService } from './alerts.service';
import { HealthService } from './health.service';
import { RequestLog } from './request-log';

const HOUR = 3_600_000;
const config = { alertEmail: 'owner@example.com', corsOrigin: 'https://vidzzora.example', engine: { mode: 'fake', dataDir: '.' }, backupStatusFile: '' } as AppConfig;

function setUp(isOn = true) {
  const send = jest.fn();
  const alerts = new AlertsService(config, { isOn, send } as unknown as MailService);
  return { send, alerts };
}

describe('AlertsService', () => {
  it('sends a problem once, and again after six hours or once it was solved', () => {
    const { send, alerts } = setUp();
    alerts.raise('db', 'down', 'x', 0);
    alerts.raise('db', 'down', 'x', HOUR);
    expect(send).toHaveBeenCalledTimes(1);
    alerts.raise('db', 'down', 'x', 7 * HOUR);
    alerts.clear('db');
    alerts.raise('db', 'down', 'x', 7 * HOUR + 1);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('never sends more than 20 letters a day', () => {
    const { send, alerts } = setUp();
    for (let i = 0; i < 50; i++) alerts.raise(`k${i}`, 's', 'd', i);
    expect(send).toHaveBeenCalledTimes(20);
    alerts.raise('tomorrow', 's', 'd', 25 * HOUR);
    expect(send).toHaveBeenCalledTimes(21);
  });

  it('waits for enough events within one hour', () => {
    const { send, alerts } = setUp();
    alerts.tally('t', 3, 's', 'd', 0);
    alerts.tally('t', 3, 's', 'd', 1);
    alerts.tally('t', 3, 's', 'd', 2 * HOUR);
    alerts.tally('t', 3, 's', 'd', 2 * HOUR + 1);
    expect(send).not.toHaveBeenCalled();
    alerts.tally('t', 3, 's', 'd', 2 * HOUR + 2);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when email is not set up', () => {
    const { send, alerts } = setUp(false);
    alerts.raise('db', 'down', 'x');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('RequestLog', () => {
  const get = (path: string) => ({ method: 'GET', route: { path } });

  it('raises an alert for a server error, not for a visitor mistake', () => {
    const { send, alerts } = setUp();
    const log = new RequestLog(alerts);
    log.done(get('/api/projects/:id'), 404, 5);
    log.done(get('/api/projects/:id'), 503, 5);
    expect(send).not.toHaveBeenCalled();
    log.done(get('/api/projects/:id'), 500, 5);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sums up the hour, slowest route first, and starts again', () => {
    const log = new RequestLog(setUp().alerts);
    for (let i = 0; i < 10; i++) log.done(get('/api/fast'), 200, 10);
    log.done(get('/api/slow'), 200, 900);
    const lines = log.summary();
    expect(lines[0]).toBe('GET /api/slow: 1 requests, half within 900 ms, 95% within 900 ms');
    expect(lines).toHaveLength(2);
    expect(log.summary()).toEqual([]);
  });
});

describe('HealthService', () => {
  const service = (query: () => Promise<unknown>, alerts = setUp().alerts) => new HealthService({ query } as unknown as DataSource, config, alerts);

  it('says what works, and asks the database at most once in ten seconds', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const health = service(query);
    expect(await health.check(0)).toEqual({ status: 'ok', database: 'ok', engine: 'off' });
    await health.check(9_000);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('writes to the owner on the second failed check, not the first', async () => {
    const { send, alerts } = setUp();
    const health = service(() => Promise.reject(new Error('gone')), alerts);
    expect((await health.check()).status).toBe('down');
    await health.watch();
    expect(send).not.toHaveBeenCalled();
    await health.watch();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Vidzzora: the database is not answering' }));
  });
});
