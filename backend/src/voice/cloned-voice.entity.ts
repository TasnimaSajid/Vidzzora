import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { User } from '../users/user.entity';

/**
 * A user's own voice, which Vidzzora's engine copies from one short recording. The recording is
 * a file in the engine, named after voiceId; it is deleted there when the user removes the voice.
 */
@Entity('cloned_voices')
export class ClonedVoice {
  /** One voice per user: their own. */
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  /** New for every recording, so narration made with an older one is known to be out of date. */
  @Column({ name: 'voice_id', type: 'uuid' })
  voiceId: string;

  @Column({ length: 60 })
  name: string;

  /** How much speech the voice is copied from. */
  @Column({ type: 'real' })
  seconds: number;

  /** When the user confirmed that this is their own voice. Without that, no voice is made. */
  @Column({ name: 'consented_at', type: 'timestamptz' })
  consentedAt: Date;
}
