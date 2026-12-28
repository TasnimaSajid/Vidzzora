import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Role } from '../common/enums';
import { VideoProject } from '../projects/video-project.entity';
import { Channel } from '../channels/channel.entity';
import { Plan } from '../plans/plan.entity';
import { Schedule } from '../schedules/schedule.entity';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 80 })
  name: string;

  @Column({ length: 160, unique: true })
  email: string;

  /** bcrypt hash. Never selected unless asked for explicitly. */
  @Column({ name: 'password_hash', select: false })
  passwordHash: string;

  @Column({ type: 'enum', enum: Role, default: Role.CREATOR })
  role: Role;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  /** Bumped on logout so tokens issued before it stop working. */
  @Column({ name: 'token_version', type: 'int', default: 0, select: false })
  tokenVersion: number;

  /** When the person showed that the address is theirs. Null: not yet. */
  @Column({ name: 'email_confirmed_at', type: 'timestamptz', nullable: true })
  emailConfirmedAt: Date | null;

  /** The subscription plan. New accounts start on the default one. */
  @ManyToOne(() => Plan, (p) => p.users, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'plan_id' })
  plan: Plan | null;

  @Column({ name: 'plan_id', type: 'uuid', nullable: true })
  planId: string | null;

  @OneToMany(() => VideoProject, (p) => p.owner)
  projects: VideoProject[];

  @OneToMany(() => Channel, (c) => c.owner)
  channels: Channel[];

  @OneToMany(() => Schedule, (s) => s.owner)
  schedules: Schedule[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
