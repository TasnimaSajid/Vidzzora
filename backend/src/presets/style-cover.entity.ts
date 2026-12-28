import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { StylePreset } from './style-preset.entity';

/** The picture an admin uploaded for a style. Kept out of style_presets so listing styles never loads it. */
@Entity('style_covers')
export class StyleCover {
  @PrimaryColumn({ name: 'preset_id', type: 'uuid' })
  presetId: string;

  @OneToOne(() => StylePreset, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'preset_id' })
  preset: StylePreset;

  @Column({ length: 20 })
  mime: string;

  @Column({ type: 'bytea' })
  data: Buffer;
}
