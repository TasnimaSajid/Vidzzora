import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Repository } from 'typeorm';
import { Schedule } from './schedule.entity';
import { nextSlot } from './slots';
import { CreateScheduleDto, UpdateScheduleDto } from './dto/schedule.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums';
import { assertOwner } from '../common/utils/ownership';
import { localDateKey } from '../common/utils/timezone';
import { ChannelsService } from '../channels/channels.service';
import { PresetsService } from '../presets/presets.service';
import { ProjectsService } from '../projects/projects.service';
import { AuditService, SYSTEM_ACTOR } from '../audit/audit.service';
import { UsersService } from '../users/users.service';
import { VideoProject } from '../projects/video-project.entity';

@Injectable()
export class SchedulesService {
  private readonly logger = new Logger(SchedulesService.name);
  private running = false;

  constructor(
    @InjectRepository(Schedule) private readonly repo: Repository<Schedule>,
    private readonly channels: ChannelsService,
    private readonly presets: PresetsService,
    private readonly projects: ProjectsService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  list(user: AuthUser): Promise<Schedule[]> {
    return this.repo.find({
      where: { ownerId: user.id },
      relations: { channel: true, preset: true },
      order: { createdAt: 'DESC' },
    });
  }

  async get(id: string, user: AuthUser): Promise<Schedule> {
    const s = await this.repo.findOne({ where: { id }, relations: { channel: true, preset: true } });
    return assertOwner(s, user, 'Schedule');
  }

  async create(dto: CreateScheduleDto, user: AuthUser): Promise<Schedule> {
    if (user.role === Role.ADMIN) throw new ForbiddenException('The admin account does not make videos. Use a creator account.');
    await this.checkRefs(dto.channelId, dto.presetId, user);
    const s = await this.repo.save(this.repo.create({ ...dto, timezone: dto.timezone ?? 'UTC', ownerId: user.id }));
    await this.audit.record(user, 'SCHEDULE_CREATED', 'Schedule', s.id, { name: s.name, topics: s.topics.length });
    return this.get(s.id, user);
  }

  async update(id: string, dto: UpdateScheduleDto, user: AuthUser): Promise<Schedule> {
    const s = await this.get(id, user);
    if (dto.channelId || dto.presetId) await this.checkRefs(dto.channelId ?? s.channelId, dto.presetId ?? s.presetId, user);
    const changes = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
    if (dto.topics) (changes as Partial<Schedule>).nextTopic = Math.min(s.nextTopic, dto.topics.length);
    await this.repo.update(id, changes);
    await this.audit.record(user, 'SCHEDULE_UPDATED', 'Schedule', id, { changes });
    return this.get(id, user);
  }

  async remove(id: string, user: AuthUser): Promise<void> {
    const s = await this.get(id, user);
    await this.repo.delete({ id });
    await this.audit.record(user, 'SCHEDULE_DELETED', 'Schedule', id, { name: s.name });
  }

  /** Makes the next video now instead of on the day before it posts. */
  async runNow(id: string, user: AuthUser): Promise<VideoProject> {
    const project = await this.makeProject(await this.get(id, user));
    if (!project) throw new BadRequestException('This schedule has used all its topics. Add more topics.');
    return project;
  }

  /**
   * Starts every video the series has left, one posting day each. AutopilotService makes them one after
   * another, and carries on the next day when the day's pictures are used up.
   */
  async runAll(id: string, user: AuthUser): Promise<{ started: number }> {
    let started = 0;
    while (await this.makeProject(await this.get(id, user))) started++;
    if (!started) throw new BadRequestException('This schedule has used all its topics. Add more topics.');
    return { started };
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const active = await this.repo.find({ where: { isActive: true, owner: { isActive: true } } });
      for (const s of active) {
        if (!this.isDue(s, now)) continue;
        await this.makeProject(s, now).catch((e) => this.logger.warn(`schedule ${s.id}: ${(e as Error).message}`));
      }
    } finally {
      this.running = false;
    }
  }

  /** Due when tomorrow has no video yet: it is made today, so its owner has time to review it. */
  isDue(s: Schedule, now: Date): boolean {
    if (s.nextTopic >= s.topics.length) return false;
    return !s.lastSlotAt || localDateKey(s.lastSlotAt, s.timezone) <= localDateKey(now, s.timezone);
  }

  /**
   * Creates the project for the next free posting day. AutopilotService picks it up within seconds
   * and does the rest, from the script to the finished video.
   */
  private async makeProject(s: Schedule, now = new Date()): Promise<VideoProject | null> {
    if (s.nextTopic >= s.topics.length) return null;
    const topic = s.topics[s.nextTopic];
    const owner = await this.users.findById(s.ownerId);
    const ownerAuth: AuthUser = { id: owner.id, email: owner.email, role: owner.role };
    const postAt = nextSlot(s, now, true);
    // Only if no one took this topic meanwhile: a button and the clock can come at the same moment.
    const claimed = await this.repo.update({ id: s.id, nextTopic: s.nextTopic }, { nextTopic: s.nextTopic + 1, lastRunAt: now, lastSlotAt: postAt });
    if (!claimed.affected) throw new ConflictException('This schedule is already starting its next video. Try again in a moment.');
    return this.projects.create(
      { title: topic.slice(0, 120), topic, presetId: s.presetId, targetMinutes: s.targetMinutes ?? undefined },
      ownerAuth,
      { scheduleId: s.id, postAt, actor: SYSTEM_ACTOR },
    );
  }

  private async checkRefs(channelId: string, presetId: string, user: AuthUser) {
    await this.channels.get(channelId, user);
    try {
      await this.presets.get(presetId, false);
    } catch {
      throw new NotFoundException('Style preset not found or turned off.');
    }
  }
}
