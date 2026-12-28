import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** The product's settings, changed on the admin's Settings page. One row, always id 1. */
@Entity('app_settings')
export class AppSettings {
  @PrimaryColumn({ type: 'int' })
  id: number;

  /** Pictures each creator may make a day on the shared account. 0: no limit. Null: DAILY_IMAGES_PER_USER from backend/.env. */
  @Column({ name: 'daily_images_per_user', type: 'int', nullable: true })
  dailyImagesPerUser: number | null;

  @Column({ name: 'signups_open', default: true })
  signupsOpen: boolean;

  /** Shown to every creator at the top of the app. Empty: nothing is shown. */
  @Column({ type: 'varchar', length: 300, default: '' })
  announcement: string;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
