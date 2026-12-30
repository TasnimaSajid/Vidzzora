import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { AuditLog } from '../audit/audit-log.entity';
import { AuditService, SYSTEM_ACTOR } from '../audit/audit.service';
import { Channel } from '../channels/channel.entity';
import { ChannelsService } from '../channels/channels.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { ProjectStatus, PublicationStatus, Role } from '../common/enums';
import { ImageAccountService } from '../images/image-account.service';
import { VideoProject } from '../projects/video-project.entity';
import { Publication } from '../publishing/publication.entity';
import { EngineCleanup, voiceCleanup } from '../render/engine-cleanup.entity';
import { User } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { ClonedVoice } from '../voice/cloned-voice.entity';

@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly users: UsersService,
    private readonly channels: ChannelsService,
    private readonly images: ImageAccountService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Deletes a person's account with everything in it: videos and their files, channels, keys and schedules.
   * Videos already on YouTube belong to their channel and stay there.
   */
  async remove(user: AuthUser, password: string): Promise<void> {
    if (user.role === Role.ADMIN) throw new ForbiddenException('The admin account cannot be deleted here. Make another account the admin first.');
    if (!(await this.users.passwordMatches(user.id, password))) throw new BadRequestException('That password is not right.');
    const busy =
      (await this.db.getRepository(VideoProject).exist({ where: { ownerId: user.id, status: ProjectStatus.RENDERING } })) ||
      (await this.db.getRepository(Publication).exist({ where: { status: PublicationStatus.UPLOADING, project: { ownerId: user.id } } }));
    if (busy) throw new ConflictException('One of your videos is being made or posted right now. Wait until it is finished, then try again.');

    // Google and Cloudflare are told first, while the saved sign-ins can still be read.
    for (const { id } of await this.db.getRepository(Channel).find({ where: { ownerId: user.id } })) await this.channels.remove(id, user);
    await this.images.disconnect(user);

    await this.db.transaction(async (m) => {
      const projects = await m.find(VideoProject, { where: { ownerId: user.id } });
      const files = projects.flatMap((p) => (p.engineProjectId ? [{ engineProjectId: p.engineProjectId }] : []));
      const voice = await m.findOne(ClonedVoice, { where: { userId: user.id } });
      if (voice) files.push(voiceCleanup(voice.voiceId));
      if (files.length) await m.upsert(EngineCleanup, files, ['engineProjectId']);
      // The activity log keeps what happened and when, without saying who or about what.
      const nameless = { actorEmail: 'deleted account', details: {} };
      await m.update(AuditLog, { actorId: user.id }, nameless);
      await m.update(AuditLog, { entityId: In([user.id, ...projects.map((p) => p.id)]) }, { details: {} });
      // Everything else the person has goes with the row.
      await m.delete(User, { id: user.id });
      await this.audit.record(SYSTEM_ACTOR, 'ACCOUNT_DELETED', 'User', user.id, {}, m);
    });
    this.logger.log('An account was deleted by its owner.');
  }
}
