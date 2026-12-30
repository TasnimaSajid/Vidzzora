import { ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Interval } from '@nestjs/schedule';
import { Not, Repository } from 'typeorm';
import { AuditService, SYSTEM_ACTOR } from '../audit/audit.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { ProjectStatus } from '../common/enums';
import { ImageAccountNeeded } from '../images/image-account.service';
import { ProjectsService } from '../projects/projects.service';
import { needsNewScript } from '../projects/scene-repair';
import { VideoProject } from '../projects/video-project.entity';
import { RenderService } from '../render/render.service';
import { PublishingService } from '../publishing/publishing.service';
import { UsersService } from '../users/users.service';

const MINUTE = 60_000;
/** Waits between tries, about 11 hours in all: free services are often busy for minutes, sometimes for hours. */
const WAITS_MIN = [1, 5, 15, 30, 60, 180, 360];
/** How often to look whether the owner has connected Cloudflare by now. */
const ACCOUNT_WAIT_MIN = 5;
/** Videos worked on at the same time. The engine renders one at a time anyway. */
const AT_ONCE = 2;
const FINISHED = [ProjectStatus.READY, ProjectStatus.PUBLISHED];

/** The engine says "Paused:" when the day's free pictures are used up. They come back at midnight UTC. */
const isPaused = (reason: string) => reason.startsWith('Paused:');

/** When to try again after failure number `tries` (from 1), or null to give up. */
export function retryAt(tries: number, reason: string, now: Date): Date | null {
  // Never given up: a long series can use up the pictures of many days.
  if (isPaused(reason)) return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 10));
  if (tries > WAITS_MIN.length) return null;
  return new Date(now.getTime() + WAITS_MIN[tries - 1] * MINUTE);
}

/**
 * Makes a schedule's videos without anyone pressing buttons: writes the script, rewrites it until it
 * passes every rule, approves it, renders it and accepts its pictures. The finished video then waits for
 * its owner's approval before it posts (PublishingService.askReview).
 *
 * Each tick takes every video one step further, going by its saved status, so a restart loses nothing.
 */
@Injectable()
export class AutopilotService {
  private readonly logger = new Logger(AutopilotService.name);
  private readonly working = new Set<string>();

  constructor(
    @InjectRepository(VideoProject) private readonly repo: Repository<VideoProject>,
    private readonly projects: ProjectsService,
    private readonly render: RenderService,
    private readonly publishing: PublishingService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  @Interval(5000)
  async tick(now = new Date()): Promise<void> {
    if (this.working.size >= AT_ONCE) return;
    const running = await this.repo.find({
      where: { autoState: 'running', status: Not(ProjectStatus.RENDERING) },
      select: { id: true, ownerId: true, status: true, autoNextAt: true },
      order: { createdAt: 'ASC' },
    });
    const rendering = await this.repo.find({ where: { autoState: 'running', status: ProjectStatus.RENDERING }, select: { id: true, ownerId: true } });
    // One render at a time for each owner, so a whole series started at once does not fill the engine's queue.
    const busy = new Set(rendering.map((p) => p.ownerId));
    const due = running.filter((p) => {
      if (this.working.has(p.id) || (p.autoNextAt && p.autoNextAt > now)) return false;
      if (![ProjectStatus.APPROVED, ProjectStatus.FAILED].includes(p.status)) return true;
      if (busy.has(p.ownerId)) return false;
      busy.add(p.ownerId);
      return true;
    });
    await Promise.all(due.slice(0, AT_ONCE - this.working.size).map((p) => this.work(p.id, now)));
  }

  /** Takes one video over, or gives it back to its owner. */
  async set(id: string, on: boolean, user: AuthUser): Promise<VideoProject> {
    const p = await this.projects.get(id, user);
    if (p.ownerId !== user.id) throw new ForbiddenException('Only the project owner can change this.');
    if (on && FINISHED.includes(p.status)) throw new ConflictException('This video is already made.');
    await this.repo.update(id, { autoState: on ? 'running' : '', autoTries: 0, autoNextAt: null, autoNote: null });
    await this.audit.record(user, on ? 'AUTOPILOT_STARTED' : 'AUTOPILOT_STOPPED', 'VideoProject', id);
    return this.projects.get(id, user);
  }

  private async work(id: string, now: Date): Promise<void> {
    this.working.add(id);
    try {
      const p = await this.repo.findOneOrFail({ where: { id }, relations: { preset: true, scenes: true }, order: { scenes: { index: 'ASC' } } });
      const owner = await this.users.findById(p.ownerId);
      if (!owner.isActive) return;
      try {
        await this.step(p, { id: owner.id, email: owner.email, role: owner.role }, now);
      } catch (e) {
        // The owner may have pressed the same button a moment earlier: then the step is done, not failed.
        const after = await this.repo.findOne({ where: { id }, select: { id: true, status: true } });
        if (after && after.status === p.status) {
          if (e instanceof ImageAccountNeeded) await this.waitForAccount(p, e.message, now);
          else await this.failed(p, (e as Error).message, now);
        }
      }
    } catch (e) {
      this.logger.warn(`project ${id}: ${(e as Error).message}`);
    } finally {
      this.working.delete(id);
    }
  }

  private async step(p: VideoProject, owner: AuthUser, now: Date): Promise<void> {
    switch (p.status) {
      case ProjectStatus.DRAFT:
        await this.projects.generateScript(p.id, owner, SYSTEM_ACTOR);
        return this.save(p.id, { autoTries: 0, autoNextAt: null, autoNote: null });
      case ProjectStatus.SCRIPTED: {
        const problems = this.projects.problems(p);
        if (problems.length) {
          // First only the failing scenes; when that does not work, every second try is a whole new script.
          if (problems.some(needsNewScript) || p.autoTries % 2 === 1) await this.projects.generateScript(p.id, owner, SYSTEM_ACTOR);
          else await this.projects.fixScenes(p.id, owner, undefined, SYSTEM_ACTOR);
          const left = this.projects.problems(await this.projects.get(p.id, owner));
          if (left.length) throw new Error(left[0].message);
        }
        await this.projects.approve(p.id, owner, SYSTEM_ACTOR);
        return this.save(p.id, { autoTries: 0, autoNextAt: null, autoNote: null });
      }
      case ProjectStatus.FAILED:
        // Seen for the first time: note why and wait. Once the wait is over, render again; finished work is kept.
        if (!p.autoNextAt) return this.failed(p, (await this.render.listForProject(p.id, owner))[0]?.error ?? 'The render stopped.', now);
        await this.render.start(p.id, owner, SYSTEM_ACTOR);
        return this.save(p.id, { autoNextAt: null });
      case ProjectStatus.APPROVED:
        await this.render.start(p.id, owner, SYSTEM_ACTOR);
        return this.save(p.id, { autoNextAt: null });
      case ProjectStatus.IMAGES_REVIEW:
        await this.render.acceptImages(p.id, owner, SYSTEM_ACTOR);
        return this.save(p.id, { autoNextAt: null });
      default:
        if (!FINISHED.includes(p.status) || (await this.publishing.askReview(p.id))) return;
        await this.save(p.id, { autoState: 'done', autoTries: 0, autoNextAt: null, autoNote: null });
    }
  }

  /** Not a failure, so it is never given up: it carries on once the owner connects Cloudflare. */
  private waitForAccount(p: VideoProject, reason: string, now: Date): Promise<void> {
    return this.save(p.id, { autoNextAt: new Date(now.getTime() + ACCOUNT_WAIT_MIN * MINUTE), autoNote: reason });
  }

  private async failed(p: VideoProject, reason: string, now: Date): Promise<void> {
    const tries = isPaused(reason) ? p.autoTries : p.autoTries + 1;
    const next = retryAt(tries, reason, now);
    this.logger.warn(`project ${p.id}: ${reason} ${next ? `Trying again at ${next.toISOString()}.` : 'Giving up.'}`);
    await this.save(p.id, { autoTries: tries, autoNextAt: next, autoNote: reason.slice(0, 600), ...(next ? {} : { autoState: 'stopped' as const }) });
    if (!next) await this.audit.record(SYSTEM_ACTOR, 'AUTOPILOT_GAVE_UP', 'VideoProject', p.id, { reason });
  }

  /** Only while it is still ours: the owner may have taken the video over during a slow step. */
  private async save(id: string, changes: Partial<Pick<VideoProject, 'autoState' | 'autoTries' | 'autoNextAt' | 'autoNote'>>): Promise<void> {
    await this.repo.update({ id, autoState: 'running' }, changes);
  }
}
