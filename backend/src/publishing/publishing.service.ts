import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Between, In, LessThanOrEqual, Repository } from 'typeorm';
import { existsSync } from 'fs';
import { join, isAbsolute } from 'path';
import { Publication } from './publication.entity';
import { VideoProject } from '../projects/video-project.entity';
import { Schedule } from '../schedules/schedule.entity';
import { Channel } from '../channels/channel.entity';
import { ChannelsService } from '../channels/channels.service';
import { ReconnectNeededError, YoutubeService } from '../channels/youtube.service';
import { AuditService, SYSTEM_ACTOR } from '../audit/audit.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { AspectRatio, ProjectStatus, PublicationStatus, Visibility } from '../common/enums';
import { assertOwner } from '../common/utils/ownership';
import { nextSlot } from '../schedules/slots';
import { CreatePublicationDto, ListPublicationsQueryDto, ReviewPostDto } from './dto/publication.dto';
import { APP_CONFIG, AppConfig } from '../config/configuration';

const COUNTED = [PublicationStatus.SCHEDULED, PublicationStatus.UPLOADING, PublicationStatus.PUBLISHED];
const PENDING = [PublicationStatus.SCHEDULED, PublicationStatus.UPLOADING];
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class PublishingService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PublishingService.name);
  private running = false;

  constructor(
    @InjectRepository(Publication) private readonly repo: Repository<Publication>,
    @InjectRepository(VideoProject) private readonly projects: Repository<VideoProject>,
    @InjectRepository(Schedule) private readonly schedules: Repository<Schedule>,
    @InjectRepository(Channel) private readonly channelRepo: Repository<Channel>,
    private readonly channels: ChannelsService,
    private readonly youtube: YoutubeService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** An upload cut off by a restart would stay "uploading" for good. It is not retried, as YouTube may already have it. */
  async onApplicationBootstrap(): Promise<void> {
    await this.repo.update(
      { status: PublicationStatus.UPLOADING },
      { status: PublicationStatus.FAILED, error: 'Vidzzora stopped during this upload. Check YouTube Studio, and schedule it again if the video is not there.' },
    );
  }

  list(user: AuthUser, q: ListPublicationsQueryDto): Promise<Publication[]> {
    const qb = this.repo
      .createQueryBuilder('pub')
      .leftJoinAndSelect('pub.project', 'project')
      .leftJoinAndSelect('pub.channel', 'channel')
      .orderBy('pub.scheduledFor', 'ASC');
    qb.andWhere('project.owner_id = :uid', { uid: user.id });
    if (q.status) qb.andWhere('pub.status = :status', { status: q.status });
    if (q.channelId) qb.andWhere('pub.channel_id = :cid', { cid: q.channelId });
    return qb.getMany();
  }

  /**
   * Books a finished, approved video on a channel. The owner already passed
   * both gates (script and images) before a project can be READY.
   */
  async book(projectId: string, dto: CreatePublicationDto, user: AuthUser): Promise<Publication> {
    const project = assertOwner(await this.projects.findOne({ where: { id: projectId } }), user, 'Project');
    const again = Boolean(dto.again) && project.status === ProjectStatus.PUBLISHED;
    if (project.status !== ProjectStatus.READY && !again) {
      throw new ConflictException(`Only a READY video can be posted. This project is ${project.status}.`);
    }
    if (project.detailsState === 'writing') throw new ConflictException('The YouTube details are still being written. Try again in a minute.');
    if (dto.now && dto.scheduledFor) throw new BadRequestException('Pick either now or a time, not both.');
    const channel = await this.channels.get(dto.channelId, user);
    if (channel.ownerId !== project.ownerId) throw new BadRequestException('The channel must belong to the project owner.');
    if (channel.needsReconnect) throw new ConflictException(`${channel.title} needs a new Google sign-in. Reconnect it on the Channels page first.`);
    if (await this.repo.exist({ where: { projectId, status: In(again ? PENDING : COUNTED) } })) {
      throw new ConflictException('This video is already scheduled or published.');
    }
    let when: Date;
    if (dto.now) {
      when = new Date();
    } else if (dto.scheduledFor) {
      when = new Date(dto.scheduledFor);
      if (when.getTime() < Date.now() - 60_000) throw new BadRequestException('scheduledFor must be in the future.');
      if (!(await this.hasRoom(channel, when))) {
        const next = await this.nextFreeSlot(channel, when);
        throw new ConflictException({
          message: `${channel.title} already has ${channel.dailyUploadLimit} upload(s) that day. Next free slot: ${next.toISOString()}.`,
          details: { nextFreeSlot: next.toISOString() },
        });
      }
    } else {
      when = await this.nextFreeSlot(channel, new Date(Date.now() + 5 * 60_000));
    }
    const pub = await this.repo.save(
      this.repo.create({ projectId, channelId: channel.id, scheduledFor: when, visibility: dto.visibility ?? Visibility.PRIVATE }),
    );
    // Posting it by hand is an approval too.
    if (project.autoState === 'review') await this.projects.update(projectId, { autoState: 'done' });
    await this.audit.record(user, 'PUBLICATION_SCHEDULED', 'Publication', pub.id, {
      projectId,
      channelId: channel.id,
      scheduledFor: when.toISOString(),
      visibility: pub.visibility,
      ...(dto.now ? { now: true } : {}),
    });
    if (dto.now) {
      // A long video takes minutes to send, so the answer does not wait for it. The page follows the status.
      void this.uploadOne(this.repo.create({ ...pub, project })).catch((e: Error) => this.logger.warn(`upload ${pub.id}: ${e.message}`));
    }
    return pub;
  }

  /**
   * Called when a video is made. One from a daily schedule is booked for its day if the schedule posts
   * by itself; otherwise, or when it cannot be booked, it waits for its owner's approval.
   */
  async askReview(projectId: string): Promise<boolean> {
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (!project?.scheduleId || (await this.repo.exist({ where: { projectId, status: In(COUNTED) } }))) return false;
    await this.projects.update(projectId, { autoState: 'review', autoTries: 0, autoNextAt: null, autoNote: null });
    const schedule = await this.schedules.findOne({ where: { id: project.scheduleId }, relations: { channel: true } });
    if (schedule?.autoPost && schedule.isActive) {
      await this.bookSlot(project, schedule, schedule.visibility, SYSTEM_ACTOR).catch((e: Error) => this.logger.warn(`project ${projectId} waits for a review: ${e.message}`));
    }
    return true;
  }

  /**
   * The owner has watched a schedule's video. Approved, it is booked for its day; when that has passed
   * or the channel is full, for the next day of the series without a video. Otherwise it leaves the
   * schedule and can be posted by hand.
   */
  async review(projectId: string, dto: ReviewPostDto, user: AuthUser): Promise<Publication | null> {
    const project = assertOwner(await this.projects.findOne({ where: { id: projectId } }), user, 'Project');
    if (project.autoState !== 'review' || project.status !== ProjectStatus.READY) throw new ConflictException('This video is not waiting for your review.');
    if (!dto.approve) {
      await this.projects.update(projectId, { autoState: '' });
      await this.audit.record(user, 'POST_DECLINED', 'VideoProject', projectId);
      return null;
    }
    const schedule = project.scheduleId ? await this.schedules.findOne({ where: { id: project.scheduleId }, relations: { channel: true } }) : null;
    if (!schedule) throw new ConflictException('The schedule of this video was deleted. Choose a channel and a time yourself.');
    return this.bookSlot(project, schedule, dto.visibility ?? schedule.visibility, user);
  }

  /** Books a schedule's finished video for its day, or for the series' next free day when that one is gone. */
  private async bookSlot(project: VideoProject, schedule: Schedule, visibility: Visibility, actor: AuthUser | typeof SYSTEM_ACTOR): Promise<Publication> {
    if (schedule.channel.needsReconnect) throw new ConflictException(`${schedule.channel.title} needs a new Google sign-in. Reconnect it on the Channels page first.`);
    let when = project.postAt;
    if (!when || when <= new Date() || !(await this.hasRoom(schedule.channel, when))) {
      for (let i = 0; i < 60; i++) {
        when = schedule.lastSlotAt = nextSlot(schedule, new Date());
        if (await this.hasRoom(schedule.channel, when)) break;
      }
      await this.schedules.update(schedule.id, { lastSlotAt: when });
    }
    // Two clicks book one upload.
    const claimed = await this.projects.update({ id: project.id, autoState: 'review' }, { autoState: 'done', postAt: when });
    if (!claimed.affected) throw new ConflictException('This video is not waiting for your review.');
    const pub = await this.repo.save(this.repo.create({ projectId: project.id, channelId: schedule.channelId, scheduledFor: when!, visibility }));
    await this.audit.record(actor, 'PUBLICATION_SCHEDULED', 'Publication', pub.id, {
      projectId: project.id,
      scheduleId: schedule.id,
      scheduledFor: when!.toISOString(),
      visibility,
    });
    return pub;
  }

  async cancel(id: string, user: AuthUser): Promise<Publication> {
    const pub = await this.repo.findOne({ where: { id }, relations: { project: true } });
    if (!pub) throw new NotFoundException('Publication not found.');
    assertOwner(pub.project, user, 'Project');
    if (pub.status !== PublicationStatus.SCHEDULED) throw new ConflictException(`A ${pub.status} upload cannot be cancelled.`);
    pub.status = PublicationStatus.CANCELLED;
    const saved = await this.repo.save(pub);
    await this.audit.record(user, 'PUBLICATION_CANCELLED', 'Publication', id, { projectId: pub.projectId });
    return saved;
  }

  /** A channel may take at most dailyUploadLimit uploads in any UTC day. */
  async hasRoom(channel: Channel, when: Date): Promise<boolean> {
    const start = new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), when.getUTCDate()));
    const count = await this.repo.count({
      where: {
        channelId: channel.id,
        status: In(COUNTED),
        scheduledFor: Between(start, new Date(start.getTime() + DAY_MS - 1)),
      },
    });
    return count < channel.dailyUploadLimit;
  }

  async nextFreeSlot(channel: Channel, from: Date): Promise<Date> {
    let when = from;
    for (let i = 0; i < 365; i++) {
      if (await this.hasRoom(channel, when)) return when;
      const nextDay = new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), when.getUTCDate() + 1, 15, 0));
      when = nextDay;
    }
    throw new ConflictException('No free upload slot in the next year.');
  }

  /** Every minute: upload what is due. */
  @Cron(CronExpression.EVERY_MINUTE)
  async uploadDue(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.repo.find({
        // A blocked account posts nothing.
        where: { status: PublicationStatus.SCHEDULED, scheduledFor: LessThanOrEqual(new Date()), project: { owner: { isActive: true } } },
        relations: { project: true },
        take: 5,
      });
      for (const pub of due) {
        // Its title and description are ready in a minute, so the next round takes it.
        if (pub.project.detailsState === 'writing') continue;
        await this.uploadOne(pub);
      }
    } finally {
      this.running = false;
    }
  }

  /**
   * Where an engine file is on this computer. When the engine runs in Docker it reports
   * paths inside the container (/app/data/projects/...); the same files are in the
   * engine folder here, so the part from "data/projects/" on is looked up there.
   */
  private localPath(path: string | null): string | null {
    if (!path) return null;
    if (!isAbsolute(path)) return join(this.config.engine.dataDir, path);
    if (existsSync(path)) return path;
    const at = path.replace(/\\/g, '/').indexOf('/data/projects/');
    return at >= 0 ? join(this.config.engine.dataDir, path.replace(/\\/g, '/').slice(at + 1)) : path;
  }

  async uploadOne(pub: Publication): Promise<Publication> {
    const claimed = await this.repo.update(
      { id: pub.id, status: PublicationStatus.SCHEDULED },
      { status: PublicationStatus.UPLOADING },
    );
    if (!claimed.affected) return pub;
    try {
      if (!pub.project.videoPath) throw new Error('The video file is missing.');
      const file = this.localPath(pub.project.videoPath)!;
      const refresh = await this.channels.refreshTokenFor(pub.channelId, pub.project.ownerId);
      const videoId = await this.youtube.upload(refresh, file, {
        title: pub.project.youtubeTitle || pub.project.title,
        description: pub.project.description,
        tags: pub.project.tags,
        visibility: pub.visibility,
        isShort: pub.project.aspect === AspectRatio.PORTRAIT && (pub.project.durationSeconds ?? 0) <= 180,
      });
      Object.assign(pub, {
        status: PublicationStatus.PUBLISHED,
        externalVideoId: videoId,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        publishedAt: new Date(),
        error: null,
      });
      await this.repo.save(pub);
      await this.projects.update(pub.projectId, { status: ProjectStatus.PUBLISHED });
      await this.audit.record(SYSTEM_ACTOR, 'VIDEO_UPLOADED', 'Publication', pub.id, { projectId: pub.projectId, videoId });
      await this.putThumbnail(pub, refresh);
    } catch (e) {
      const message = (e as Error).message;
      this.logger.warn(`upload ${pub.id} failed: ${message}`);
      if (e instanceof ReconnectNeededError) await this.channels.markNeedsReconnect(pub.channelId);
      Object.assign(pub, { status: PublicationStatus.FAILED, error: message });
      await this.repo.save(pub);
      await this.audit.record(SYSTEM_ACTOR, 'UPLOAD_FAILED', 'Publication', pub.id, { projectId: pub.projectId, error: message });
    }
    return pub;
  }

  /** Sends the chosen thumbnail again, for example after the channel was verified or the words changed. */
  async resendThumbnail(id: string, user: AuthUser): Promise<Publication> {
    const pub = await this.repo.findOne({ where: { id }, relations: { project: true } });
    if (!pub) throw new NotFoundException('Publication not found.');
    assertOwner(pub.project, user, 'Project');
    if (pub.status !== PublicationStatus.PUBLISHED || !pub.externalVideoId) throw new ConflictException('This video is not on YouTube yet.');
    if (!pub.project.thumbnailPath) throw new ConflictException('This video has no thumbnail.');
    const refresh = await this.channels.refreshTokenFor(pub.channelId, pub.project.ownerId);
    await this.putThumbnail(pub, refresh);
    await this.audit.record(user, 'THUMBNAIL_SENT', 'Publication', id, { projectId: pub.projectId, error: pub.thumbnailError });
    return pub;
  }

  /** The video is on YouTube already, so nothing here may turn its post into a failed one. */
  private async putThumbnail(pub: Publication, refreshToken: string): Promise<void> {
    const path = this.localPath(pub.project.thumbnailPath);
    if (!path || !pub.externalVideoId) return;
    try {
      pub.thumbnailError = await this.youtube.sendThumbnail(refreshToken, pub.externalVideoId, path);
    } catch (e) {
      pub.thumbnailError = (e as Error).message;
      if (e instanceof ReconnectNeededError) await this.channels.markNeedsReconnect(pub.channelId);
    }
    await this.repo.update(pub.id, { thumbnailError: pub.thumbnailError });
  }

  /** Not counting cancelled or failed ones. */
  upcomingCount(userId: string): Promise<number> {
    const qb = this.repo
      .createQueryBuilder('pub')
      .innerJoin('pub.project', 'project')
      .where('pub.status = :s', { s: PublicationStatus.SCHEDULED });
    qb.andWhere('project.owner_id = :uid', { uid: userId });
    return qb.getCount();
  }
}
