import { Column, CreateDateColumn, Entity, JoinColumn, OneToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { User } from '../users/user.entity';

export type ImageAccountMethod = 'login' | 'token';

/**
 * A user's own Cloudflare account. Their pictures are made on its free daily allowance
 * instead of the app's shared account. The secret is stored encrypted and never sent back.
 */
@Entity('image_accounts')
export class ImageAccount {
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  /** login: connected with "Log in with Cloudflare". token: account ID and API token pasted in. */
  @Column({ type: 'varchar', length: 10 })
  method: ImageAccountMethod;

  @Column({ name: 'account_id', length: 32 })
  accountId: string;

  @Column({ name: 'account_name', length: 120 })
  accountName: string;

  /** AES-256-GCM. The refresh token (login) or the API token (token). */
  @Column({ name: 'encrypted_secret', type: 'text', select: false })
  encryptedSecret: string;

  /** Cloudflare refused to renew the login, so the user must log in again. */
  @Column({ name: 'needs_reconnect', default: false })
  needsReconnect: boolean;

  @CreateDateColumn({ name: 'connected_at', type: 'timestamptz' })
  connectedAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
