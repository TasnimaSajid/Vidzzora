import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { AspectRatio, ProjectStatus } from '../common/enums';
import { User } from '../users/user.entity';
import { StylePreset } from '../presets/style-preset.entity';
import { Scene } from './scene.entity';
import { RenderJob } from '../render/render-job.entity';
import { Publication } from '../publishing/publication.entity';
import { Schedule } from '../schedules/schedule.entity';

/**
 * Whether Vidzzora makes this video by itself. stopped: it gave up, and autoNote says why.
 * review: a schedule's video is made and posts once its owner approves it.
 */
export type AutoState = '' | 'running' | 'stopped' | 'review' | 'done';

export type VoiceMode = 'COMPUTER' | 'CLONE' | 'RECORDING';
/** '' not written yet, writing, auto (the writer), basic (made without the writer, which was busy) or edited (by the owner). */
export type DetailsState = '' | 'writing' | 'auto' | 'basic' | 'edited';
export const VOICE_MODES: VoiceMode[] = ['COMPUTER', 'CLONE', 'RECORDING'];

@Entity('video_projects')
@Check(`"target_minutes" > 0 AND "target_minutes" <= 30`)
export class VideoProject {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 120 })
  title: string;

  @Column({ length: 300 })
  topic: string;

  @Column({ type: 'enum', enum: AspectRatio, default: AspectRatio.LANDSCAPE })
  aspect: AspectRatio;

  @Index()
  @Column({ type: 'enum', enum: ProjectStatus, default: ProjectStatus.DRAFT })
  status: ProjectStatus;

  @Column({ name: 'target_minutes', type: 'real', default: 1 })
  targetMinutes: number;

  /** Script structure, for example "mystery-then-explanation". */
  @Column({ length: 60, default: '' })
  structure: string;

  @Column({ name: 'central_question', type: 'text', default: '' })
  centralQuestion: string;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ type: 'text', array: true, default: '{}' })
  tags: string[];

  /** The title on YouTube. Empty: the project's own title. */
  @Column({ name: 'youtube_title', type: 'varchar', length: 100, default: '' })
  youtubeTitle: string;

  /** The few words drawn on the thumbnail. Empty: the title. */
  @Column({ name: 'thumbnail_text', type: 'varchar', length: 40, default: '' })
  thumbnailText: string;

  @Column({ name: 'details_state', type: 'varchar', length: 10, default: '' })
  detailsState: DetailsState;

  /**
   * Who reads the narration: COMPUTER (the engine's built-in voice), CLONE (a copy of the
   * user's own voice, which the engine makes) or RECORDING (the user's own recordings).
   */
  @Column({ name: 'voice_mode', type: 'varchar', length: 16, default: 'COMPUTER' })
  voiceMode: VoiceMode;

  /** A built-in narrator picked for this video, in place of the style's own voice. Null: the style's voice. */
  @Column({ name: 'narrator_voice', type: 'varchar', length: 40, nullable: true })
  narratorVoice: string | null;

  /** The vidforge project id once the engine knows about it. */
  @Column({ name: 'engine_project_id', type: 'varchar', length: 80, nullable: true })
  engineProjectId: string | null;

  @Column({ name: 'video_path', type: 'varchar', length: 300, nullable: true })
  videoPath: string | null;

  @Column({ name: 'thumbnail_path', type: 'varchar', length: 300, nullable: true })
  thumbnailPath: string | null;

  @Column({ name: 'duration_seconds', type: 'real', nullable: true })
  durationSeconds: number | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Index()
  @ManyToOne(() => User, (u) => u.projects, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id' })
  owner: User;

  @Column({ name: 'owner_id' })
  ownerId: string;

  @ManyToOne(() => StylePreset, (p) => p.projects, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'preset_id' })
  preset: StylePreset;

  @Column({ name: 'preset_id' })
  presetId: string;

  /** Set when the daily scheduler created this project. */
  @ManyToOne(() => Schedule, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'schedule_id' })
  schedule: Schedule | null;

  @Column({ name: 'schedule_id', type: 'uuid', nullable: true })
  scheduleId: string | null;

  /** A short video an admin made to try a style. It is left out of every count and list. */
  @Column({ name: 'is_test', default: false })
  isTest: boolean;

  /** When a schedule's video is meant to post. */
  @Column({ name: 'post_at', type: 'timestamptz', nullable: true })
  postAt: Date | null;

  /** Set for videos from a daily schedule: AutopilotService takes them from topic to finished video. */
  @Column({ name: 'auto_state', type: 'varchar', length: 10, default: '' })
  autoState: AutoState;

  /** Failed tries in a row, and when the next one is due. */
  @Column({ name: 'auto_tries', type: 'int', default: 0 })
  autoTries: number;

  @Column({ name: 'auto_next_at', type: 'timestamptz', nullable: true })
  autoNextAt: Date | null;

  /** Why the last try failed. */
  @Column({ name: 'auto_note', type: 'text', nullable: true })
  autoNote: string | null;

  @OneToMany(() => Scene, (s) => s.project)
  scenes: Scene[];

  @OneToMany(() => RenderJob, (j) => j.project)
  renderJobs: RenderJob[];

  @OneToMany(() => Publication, (p) => p.project)
  publications: Publication[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
