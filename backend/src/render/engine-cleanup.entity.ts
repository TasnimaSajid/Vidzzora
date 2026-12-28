import { CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/** The files of a deleted video or cloned voice, until the engine has removed them. Kept as a list so nothing is missed while the engine is off. */
const VOICE = 'voice:';
/** How a cloned voice stands in this list, between the videos. */
export const voiceCleanup = (voiceId: string) => ({ engineProjectId: VOICE + voiceId });
export const cleanupVoiceId = (id: string) => (id.startsWith(VOICE) ? id.slice(VOICE.length) : null);

@Entity('engine_cleanups')
export class EngineCleanup {
  @PrimaryColumn({ name: 'engine_project_id', type: 'varchar', length: 100 })
  engineProjectId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
