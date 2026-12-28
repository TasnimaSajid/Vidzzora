import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Platform } from '../common/enums';
import { User } from '../users/user.entity';
import { Publication } from '../publishing/publication.entity';
import { Schedule } from '../schedules/schedule.entity';

/** A YouTube channel the owner connected with Google sign-in (OAuth). */
@Entity('channels')
@Unique('uq_channel_owner_external', ['ownerId', 'platform', 'externalId'])
export class Channel {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'enum', enum: Platform, default: Platform.YOUTUBE })
  platform: Platform;

  /** YouTube channel id (UC...). */
  @Column({ name: 'external_id', length: 64 })
  externalId: string;

  @Column({ length: 120 })
  title: string;

  /** AES-256-GCM encrypted OAuth refresh token. Never selected by default, never logged. */
  @Column({ name: 'encrypted_refresh_token', type: 'text', nullable: true, select: false })
  encryptedRefreshToken: string | null;

  /** Google stopped accepting the saved sign-in (expired or removed), so the owner must sign in again. */
  @Column({ name: 'needs_reconnect', type: 'boolean', default: false })
  needsReconnect: boolean;

  /** Most uploads a day the scheduler may make to this channel. */
  @Column({ name: 'daily_upload_limit', type: 'int', default: 1 })
  dailyUploadLimit: number;

  @ManyToOne(() => User, (u) => u.channels, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id' })
  owner: User;

  @Column({ name: 'owner_id' })
  ownerId: string;

  @OneToMany(() => Publication, (p) => p.channel)
  publications: Publication[];

  @OneToMany(() => Schedule, (s) => s.channel)
  schedules: Schedule[];

  @CreateDateColumn({ name: 'connected_at', type: 'timestamptz' })
  connectedAt: Date;
}
