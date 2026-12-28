import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { RenderJobState } from '../common/enums';
import { VideoProject } from '../projects/video-project.entity';

@Entity('render_jobs')
@Check(`"progress" >= 0 AND "progress" <= 100`)
export class RenderJob {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'enum', enum: RenderJobState, default: RenderJobState.QUEUED })
  state: RenderJobState;

  /** Current vidforge stage: voice, images, review, captions, clips, assemble, package, qa. */
  @Column({ length: 30, default: 'queued' })
  stage: string;

  @Column({ type: 'int', default: 0 })
  progress: number;

  @Column({ type: 'text', nullable: true })
  error: string | null;

  /** The engine's own job id. */
  @Column({ name: 'engine_job_id', type: 'varchar', length: 80, nullable: true })
  engineJobId: string | null;

  @ManyToOne(() => VideoProject, (p) => p.renderJobs, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'project_id' })
  project: VideoProject;

  @Column({ name: 'project_id' })
  projectId: string;

  @Column({ name: 'started_by_id', type: 'uuid', nullable: true })
  startedById: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
