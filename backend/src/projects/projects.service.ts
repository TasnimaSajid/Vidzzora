import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
  Logger,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { VideoProject } from './video-project.entity';
import { EngineCleanup } from '../render/engine-cleanup.entity';
import { Scene } from './scene.entity';
import { CreateProjectDto, ListProjectsQueryDto, UpdateProjectDto } from './dto/project.dto';
import { CreateSceneDto, UpdateSceneDto } from './dto/scene.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { ProjectStatus, Role, SceneVisual } from '../common/enums';
import { assertOwner } from '../common/utils/ownership';
import { Paginated } from '../common/dto/pagination.dto';
import { PresetsService } from '../presets/presets.service';
import { AuditService, SYSTEM_ACTOR } from '../audit/audit.service';
import { SCRIPT_PROVIDER, ScriptProvider } from '../scripts/script-provider';
import { checkScript, markBlank, reviewTopic, ScriptProblem } from './script-rules';
import { needsNewScript, repairScenes } from './scene-repair';

/** Statuses where the script may still change. */
const EDITABLE = [ProjectStatus.DRAFT, ProjectStatus.SCRIPTED, ProjectStatus.APPROVED, ProjectStatus.FAILED];

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    @InjectRepository(VideoProject) private readonly repo: Repository<VideoProject>,
    @InjectRepository(Scene) private readonly scenes: Repository<Scene>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly presets: PresetsService,
    private readonly audit: AuditService,
    @Inject(SCRIPT_PROVIDER) private readonly scriptProvider: ScriptProvider,
  ) {}

  async list(user: AuthUser, q: ListProjectsQueryDto): Promise<Paginated<VideoProject>> {
    const qb = this.repo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.preset', 'preset')
      .orderBy('p.updatedAt', 'DESC');
    qb.andWhere('p.owner_id = :uid AND NOT p.is_test', { uid: user.id });
    if (q.search) qb.andWhere('(p.title ILIKE :s OR p.topic ILIKE :s)', { s: `%${q.search}%` });
    if (q.status) qb.andWhere('p.status = :status', { status: q.status });
    if (q.autoState) qb.andWhere('p.auto_state = :autoState', { autoState: q.autoState });
    if (q.format) qb.andWhere('preset.format = :format', { format: q.format });
    if (q.aspect) qb.andWhere('p.aspect = :aspect', { aspect: q.aspect });
    const [items, total] = await qb
      .skip((q.page - 1) * q.limit)
      .take(q.limit)
      .getManyAndCount();
    return { items, total, page: q.page, limit: q.limit };
  }

  /** The admin's test videos, newest first. */
  tests(user: AuthUser): Promise<VideoProject[]> {
    return this.repo.find({ where: { ownerId: user.id, isTest: true }, relations: { preset: true }, order: { createdAt: 'DESC' }, take: 20 });
  }

  /** Loads a project the user may see, with scenes in order. */
  async get(id: string, user: AuthUser): Promise<VideoProject> {
    const p = await this.repo.findOne({
      where: { id },
      relations: { preset: true, scenes: true },
      order: { scenes: { index: 'ASC' } },
    });
    return assertOwner(p, user, 'Project');
  }

  async create(
    dto: CreateProjectDto,
    user: AuthUser,
    opts: { scheduleId?: string; postAt?: Date; test?: boolean; actor?: AuthUser | typeof SYSTEM_ACTOR } = {},
  ): Promise<VideoProject> {
    // A schedule the admin account still has keeps running until it is handed over.
    if (user.role === Role.ADMIN && !opts.test && !opts.scheduleId) throw new ForbiddenException('The admin account does not make videos. Use a creator account.');
    // A test may use a style that is still switched off.
    const preset = await this.presets.get(dto.presetId, Boolean(opts.test));
    const project = await this.repo.save(
      this.repo.create({
        title: dto.title.trim(),
        topic: dto.topic.trim(),
        presetId: preset.id,
        aspect: dto.aspect ?? preset.aspect,
        targetMinutes: dto.targetMinutes ?? preset.defaultMinutes,
        ownerId: user.id,
        scheduleId: opts.scheduleId ?? null,
        postAt: opts.postAt ?? null,
        isTest: Boolean(opts.test),
        // A schedule's videos and an admin's style tests are made from start to finish by themselves.
        autoState: opts.scheduleId || opts.test ? 'running' : '',
      }),
    );
    await this.audit.record(opts.actor ?? user, 'PROJECT_CREATED', 'VideoProject', project.id, {
      title: project.title,
      presetId: preset.id,
      ...(opts.test ? { test: true } : {}),
      ...(opts.scheduleId ? { scheduleId: opts.scheduleId } : {}),
    });
    return this.get(project.id, user);
  }

  async update(id: string, dto: UpdateProjectDto, user: AuthUser): Promise<VideoProject> {
    const p = await this.get(id, user);
    if (p.status === ProjectStatus.RENDERING || p.status === ProjectStatus.IMAGES_REVIEW) {
      throw new ConflictException('This project is rendering. Wait for it to finish before editing.');
    }
    if (p.status === ProjectStatus.PUBLISHED) throw new ConflictException('Published projects cannot be edited.');
    const scriptChanged = dto.topic !== undefined || dto.targetMinutes !== undefined || dto.structure !== undefined;
    const changes = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
    Object.assign(p, changes);
    if (scriptChanged) this.revokeApproval(p);
    await this.repo.save(p);
    await this.audit.record(user, 'PROJECT_UPDATED', 'VideoProject', id, { changes });
    return this.get(id, user);
  }

  async remove(id: string, user: AuthUser): Promise<void> {
    const p = await this.get(id, user);
    if (p.status === ProjectStatus.RENDERING) {
      throw new ConflictException('This project is rendering. Wait for it to finish before deleting.');
    }
    await this.dataSource.transaction(async (m) => {
      await m.delete(VideoProject, { id });
      if (p.engineProjectId) await m.upsert(EngineCleanup, { engineProjectId: p.engineProjectId }, ['engineProjectId']);
      await this.audit.record(user, 'PROJECT_DELETED', 'VideoProject', id, { title: p.title }, m);
    });
  }

  /**
   * Writes a new script with the configured provider, replacing all scenes. Scenes that break a rule
   * are written again before anything is saved, so the owner normally gets a script that passes.
   */
  async generateScript(id: string, viewer: AuthUser, actor: AuthUser | typeof SYSTEM_ACTOR = viewer): Promise<VideoProject> {
    const p = await this.get(id, viewer);
    if (!EDITABLE.includes(p.status)) throw new ConflictException(`Cannot rewrite the script while ${p.status}.`);
    const { script, provider } = await this.writeScript(p);
    const repaired = await repairScenes(script.scenes, this.rulesFor(p), this.scriptProvider);
    if (repaired.error) this.logger.warn(`Project ${id}: failing scenes left as written. ${repaired.error.message}`);
    await this.dataSource.transaction(async (m) => {
      await m.delete(Scene, { projectId: id });
      await m.save(
        Scene,
        repaired.scenes.map((s) => m.create(Scene, { ...s, projectId: id })),
      );
      await m.update(VideoProject, id, {
        structure: script.structure,
        centralQuestion: script.centralQuestion,
        description: script.description,
        tags: script.tags,
        youtubeTitle: '',
        thumbnailText: '',
        detailsState: '',
        status: ProjectStatus.SCRIPTED,
        approvedAt: null,
      });
      await this.audit.record(
        actor,
        'SCRIPT_GENERATED',
        'VideoProject',
        id,
        { provider, scenes: script.scenes.length, rewritten: repaired.changed },
        m,
      );
    });
    return this.get(id, viewer);
  }

  /**
   * One script from the writer. A script about the wrong book, or with too few scenes, cannot be saved by
   * rewriting single scenes, so the writer gets one more go at the whole thing.
   */
  private async writeScript(p: VideoProject) {
    const write = async () => {
      const script = await this.scriptProvider.generate({
        topic: reviewTopic(p.preset.format, p.title, p.topic),
        format: p.preset.format,
        aspect: p.aspect,
        targetMinutes: p.targetMinutes,
        imageStyle: p.preset.imageStyle,
      });
      const provider = this.scriptProvider.name;
      // The writer sometimes forgets that books, signs and screens must be blank; fix it here so the script passes.
      const scenes = script.scenes.map((s, i) => ({
        ...s,
        imagePrompt: s.visual === SceneVisual.AI_IMAGE ? markBlank(s.imagePrompt) : s.imagePrompt,
        index: i + 1,
      }));
      return { script: { ...script, scenes }, provider, bad: checkScript(scenes, this.rulesFor(p)).some(needsNewScript) };
    };
    const first = await write();
    if (!first.bad) return first;
    const second = await write().catch(() => first);
    return second.bad ? first : second;
  }

  /** What the script rules need to know about a project. */
  private rulesFor(p: VideoProject) {
    return { topic: p.topic, title: p.title, format: p.preset.format };
  }

  /** The editor's warnings: every rule the saved script breaks. */
  problems(p: VideoProject): ScriptProblem[] {
    return checkScript(p.scenes, this.rulesFor(p));
  }

  /**
   * Writes failing scenes again so they pass: every failing scene, or just the one given.
   * Scenes that already pass are never touched.
   */
  async fixScenes(
    projectId: string,
    user: AuthUser,
    only?: number,
    actor: AuthUser | typeof SYSTEM_ACTOR = user,
  ): Promise<{ rewritten: number[]; problems: ScriptProblem[] }> {
    const p = await this.editableProject(projectId, user);
    const { scenes, changed, error } = await repairScenes(p.scenes, this.rulesFor(p), this.scriptProvider, only);
    if (error && !changed.length) throw error;
    const rewritten: number[] = [];
    if (changed.length) {
      // The writer takes a few seconds: the project may have moved on, or the owner may have edited a scene.
      const now = await this.editableProject(projectId, user);
      await this.dataSource.transaction(async (m) => {
        for (const old of p.scenes.filter((s) => changed.includes(s.index))) {
          const { narration, imagePrompt, motion } = scenes.find((s) => s.index === old.index)!;
          const unedited = { id: old.id, narration: old.narration, imagePrompt: old.imagePrompt, motion: old.motion };
          const res = await m.update(Scene, unedited, { narration, imagePrompt, motion });
          if (!res.affected) continue;
          rewritten.push(old.index);
          const before = { narration: old.narration, imagePrompt: old.imagePrompt, motion: old.motion };
          await this.audit.record(actor, 'SCENE_REWRITTEN', 'Scene', old.id, { projectId, index: old.index, before }, m);
        }
        if (rewritten.length) await this.touchScript(m, now);
      });
    }
    return { rewritten, problems: this.problems(await this.get(projectId, user)) };
  }

  async rewriteScene(sceneId: string, user: AuthUser) {
    const scene = await this.sceneFor(sceneId, user);
    return this.fixScenes(scene.projectId, user, scene.index);
  }

  /** Gate 1. Only the project's owner approves (or AutopilotService for them), and only a script that passes the rules. */
  async approve(id: string, user: AuthUser, actor: AuthUser | typeof SYSTEM_ACTOR = user): Promise<VideoProject> {
    const p = await this.get(id, user);
    if (p.ownerId !== user.id) throw new ForbiddenException('Only the project owner can approve its script.');
    if (p.status !== ProjectStatus.SCRIPTED) {
      throw new ConflictException(`Only a SCRIPTED project can be approved; this one is ${p.status}.`);
    }
    const problems = this.problems(p);
    if (problems.length) {
      throw new UnprocessableEntityException({ message: 'The script breaks some rules.', details: problems });
    }
    await this.repo.update(id, { status: ProjectStatus.APPROVED, approvedAt: new Date() });
    await this.audit.record(actor, 'SCRIPT_APPROVED', 'VideoProject', id, { scenes: p.scenes.length });
    return this.get(id, user);
  }

  // ---- scenes ----

  async addScene(projectId: string, dto: CreateSceneDto, user: AuthUser): Promise<Scene> {
    const p = await this.editableProject(projectId, user);
    const count = p.scenes.length;
    const index = dto.index ?? count + 1;
    if (index > count + 1) throw new BadRequestException(`index must be between 1 and ${count + 1}.`);
    const scene = await this.dataSource.transaction(async (m) => {
      await this.shiftIndexes(m, projectId, index, +1);
      const s = await m.save(Scene, m.create(Scene, { ...dto, index, projectId }));
      await this.touchScript(m, p);
      await this.audit.record(user, 'SCENE_CREATED', 'Scene', s.id, { projectId, index }, m);
      return s;
    });
    return scene;
  }

  async updateScene(sceneId: string, dto: UpdateSceneDto, user: AuthUser): Promise<Scene> {
    const scene = await this.sceneFor(sceneId, user);
    if (dto.index !== undefined && dto.index !== scene.index) {
      throw new BadRequestException('To move a scene, delete it and add it at the new index.');
    }
    const p = await this.editableProject(scene.projectId, user);
    return this.dataSource.transaction(async (m) => {
      const changes = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
      Object.assign(scene, changes);
      const saved = await m.save(Scene, scene);
      await this.touchScript(m, p);
      await this.audit.record(user, 'SCENE_UPDATED', 'Scene', sceneId, { projectId: p.id, changes }, m);
      return saved;
    });
  }

  async removeScene(sceneId: string, user: AuthUser): Promise<void> {
    const scene = await this.sceneFor(sceneId, user);
    const p = await this.editableProject(scene.projectId, user);
    await this.dataSource.transaction(async (m) => {
      await m.delete(Scene, { id: sceneId });
      await this.shiftIndexes(m, p.id, scene.index + 1, -1);
      await this.touchScript(m, p);
      await this.audit.record(user, 'SCENE_DELETED', 'Scene', sceneId, { projectId: p.id, index: scene.index }, m);
    });
  }

  async listScenes(projectId: string, user: AuthUser): Promise<Scene[]> {
    return (await this.get(projectId, user)).scenes;
  }

  private async sceneFor(sceneId: string, user: AuthUser): Promise<Scene> {
    const scene = await this.scenes.findOne({ where: { id: sceneId }, relations: { project: true } });
    if (!scene) throw new NotFoundException('Scene not found.');
    assertOwner(scene.project, user, 'Project');
    return scene;
  }

  private async editableProject(id: string, user: AuthUser): Promise<VideoProject> {
    const p = await this.get(id, user);
    if (!EDITABLE.includes(p.status)) throw new ConflictException(`Scenes cannot change while the project is ${p.status}.`);
    return p;
  }

  /** Any script edit sends an approved project back to SCRIPTED, as in vidforge. */
  private async touchScript(m: import('typeorm').EntityManager, p: VideoProject) {
    if (p.status === ProjectStatus.APPROVED || p.status === ProjectStatus.DRAFT || p.status === ProjectStatus.FAILED) {
      await m.update(VideoProject, p.id, { status: ProjectStatus.SCRIPTED, approvedAt: null });
    }
  }

  private revokeApproval(p: VideoProject) {
    if (p.status === ProjectStatus.APPROVED) {
      p.status = ProjectStatus.SCRIPTED;
      p.approvedAt = null;
    }
  }

  /**
   * Moves scenes at or after `from` by `delta`, in two steps through a high
   * range so the (project_id, index) unique constraint never sees a duplicate.
   */
  private async shiftIndexes(m: import('typeorm').EntityManager, projectId: string, from: number, delta: number) {
    const OFFSET = 100000;
    await m.query(`UPDATE scenes SET "index" = "index" + $3 + ${OFFSET} WHERE project_id = $1 AND "index" >= $2`, [
      projectId,
      from,
      delta,
    ]);
    await m.query(`UPDATE scenes SET "index" = "index" - ${OFFSET} WHERE project_id = $1 AND "index" > ${OFFSET}`, [
      projectId,
    ]);
  }
}
