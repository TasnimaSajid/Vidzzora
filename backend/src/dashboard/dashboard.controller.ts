import { Controller, Get, Inject } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { VideoProject } from '../projects/video-project.entity';
import { RenderJob } from '../render/render-job.entity';
import { PublishingService } from '../publishing/publishing.service';

@Controller()
export class DashboardController {
  constructor(
    @InjectRepository(VideoProject) private readonly projects: Repository<VideoProject>,
    @InjectRepository(RenderJob) private readonly jobs: Repository<RenderJob>,
    private readonly publishing: PublishingService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get('health')
  health() {
    return { status: 'ok', time: new Date().toISOString() };
  }

  /**
   * What is switched on, for the setup banner. Says whether each part is real, in test
   * mode or still missing a key. Never returns the keys themselves.
   */
  @Roles(Role.ADMIN) // set-up hints name keys and files: for the admin only
  @Get('system/status')
  async system() {
    const c = this.config;
    let engine: { mode: string; ok: boolean; detail: string } = { mode: c.engine.mode, ok: false, detail: 'Test mode: no real video is made.' };
    if (c.engine.mode === 'http') {
      try {
        const res = await fetch(`${c.engine.url}/health`, { signal: AbortSignal.timeout(3000) });
        const body = (await res.json()) as { image_provider?: string };
        engine = { mode: 'http', ok: res.ok, detail: `Running. Images: ${body.image_provider ?? 'unknown'}.` };
      } catch {
        engine = { mode: 'http', ok: false, detail: 'Not running. Start it with "vf serve" in the engine folder (or start.bat).' };
      }
    }
    const s = c.script;
    const chain =
      s.provider === 'auto'
        ? [
            s.geminiKey && 'Gemini',
            s.groqKey && 'Groq',
            s.cerebrasKey && 'Cerebras',
            s.openrouterKey && 'OpenRouter',
            s.nvidiaKey && 'NVIDIA',
            s.cloudflareAccountId && s.cloudflareToken && 'Cloudflare',
            s.ollamaUrl && 'Ollama',
            s.pollinationsToken ? 'Pollinations' : 'Pollinations (no key)',
          ].filter(Boolean)
        : [];
    const scriptPick = s.provider === 'auto' ? 'auto' : s.provider;
    const ytReady = c.youtube.mode === 'live' && Boolean(c.youtube.clientId && c.youtube.clientSecret);
    return {
      engine,
      script: {
        provider: scriptPick,
        ok: scriptPick !== 'fake',
        detail:
          scriptPick === 'auto'
            ? chain.every((n) => n === 'Gemini' || n === 'Pollinations (no key)')
              ? `No backup script writer has a key yet. Add a free Groq or Cerebras key to backend/.env so scripts keep coming when Gemini is busy.`
              : `Free services, tried in order until one works: ${chain.join(', then ')}.`
            : scriptPick === 'gemini'
              ? 'Gemini writes the scripts.'
              : scriptPick === 'pollinations'
                ? 'The free keyless service writes the scripts. Add GEMINI_API_KEY for better ones.'
                : 'Test mode: scripts are a fixed template.',
      },
      youtube: {
        mode: c.youtube.mode,
        ok: ytReady,
        detail: ytReady
          ? 'Ready to upload to connected channels.'
          : c.youtube.mode === 'live'
            ? 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to backend/.env.'
            : 'Test mode: uploads are recorded but nothing is sent to YouTube.',
      },
    };
  }

  /** Counts for the dashboard cards. Everyone sees their own; the admin's numbers are in /admin/overview. */
  @Get('dashboard')
  async stats(@CurrentUser() user: AuthUser) {
    const qb = this.projects.createQueryBuilder('p').select('p.status', 'status').addSelect('COUNT(*)::int', 'count').where('p.owner_id = :uid AND NOT p.is_test', { uid: user.id }).groupBy('p.status');
    const rows: { status: string; count: number }[] = await qb.getRawMany();
    const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.count]));
    const recent = this.jobs
      .createQueryBuilder('j')
      .innerJoinAndSelect('j.project', 'p')
      .where('p.owner_id = :uid AND NOT p.is_test', { uid: user.id })
      .orderBy('j.createdAt', 'DESC')
      .take(5);
    return {
      projectsByStatus: byStatus,
      totalProjects: rows.reduce((n, r) => n + r.count, 0),
      upcomingUploads: await this.publishing.upcomingCount(user.id),
      recentRenders: await recent.getMany(),
    };
  }
}
