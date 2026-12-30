import { ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Interval } from '@nestjs/schedule';
import { RenderJob } from './render-job.entity';
import { VideoProject } from '../projects/video-project.entity';
import { ProjectsService } from '../projects/projects.service';
import { AuditService, SYSTEM_ACTOR } from '../audit/audit.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { ProjectStatus, RenderJobState, Role } from '../common/enums';
import { assertOwner } from '../common/utils/ownership';
import { ENGINE_CLIENT, EngineClient, EngineFileKind, EngineSceneImage, toEngineScript, toEngineStyle } from './engine/engine-client';
import { JwtService } from '@nestjs/jwt';
import { Scene } from '../projects/scene.entity';
import { PublishingService } from '../publishing/publishing.service';
import { SettingsService } from '../settings/settings.service';
import { ImageAccountService } from '../images/image-account.service';
import { VoiceService } from '../voice/voice.service';
import { DetailsService } from './details.service';
import { UsersService } from '../users/users.service';

const ACTIVE = [RenderJobState.QUEUED, RenderJobState.RUNNING];

@Injectable()
export class RenderService {
  private readonly logger = new Logger(RenderService.name);
  private polling = false;

  constructor(
    @InjectRepository(RenderJob) private readonly jobs: Repository<RenderJob>,
    @InjectRepository(VideoProject) private readonly projectsRepo: Repository<VideoProject>,
    @InjectRepository(Scene) private readonly scenesRepo: Repository<Scene>,
    private readonly jwt: JwtService,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    private readonly publishing: PublishingService,
    @Inject(ENGINE_CLIENT) private readonly engine: EngineClient,
    private readonly voice: VoiceService,
    private readonly imageAccounts: ImageAccountService,
    private readonly settings: SettingsService,
    private readonly details: DetailsService,
    private readonly users: UsersService,
  ) {}

  /**
   * Starts a render of an approved script. Returns at once; the job runs in the engine.
   * A failed or finished render can be started again as it is: the engine keeps every
   * finished picture and voice clip, so only the missing parts are made, and a finished
   * video is made again with the engine's current look without downloading its pictures again.
   */
  async start(projectId: string, user: AuthUser, actor: AuthUser | typeof SYSTEM_ACTOR = user): Promise<RenderJob> {
    const p = await this.projects.get(projectId, user);
    const startable = [ProjectStatus.APPROVED, ProjectStatus.FAILED, ProjectStatus.READY];
    if (!startable.includes(p.status)) {
      throw new ConflictException(`Approve the script first. This project is ${p.status}.`);
    }
    await this.voice.assertReady(p);
    const ownAccount = await this.imageAccounts.prepare(p.ownerId, p.preset.brandId, user);
    const { engineProjectId, engineJobId } = await this.engine.submit(
      toEngineScript(p),
      p.engineProjectId,
      toEngineStyle(p),
      // Counted for the video's owner, unless they use their own Cloudflare account. Admins run the
      // shared account, so they have no limit.
      { id: p.ownerId, daily_images: ownAccount || user.role === Role.ADMIN ? null : await this.settings.dailyImagesPerUser(), own_account: ownAccount },
    );
    const job = await this.jobs.save(
      this.jobs.create({ projectId, engineJobId, startedById: user.id, state: RenderJobState.QUEUED }),
    );
    await this.projectsRepo.update(projectId, { status: ProjectStatus.RENDERING, engineProjectId });
    await this.audit.record(actor, 'RENDER_STARTED', 'RenderJob', job.id, { projectId, engine: this.engine.name });
    return job;
  }

  /** Gate 2: owner accepts the scene images. */
  async acceptImages(projectId: string, user: AuthUser, actor: AuthUser | typeof SYSTEM_ACTOR = user): Promise<RenderJob> {
    const p = await this.projects.get(projectId, user);
    if (p.ownerId !== user.id) throw new ForbiddenException('Only the project owner can accept its images.');
    if (p.status !== ProjectStatus.IMAGES_REVIEW) {
      throw new ConflictException(`There are no images waiting for review. This project is ${p.status}.`);
    }
    const job = await this.jobs.findOne({
      where: { projectId, state: RenderJobState.WAITING_FOR_REVIEW },
      order: { createdAt: 'DESC' },
    });
    if (!job || !job.engineJobId || !p.engineProjectId) throw new NotFoundException('No render is waiting for review.');
    await this.imageAccounts.prepare(p.ownerId, p.preset.brandId, user); // the thumbnails are made after this step
    await this.engine.acceptImages(p.engineProjectId, job.engineJobId);
    job.state = RenderJobState.RUNNING;
    await this.jobs.save(job);
    await this.projectsRepo.update(projectId, { status: ProjectStatus.RENDERING });
    await this.audit.record(actor, 'IMAGES_ACCEPTED', 'RenderJob', job.id, { projectId });
    return job;
  }

  /**
   * What the review and video screens need: the state of every scene picture, whether the
   * video exists, and a short-lived token the browser puts on picture and video links
   * (an <img> or <video> tag cannot send the login header).
   */
  async media(projectId: string, user: AuthUser) {
    const p = await this.projects.get(projectId, user);
    let scenes: EngineSceneImage[] = [];
    if (p.engineProjectId && this.engine.name !== 'fake') {
      // A project made early for narration recordings has no script in the engine yet, so no pictures.
      scenes = await this.engine.sceneImages(p.engineProjectId).catch((e) => {
        if (e instanceof ConflictException) return [];
        throw e;
      });
    }
    return {
      engine: this.engine.name,
      // Tied to this login: logging out, or being blocked, ends the links too.
      token: this.jwt.sign({ purpose: 'media', pid: p.id, uid: user.id, tv: (await this.users.tokenVersion(user.id))?.version }, { expiresIn: '2h' }),
      scenes,
      hasVideo: Boolean(p.videoPath) && this.engine.name !== 'fake',
      hasThumbnail: Boolean(p.thumbnailPath) && this.engine.name !== 'fake',
      // Which thumbnails are the user's own picture. Never worth failing the screen for.
      ownThumbnails: p.thumbnailPath && p.engineProjectId ? await this.engine.ownThumbnails(p.engineProjectId).catch(() => [] as number[]) : [],
    };
  }

  /** Gate 2: make one scene's picture again, optionally with new words for the image model. */
  async regenImage(projectId: string, index: number, prompt: string | undefined, user: AuthUser) {
    const p = await this.projects.get(projectId, user);
    if (p.ownerId !== user.id) throw new ForbiddenException('Only the project owner can change its images.');
    if (p.status !== ProjectStatus.IMAGES_REVIEW) {
      throw new ConflictException(`Images can be changed while they wait for your review. This project is ${p.status}.`);
    }
    const scene = p.scenes.find((s) => s.index === index);
    if (!scene || !p.engineProjectId) throw new NotFoundException(`There is no scene ${index}.`);
    await this.imageAccounts.prepare(p.ownerId, p.preset.brandId, user);
    await this.engine.regenImage(p.engineProjectId, index, prompt);
    if (prompt) await this.scenesRepo.update(scene.id, { imagePrompt: prompt });
    await this.audit.record(user, 'IMAGE_REGENERATED', 'Scene', scene.id, { projectId, index, newPrompt: Boolean(prompt) });
    return { index, regenerating: true };
  }

  /** Streams a picture or the video from the engine. The link's token names the project. */
  async file(projectId: string, token: string | undefined, kind: EngineFileKind, n?: number, opts: { width?: number; range?: string } = {}) {
    let claims: { purpose?: string; pid?: string; uid?: string; tv?: number };
    try {
      claims = this.jwt.verify(token ?? '');
    } catch {
      throw new UnauthorizedException('This link has expired. Reload the page.');
    }
    if (claims.purpose !== 'media' || claims.pid !== projectId) throw new UnauthorizedException('This link is not for this project.');
    const login = claims.uid ? await this.users.tokenVersion(claims.uid) : null;
    if (!login?.isActive || login.version !== claims.tv) throw new UnauthorizedException('This link has expired. Reload the page.');
    const p = await this.projectsRepo.findOne({ where: { id: projectId } });
    if (p && p.ownerId !== claims.uid) throw new UnauthorizedException('This link is not for this project.');
    if (!p?.engineProjectId) throw new NotFoundException('This project has no files yet.');
    return this.engine.file(p.engineProjectId, kind, n, opts);
  }

  async getJob(id: string, user: AuthUser): Promise<RenderJob> {
    const job = await this.jobs.findOne({ where: { id }, relations: { project: true } });
    if (!job) throw new NotFoundException('Render job not found.');
    assertOwner(job.project, user, 'Project');
    return job;
  }

  async listForProject(projectId: string, user: AuthUser): Promise<RenderJob[]> {
    await this.projects.get(projectId, user);
    return this.jobs.find({ where: { projectId }, order: { createdAt: 'DESC' } });
  }

  /** Every 3 seconds, ask the engine about running jobs and copy their state here. */
  @Interval(3000)
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const active = await this.jobs.find({ where: { state: In(ACTIVE) } });
      if (active.length) {
        const owners = await this.projectsRepo.find({ where: { id: In(active.map((j) => j.projectId)) }, select: { id: true, ownerId: true } });
        await this.imageAccounts.keepFresh([...new Set(owners.map((p) => p.ownerId))]);
      }
      for (const job of active) await this.refresh(job).catch((e) => this.logger.warn(`job ${job.id}: ${e.message}`));
    } finally {
      this.polling = false;
    }
  }

  async refresh(job: RenderJob): Promise<RenderJob> {
    if (!job.engineJobId) return job;
    const s = await this.engine.status(job.engineJobId);
    job.stage = s.stage;
    job.progress = s.progress;
    if (s.state === job.state && s.state !== RenderJobState.DONE) return this.jobs.save(job);
    job.state = s.state;
    if (s.state === RenderJobState.WAITING_FOR_REVIEW) {
      await this.projectsRepo.update(job.projectId, { status: ProjectStatus.IMAGES_REVIEW });
    } else if (s.state === RenderJobState.DONE) {
      job.finishedAt = new Date();
      await this.projectsRepo.update(job.projectId, {
        status: ProjectStatus.READY,
        videoPath: s.videoPath ?? null,
        thumbnailPath: s.thumbnailPath ?? null,
        durationSeconds: s.durationSeconds ?? null,
      });
      await this.audit.record(SYSTEM_ACTOR, 'RENDER_FINISHED', 'RenderJob', job.id, { projectId: job.projectId });
      // Not waited for: the writer can take a minute, and other renders are polled meanwhile.
      this.details.writeInBackground(job.projectId);
      await this.publishing.askReview(job.projectId);
    } else if (s.state === RenderJobState.FAILED) {
      job.finishedAt = new Date();
      job.error = s.error ?? 'The engine reported a failure.';
      await this.projectsRepo.update(job.projectId, { status: ProjectStatus.FAILED });
      await this.audit.record(SYSTEM_ACTOR, 'RENDER_FAILED', 'RenderJob', job.id, { projectId: job.projectId, error: job.error });
    }
    return this.jobs.save(job);
  }
}
