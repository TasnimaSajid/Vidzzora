import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Visibility } from '../common/enums';
import { User } from '../users/user.entity';
import { Channel } from '../channels/channel.entity';
import { StylePreset } from '../presets/style-preset.entity';

/**
 * A daily series that posts at timeOfDay. The day before, the scheduler takes the next topic
 * and creates a project, and AutopilotService makes the whole video. It posts by itself, or once its owner approves it.
 */
@Entity('schedules')
export class Schedule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 80 })
  name: string;

  /** "HH:mm", 24-hour, in the schedule's time zone. */
  @Column({ name: 'time_of_day', length: 5 })
  timeOfDay: string;

  @Column({ length: 60, default: 'UTC' })
  timezone: string;

  @Column({ type: 'text', array: true, default: '{}' })
  topics: string[];

  /** Index of the next topic to use. */
  @Column({ name: 'next_topic', type: 'int', default: 0 })
  nextTopic: number;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ name: 'last_run_at', type: 'timestamptz', nullable: true })
  lastRunAt: Date | null;

  /** Length of every video in minutes. Null: the style's usual length. */
  @Column({ name: 'target_minutes', type: 'real', nullable: true })
  targetMinutes: number | null;

  /** Who can watch the videos on YouTube. */
  @Column({ type: 'varchar', length: 10, default: Visibility.PRIVATE })
  visibility: Visibility;

  /** true: videos post without a review. */
  @Column({ name: 'auto_post', default: false })
  autoPost: boolean;

  /** The latest posting time given to a video. Each day of the series gets one video. */
  @Column({ name: 'last_slot_at', type: 'timestamptz', nullable: true })
  lastSlotAt: Date | null;

  @ManyToOne(() => User, (u) => u.schedules, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id' })
  owner: User;

  @Column({ name: 'owner_id' })
  ownerId: string;

  @ManyToOne(() => Channel, (c) => c.schedules, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'channel_id' })
  channel: Channel;

  @Column({ name: 'channel_id' })
  channelId: string;

  @ManyToOne(() => StylePreset, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'preset_id' })
  preset: StylePreset;

  @Column({ name: 'preset_id' })
  presetId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
