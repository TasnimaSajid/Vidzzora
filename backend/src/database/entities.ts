import { User } from '../users/user.entity';
import { StylePreset } from '../presets/style-preset.entity';
import { VideoProject } from '../projects/video-project.entity';
import { Scene } from '../projects/scene.entity';
import { RenderJob } from '../render/render-job.entity';
import { Channel } from '../channels/channel.entity';
import { Publication } from '../publishing/publication.entity';
import { Schedule } from '../schedules/schedule.entity';
import { AuditLog } from '../audit/audit-log.entity';
import { ImageAccount } from '../images/image-account.entity';
import { ClonedVoice } from '../voice/cloned-voice.entity';
import { Plan } from '../plans/plan.entity';
import { AppSettings } from '../settings/app-settings.entity';
import { EngineCleanup } from '../render/engine-cleanup.entity';
import { StyleCover } from '../presets/style-cover.entity';
import { PageView } from '../monitoring/page-view.entity';

export const ENTITIES = [User, StylePreset, VideoProject, Scene, RenderJob, Channel, Publication, Schedule, AuditLog, ClonedVoice, ImageAccount, Plan, AppSettings, StyleCover, EngineCleanup, PageView];
