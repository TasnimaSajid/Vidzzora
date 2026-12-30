import { ConflictException, Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { AspectRatio, ProjectStatus } from '../common/enums';
import { ProjectsService } from '../projects/projects.service';
import { DetailsState, VideoProject } from '../projects/video-project.entity';
import { SCRIPT_PROVIDER, ScriptProvider } from '../scripts/script-provider';
import { basicDetails, chapterLines, composeDescription, DetailsRequest } from '../scripts/video-details';
import type { UpdateDetailsDto } from './details.controller';
import { ENGINE_CLIENT, EngineClient } from './engine/engine-client';

const FINISHED = [ProjectStatus.READY, ProjectStatus.PUBLISHED];

/**
 * Writes what a finished video goes to YouTube with: title, description with a timeline,
 * tags and the words on the thumbnail. Done after the render, because only then is the real
 * start of every scene known. The owner can change all of it.
 */
@Injectable()
export class DetailsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DetailsService.name);

  constructor(
    @InjectRepository(VideoProject) private readonly repo: Repository<VideoProject>,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    @Inject(SCRIPT_PROVIDER) private readonly writer: ScriptProvider,
    @Inject(ENGINE_CLIENT) private readonly engine: EngineClient,
  ) {}

  /** Writing that a restart cut off starts over the next time the video is opened. */
  async onApplicationBootstrap(): Promise<void> {
    await this.repo.update({ detailsState: 'writing' }, { detailsState: '' });
  }

  async request(id: string, user: AuthUser): Promise<{ detailsState: string }> {
    this.assertFinished(await this.projects.get(id, user));
    const before = await this.claim(id);
    if (before !== null) void this.write(id, before);
    return { detailsState: 'writing' };
  }

  /** After a render. What the owner wrote is never replaced. */
  writeInBackground(id: string): void {
    void this.claim(id, true)
      .then((before) => (before === null ? undefined : this.write(id, before)))
      .catch((e: Error) => this.logger.warn(`details for ${id}: ${e.message}`));
  }

  async update(id: string, dto: UpdateDetailsDto, user: AuthUser): Promise<VideoProject> {
    const p = await this.projects.get(id, user);
    this.assertFinished(p);
    if (p.detailsState === 'writing') throw new ConflictException('The details are still being written. Try again in a minute.');
    const words = dto.thumbnailText?.trim();
    if (words !== undefined && words !== p.thumbnailText && p.engineProjectId) {
      await this.engine.setThumbnailText(p.engineProjectId, words || dto.youtubeTitle?.trim() || p.youtubeTitle || p.title);
    }
    await this.repo.update(id, {
      ...(dto.youtubeTitle !== undefined ? { youtubeTitle: dto.youtubeTitle.trim() } : {}),
      ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
      ...(dto.tags !== undefined ? { tags: dto.tags.map((t) => t.trim()).filter(Boolean) } : {}),
      ...(words !== undefined ? { thumbnailText: words } : {}),
      ...(dto.thumbnail && p.thumbnailPath ? { thumbnailPath: p.thumbnailPath.replace(/thumbnail_\d\.png$/, `thumbnail_${dto.thumbnail}.png`) } : {}),
      detailsState: 'edited',
    });
    await this.audit.record(user, 'YOUTUBE_DETAILS_UPDATED', 'VideoProject', id, { fields: Object.keys(dto) });
    return this.projects.get(id, user);
  }

  /**
   * The user's own picture becomes thumbnail n, and that thumbnail becomes the chosen one. Works the
   * same for every format, drawn or painted, and uses up none of the user's pictures.
   */
  async setThumbnailPicture(id: string, n: number, picture: { data: Buffer; contentType: string }, user: AuthUser): Promise<VideoProject> {
    const p = await this.thumbnailProject(id, user);
    await this.engine.setThumbnailPicture(p.engineProjectId!, n, picture, this.thumbnailWords(p));
    await this.repo.update(id, { thumbnailPath: p.thumbnailPath!.replace(/thumbnail_\d\.png$/, `thumbnail_${n}.png`) });
    await this.audit.record(user, 'THUMBNAIL_PICTURE_SET', 'VideoProject', id, { thumbnail: n, bytes: picture.data.length });
    return this.projects.get(id, user);
  }

  /** Back to the picture Vidzzora made for thumbnail n. */
  async removeThumbnailPicture(id: string, n: number, user: AuthUser): Promise<VideoProject> {
    const p = await this.thumbnailProject(id, user);
    await this.engine.removeThumbnailPicture(p.engineProjectId!, n, this.thumbnailWords(p));
    // Saved again so the page's picture links change and the browser asks for the new picture.
    await this.repo.update(id, { thumbnailPath: p.thumbnailPath! });
    await this.audit.record(user, 'THUMBNAIL_PICTURE_REMOVED', 'VideoProject', id, { thumbnail: n });
    return this.projects.get(id, user);
  }

  private async thumbnailProject(id: string, user: AuthUser): Promise<VideoProject> {
    const p = await this.projects.get(id, user);
    this.assertFinished(p);
    if (!p.engineProjectId || !p.thumbnailPath) throw new ConflictException('This video has no thumbnails yet. Make the video first.');
    if (p.detailsState === 'writing') throw new ConflictException('The details are still being written. Try again in a minute.');
    return p;
  }

  private thumbnailWords(p: VideoProject): string {
    return p.thumbnailText.trim() || p.youtubeTitle.trim() || p.title;
  }

  private assertFinished(p: VideoProject) {
    if (!FINISHED.includes(p.status)) throw new ConflictException('YouTube details are written once the video is made.');
  }

  /** Only one writer at a time per video. Returns the state before, or null when it is not ours to write. */
  private async claim(id: string, keepEdited = false): Promise<DetailsState | null> {
    const p = await this.repo.findOne({ where: { id }, select: { id: true, detailsState: true } });
    if (!p || p.detailsState === 'writing' || (keepEdited && p.detailsState === 'edited')) return null;
    const res = await this.repo.update({ id, detailsState: p.detailsState }, { detailsState: 'writing' });
    return res.affected ? p.detailsState : null;
  }

  private async write(id: string, before: DetailsState): Promise<void> {
    try {
      const p = await this.repo.findOneOrFail({ where: { id }, relations: { preset: true, scenes: true } });
      const info = p.engineProjectId
        ? await this.engine.publishInfo(p.engineProjectId).catch((e: Error) => {
            this.logger.warn(`timeline for ${id}: ${e.message}`);
            return null;
          })
        : null;
      const starts = new Map((info?.scenes ?? []).map((s) => [s.index, s.startSeconds]));
      const req: DetailsRequest = {
        title: p.title,
        topic: p.topic,
        format: p.preset.format,
        isShort: p.aspect === AspectRatio.PORTRAIT,
        description: p.description,
        tags: p.tags,
        scenes: [...p.scenes]
          .sort((a, b) => a.index - b.index)
          .map((s) => ({ index: s.index, startSeconds: starts.get(s.index) ?? 0, narration: s.narration, label: s.title || s.timelineLabel || null })),
      };
      let state: 'auto' | 'basic' = 'auto';
      const d = await this.writer.writeDetails(req).catch((e: Error) => {
        // Good details from an earlier try are worth more than plain ones made without a writer.
        if (before) throw e;
        this.logger.warn(`details for ${id} made without the writer: ${e.message}`);
        state = 'basic';
        return basicDetails(req);
      });
      let thumbnailText = p.thumbnailText;
      if (d.thumbnailText && p.engineProjectId) {
        await this.engine
          .setThumbnailText(p.engineProjectId, d.thumbnailText)
          .then(() => (thumbnailText = d.thumbnailText))
          .catch((e: Error) => this.logger.warn(`thumbnail words for ${id}: ${e.message}`));
      }
      await this.repo.update(
        { id, detailsState: 'writing' },
        {
          youtubeTitle: d.title,
          description: composeDescription(d, chapterLines(d.chapters, starts, info?.durationSeconds ?? 0), info?.musicCredit ?? null),
          tags: d.tags.length ? d.tags : p.tags,
          thumbnailText,
          detailsState: state,
        },
      );
    } catch (e) {
      this.logger.warn(`details for ${id} failed: ${(e as Error).message}`);
      await this.repo.update({ id, detailsState: 'writing' }, { detailsState: before }).catch(() => undefined);
    }
  }
}
