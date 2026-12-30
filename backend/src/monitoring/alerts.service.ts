import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { MailService } from '../mail/mail.service';

const HOUR = 3_600_000;
/** At most this many letters a day, so one bad night cannot fill the inbox or use up the email allowance. */
const LETTERS_PER_DAY = 20;

/** Tells the owner by email when something is broken. The same problem is sent once every six hours. */
@Injectable()
export class AlertsService {
  private readonly logger = new Logger('Alerts');
  private readonly raisedAt = new Map<string, number>();
  private readonly letters: number[] = [];
  private readonly counts = new Map<string, { count: number; endsAt: number }>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly mail: MailService,
  ) {}

  /** `key` names the problem, so a repeat of it is recognised. */
  raise(key: string, subject: string, detail: string, now = Date.now()): void {
    if (now - (this.raisedAt.get(key) ?? -Infinity) < 6 * HOUR) return;
    this.raisedAt.set(key, now);
    this.logger.error(`${subject}: ${detail}`);
    while (this.letters.length && now - this.letters[0] >= 24 * HOUR) this.letters.shift();
    if (!this.config.alertEmail || !this.mail.isOn || this.letters.length >= LETTERS_PER_DAY) return;
    this.letters.push(now);
    this.mail.send({
      to: this.config.alertEmail,
      subject: `Vidzzora: ${subject}`,
      before: detail,
      link: this.config.corsOrigin.split(',')[0],
      after: 'You get this because you run Vidzzora. The same problem is not sent again for six hours. The server log has the details.',
    });
  }

  /** Counts one event, and raises the alert once there were `max` of them within an hour. */
  tally(key: string, max: number, subject: string, detail: string, now = Date.now()): void {
    let c = this.counts.get(key);
    if (!c || c.endsAt <= now) {
      c = { count: 0, endsAt: now + HOUR };
      this.counts.set(key, c);
    }
    c.count += 1;
    if (c.count === max) this.raise(key, subject, `${detail} (${max} times within an hour)`, now);
  }

  /** The problem is over, so the next one is sent at once. */
  clear(key: string): void {
    this.raisedAt.delete(key);
  }
}
