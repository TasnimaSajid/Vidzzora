import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VideoProject } from '../projects/video-project.entity';
import { ENGINE_CLIENT, EngineClient } from './engine/engine-client';
import { cleanupVoiceId, EngineCleanup } from './engine-cleanup.entity';

/** Deletes the pictures, voices and videos of deleted projects, and the recordings of deleted voices, from the disk. */
@Injectable()
export class EngineCleanupService {
  private readonly logger = new Logger(EngineCleanupService.name);
  private running = false;

  constructor(
    @InjectRepository(EngineCleanup) private readonly repo: Repository<EngineCleanup>,
    @InjectRepository(VideoProject) private readonly projects: Repository<VideoProject>,
    @Inject(ENGINE_CLIENT) private readonly engine: EngineClient,
  ) {}

  /** One that fails (the engine is off, or a file is still open) stays on the list for the next minute. */
  @Cron(CronExpression.EVERY_MINUTE)
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const { engineProjectId } of await this.repo.find({ order: { createdAt: 'ASC' } })) {
        try {
          const voiceId = cleanupVoiceId(engineProjectId);
          if (voiceId) await this.engine.deleteClone(voiceId);
          // The engine names a project after its day and topic, so a new video could have got a deleted one's name.
          else if (!(await this.projects.exist({ where: { engineProjectId } }))) await this.engine.deleteProject(engineProjectId);
          await this.repo.delete({ engineProjectId });
        } catch (e) {
          this.logger.debug(`files of ${engineProjectId} are not deleted yet: ${(e as Error).message}`);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
