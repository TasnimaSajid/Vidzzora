import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { PublicationStatus, Visibility } from '../common/enums';
import { VideoProject } from '../projects/video-project.entity';
import { Channel } from '../channels/channel.entity';

/** A finished video booked for upload to a channel at a given time. */
@Entity('publications')
export class Publication {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'enum', enum: PublicationStatus, default: PublicationStatus.SCHEDULED })
  status: PublicationStatus;

  @Index()
  @Column({ name: 'scheduled_for', type: 'timestamptz' })
  scheduledFor: Date;

  @Column({ type: 'enum', enum: Visibility, default: Visibility.PRIVATE })
  visibility: Visibility;

  @Column({ name: 'external_video_id', type: 'varchar', length: 64, nullable: true })
  externalVideoId: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  url: string | null;

  @Column({ type: 'text', nullable: true })
  error: string | null;

  /** Why YouTube did not take the thumbnail: 'verify' or a sentence. Null when it did. */
  @Column({ name: 'thumbnail_error', type: 'text', nullable: true })
  thumbnailError: string | null;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  @ManyToOne(() => VideoProject, (p) => p.publications, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'project_id' })
  project: VideoProject;

  @Column({ name: 'project_id' })
  projectId: string;

  @ManyToOne(() => Channel, (c) => c.publications, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'channel_id' })
  channel: Channel;

  @Column({ name: 'channel_id' })
  channelId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
