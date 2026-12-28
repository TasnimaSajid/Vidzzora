import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { Motion, SceneVisual } from '../common/enums';
import { VideoProject } from './video-project.entity';

/** One narrated still. Matches a scene in vidforge's script.json. */
@Entity('scenes')
@Unique('uq_scene_project_index', ['projectId', 'index'])
@Check(`"index" >= 1`)
export class Scene {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'int' })
  index: number;

  /** hook, setup, turn, payoff ... */
  @Column({ length: 40, default: 'body' })
  section: string;

  @Column({ type: 'text' })
  narration: string;

  @Column({ name: 'image_prompt', type: 'text' })
  imagePrompt: string;

  @Column({ type: 'enum', enum: Motion, default: Motion.ZOOM_IN })
  motion: Motion;

  @Column({ type: 'enum', enum: SceneVisual, default: SceneVisual.AI_IMAGE })
  visual: SceneVisual;

  /** Code for CODE scenes, Mermaid-like text for DIAGRAM, ISBN for COVER. */
  @Column({ name: 'visual_source', type: 'text', nullable: true })
  visualSource: string | null;

  /** Timeline formats: the date shown on the overlay, for example "1492". */
  @Column({ name: 'timeline_date', type: 'varchar', length: 40, nullable: true })
  timelineDate: string | null;

  @Column({ name: 'timeline_label', type: 'varchar', length: 80, nullable: true })
  timelineLabel: string | null;

  /** Big on-screen words for a key moment (a name, a place, a year), shown as the scene opens. */
  @Column({ type: 'varchar', length: 60, nullable: true })
  title: string | null;

  @Column({ name: 'image_path', type: 'varchar', length: 300, nullable: true })
  imagePath: string | null;

  @ManyToOne(() => VideoProject, (p) => p.scenes, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'project_id' })
  project: VideoProject;

  @Column({ name: 'project_id' })
  projectId: string;
}
