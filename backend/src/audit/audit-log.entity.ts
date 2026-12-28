import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { User } from '../users/user.entity';

/**
 * Who did what to which record, and when. Written only after a change
 * succeeds. Never holds passwords, tokens or other secrets.
 */
@Entity('audit_logs')
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'actor_id' })
  actor: User | null;

  @Index()
  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId: string | null;

  /** Kept so the entry still reads after the user is deleted. */
  @Column({ name: 'actor_email', length: 160 })
  actorEmail: string;

  /** For example PROJECT_CREATED, SCRIPT_APPROVED, PUBLICATION_SCHEDULED. */
  @Index()
  @Column({ length: 60 })
  action: string;

  @Index()
  @Column({ name: 'entity_type', length: 40 })
  entityType: string;

  @Column({ name: 'entity_id', type: 'varchar', length: 64 })
  entityId: string;

  @Column({ type: 'jsonb', default: {} })
  details: Record<string, unknown>;

  @Index()
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
