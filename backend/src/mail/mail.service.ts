import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';
import { APP_CONFIG, AppConfig } from '../config/configuration';

export interface Letter {
  to: string;
  subject: string;
  /** Plain paragraphs. The link gets its own line. */
  before: string;
  link: string;
  after: string;
}

/** Sends the app's few letters through any SMTP service. Without one, the letter is printed in the backend's window. */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: Transporter | null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    const m = config.mail;
    this.transport = m.host
      ? createTransport({
          host: m.host,
          port: m.port,
          secure: m.port === 465,
          // Never sends the password or a letter over an open line, except to a test server on this computer.
          requireTLS: m.port !== 465 && !['localhost', '127.0.0.1'].includes(m.host),
          auth: m.user ? { user: m.user, pass: m.password } : undefined,
          connectionTimeout: 15_000,
          socketTimeout: 30_000,
        })
      : null;
  }

  get isOn(): boolean {
    return this.transport !== null;
  }

  /** Never throws and is not waited for, so an answer does not tell whether a letter went out. */
  send(letter: Letter): void {
    if (!this.transport) {
      this.logger.warn(`Email is not set up (SMTP_HOST in backend/.env). "${letter.subject}" for ${letter.to}: ${letter.link}`);
      return;
    }
    this.transport
      .sendMail({
        from: this.config.mail.from,
        to: letter.to,
        subject: letter.subject,
        text: `${letter.before}\n\n${letter.link}\n\n${letter.after}\n`,
      })
      .catch((e: Error) => this.logger.error(`An email could not be sent: ${e.message}`));
  }
}
