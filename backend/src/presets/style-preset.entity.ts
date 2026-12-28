import { Check, Column, CreateDateColumn, Entity, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { AspectRatio, VideoFormat } from '../common/enums';
import { VideoProject } from '../projects/video-project.entity';

/**
 * A look and voice for a kind of video. Maps to a vidforge brand profile
 * (engine/brands/<brandId>.yaml). Managed by admins.
 */
@Entity('style_presets')
@Check(`"default_minutes" > 0 AND "default_minutes" <= 30`)
export class StylePreset {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 80, unique: true })
  name: string;

  @Column({ type: 'enum', enum: VideoFormat })
  format: VideoFormat;

  @Column({ type: 'enum', enum: AspectRatio, default: AspectRatio.LANDSCAPE })
  aspect: AspectRatio;

  /** vidforge brand id, for example "ancient-history". */
  @Column({ name: 'brand_id', length: 60 })
  brandId: string;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ name: 'voice_id', length: 40, default: 'am_michael' })
  voiceId: string;

  @Column({ name: 'image_style', type: 'text', default: '' })
  imageStyle: string;

  @Column({ name: 'default_minutes', type: 'real', default: 1 })
  defaultMinutes: number;

  /** Goes up with every uploaded cover picture, so browsers fetch the new one. 0: no uploaded cover. */
  @Column({ name: 'cover_version', type: 'int', default: 0 })
  coverVersion: number;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @OneToMany(() => VideoProject, (p) => p.preset)
  projects: VideoProject[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
