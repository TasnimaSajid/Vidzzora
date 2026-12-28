import { Check, Column, CreateDateColumn, Entity, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { User } from '../users/user.entity';

export type PlanInterval = 'month' | 'year';

/**
 * A subscription plan. The limits are written down here but not enforced yet, and no money is taken:
 * both come with payments. Everyone who signs up starts on the default plan (Free).
 */
@Entity('plans')
@Check(`"price_cents" >= 0`)
export class Plan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 60, unique: true })
  name: string;

  @Column({ length: 300, default: '' })
  description: string;

  @Column({ name: 'price_cents', type: 'int', default: 0 })
  priceCents: number;

  /** ISO 4217, for example USD. */
  @Column({ length: 3, default: 'USD' })
  currency: string;

  @Column({ type: 'varchar', length: 5, default: 'month' })
  interval: PlanInterval;

  /** Null means no limit. */
  @Column({ name: 'videos_per_month', type: 'int', nullable: true })
  videosPerMonth: number | null;

  @Column({ name: 'images_per_day', type: 'int', nullable: true })
  imagesPerDay: number | null;

  /** The styles in this plan. Null means every style, including ones added later. */
  @Column({ name: 'preset_ids', type: 'uuid', array: true, nullable: true })
  presetIds: string[] | null;

  /** Off: nobody new can be put on it. People already on it stay. */
  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ name: 'is_default', default: false })
  isDefault: boolean;

  @OneToMany(() => User, (u) => u.plan)
  users: User[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
