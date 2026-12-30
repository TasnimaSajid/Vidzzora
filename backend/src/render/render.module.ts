import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { RenderJob } from './render-job.entity';
import { VideoProject } from '../projects/video-project.entity';
import { ProjectsModule } from '../projects/projects.module';
import { PublishingModule } from '../publishing/publishing.module';
import { RenderService } from './render.service';
import { Scene } from '../projects/scene.entity';
import { AuthModule } from '../auth/auth.module';
import { RenderController } from './render.controller';
import { DetailsController } from './details.controller';
import { DetailsService } from './details.service';
import { ScriptsModule } from '../scripts/scripts.module';
import { ENGINE_CLIENT } from './engine/engine-client';
import { FakeEngineClient } from './engine/fake-engine.client';
import { HttpEngineClient } from './engine/http-engine.client';
import { EngineCleanup } from './engine-cleanup.entity';
import { EngineCleanupService } from './engine-cleanup.service';
import { ImageAccount } from '../images/image-account.entity';
import { UsersModule } from '../users/users.module';
import { ImageAccountService } from '../images/image-account.service';
import { CloudflareClient } from '../images/cloudflare.client';
import { ImagesController } from '../images/images.controller';
import { ClonedVoice } from '../voice/cloned-voice.entity';
import { VoiceService } from '../voice/voice.service';
import { NarrationController, VoiceController } from '../voice/voice.controller';

@Module({
  imports: [UsersModule, TypeOrmModule.forFeature([RenderJob, VideoProject, Scene, ClonedVoice, ImageAccount, EngineCleanup]), ProjectsModule, PublishingModule, AuthModule, ScriptsModule],
  providers: [
    RenderService,
    EngineCleanupService,
    DetailsService,
    // The user's own voice lives here because it feeds the engine's voice stage.
    VoiceService,
    // So does the user's own Cloudflare account, which feeds its images stage.
    ImageAccountService,
    CloudflareClient,
    {
      provide: ENGINE_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) =>
        c.engine.mode === 'http' ? new HttpEngineClient(c.engine.url, c.engine.token) : new FakeEngineClient(),
    },
  ],
  controllers: [RenderController, DetailsController, VoiceController, NarrationController, ImagesController],
  exports: [RenderService, ImageAccountService],
})
export class RenderModule {}
