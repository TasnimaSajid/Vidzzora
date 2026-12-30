import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash, randomUUID } from 'crypto';
import { ClonedVoice } from './cloned-voice.entity';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { ProjectsService } from '../projects/projects.service';
import { VideoProject, VoiceMode } from '../projects/video-project.entity';
import { ProjectStatus } from '../common/enums';
import { NARRATOR_IDS } from './narrators';
import { EngineCleanup, voiceCleanup } from '../render/engine-cleanup.entity';
import { ENGINE_CLIENT, EngineAudio, EngineClient, EngineSceneVoice, EngineVoiceKind } from '../render/engine/engine-client';

export interface ClonedVoiceView {
  ready: boolean;
  name: string | null;
  /** How much speech it was copied from. */
  seconds: number | null;
  /** When the user confirmed that it is their own voice. */
  consentedAt: Date | null;
}

/**
 * ok: the audio matches the scene's words. changed: a recording of words that were edited
 * since (still usable). stale: the cloned voice read older words or is an older copy, so it
 * must be made again. missing: no audio yet.
 */
export type SceneNarrationState = 'ok' | 'changed' | 'stale' | 'missing';

export interface NarrationView {
  mode: VoiceMode;
  /** The built-in narrator picked for this video; null means the style's own voice. */
  narrator: string | null;
  styleVoice: string | null;
  cloneReady: boolean;
  cloneName: string | null;
  /** Set while the cloned voice is reading scenes in the background. */
  making: { done: number; total: number } | null;
  /** Why the last reading stopped early, in plain words. */
  makingError: string | null;
  scenes: { index: number; state: SceneNarrationState; seconds: number | null }[];
}

const BUSY: ProjectStatus[] = [ProjectStatus.RENDERING];

function short(text: string) {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/** What a scene's audio was made from, stored with it in the engine. */
export const recordingTag = (narration: string) => `rec-${short(narration)}`;
/** Which audio a video is read with. Recordings and cloned readings are kept apart. */
const kindOf = (p: VideoProject): EngineVoiceKind => (p.voiceMode === 'CLONE' ? 'clone' : 'recording');
export const cloneTag = (voiceId: string, narration: string) => `cln-${short(`${voiceId}\n${narration}`)}`;

@Injectable()
export class VoiceService {
  private readonly logger = new Logger(VoiceService.name);

  constructor(
    @InjectRepository(ClonedVoice) private readonly repo: Repository<ClonedVoice>,
    @InjectRepository(VideoProject) private readonly projectsRepo: Repository<VideoProject>,
    @InjectRepository(EngineCleanup) private readonly cleanups: Repository<EngineCleanup>,
    @Inject(ENGINE_CLIENT) private readonly engine: EngineClient,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
  ) {}

  // ----------------------------- the user's own voice -----------------------------

  private mine(userId: string) {
    return this.repo.findOne({ where: { userId } });
  }

  private view(v: ClonedVoice | null): ClonedVoiceView {
    return { ready: Boolean(v), name: v?.name ?? null, seconds: v?.seconds ?? null, consentedAt: v?.consentedAt ?? null };
  }

  async clonedVoice(user: AuthUser): Promise<ClonedVoiceView> {
    return this.view(await this.mine(user.id));
  }

  /** Copies the user's own voice from one recording. A new recording replaces the old one. */
  async cloneVoice(name: string, consent: boolean, audio: EngineAudio, user: AuthUser): Promise<ClonedVoiceView> {
    if (!consent) throw new BadRequestException('Tick the box to confirm this is your own voice.');
    const old = await this.mine(user.id);
    const voiceId = randomUUID();
    const { seconds } = await this.engine.saveClone(voiceId, audio);
    const saved = await this.repo.save(this.repo.create({ userId: user.id, voiceId, name: name.trim(), seconds, consentedAt: new Date() }));
    if (old) await this.cleanups.save(voiceCleanup(old.voiceId));
    await this.audit.record(user, 'VOICE_CLONED', 'ClonedVoice', user.id, { voiceName: saved.name, seconds, ownVoiceConfirmed: true });
    return this.view(saved);
  }

  /** The recording itself goes within a minute, or as soon as the engine is on again. */
  async removeVoice(user: AuthUser): Promise<void> {
    const v = await this.mine(user.id);
    if (!v) return;
    await this.cleanups.save(voiceCleanup(v.voiceId));
    await this.repo.delete({ userId: user.id });
    await this.audit.record(user, 'VOICE_REMOVED', 'ClonedVoice', user.id, {});
  }

  async voiceSample(user: AuthUser): Promise<Response> {
    const v = await this.mine(user.id);
    if (!v) throw new NotFoundException('You have not made your voice yet.');
    return this.inTurn(() => this.engine.cloneSample(v.voiceId));
  }

  /** One reading at a time for the whole app, because one already uses the processor fully. Users take turns scene by scene. */
  private turn: Promise<unknown> = Promise.resolve();
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.turn.then(work);
    this.turn = mine.catch(() => undefined);
    return mine;
  }

  // ----------------------------- narration of one video -----------------------------

  private async ownProject(id: string, user: AuthUser): Promise<VideoProject> {
    const p = await this.projects.get(id, user);
    if (p.ownerId !== user.id) throw new ForbiddenException('Only the project owner can change its narration.');
    return p;
  }

  private notBusy(p: VideoProject) {
    if (BUSY.includes(p.status)) throw new ConflictException('This video is rendering. Change the narration when it stops.');
  }

  /** The engine project the audio goes into, made now if the video has never been rendered. */
  private async engineProject(p: VideoProject): Promise<string> {
    if (p.engineProjectId) return p.engineProjectId;
    const id = await this.engine.createProject(p.preset.brandId, p.topic);
    await this.projectsRepo.update(p.id, { engineProjectId: id });
    p.engineProjectId = id;
    return id;
  }

  async narration(id: string, user: AuthUser): Promise<NarrationView> {
    const p = await this.projects.get(id, user);
    const v = await this.mine(p.ownerId);
    const audio: EngineSceneVoice[] = p.engineProjectId ? await this.engine.voiceList(p.engineProjectId, kindOf(p)) : [];
    return {
      mode: p.voiceMode ?? 'COMPUTER',
      narrator: p.narratorVoice ?? null,
      styleVoice: p.preset?.voiceId ?? null,
      cloneReady: Boolean(v),
      cloneName: v?.name ?? null,
      making: this.making.get(p.id) ?? null,
      makingError: this.makingErrors.get(p.id) ?? null,
      scenes: this.states(p, audio, v?.voiceId ?? null),
    };
  }

  private states(p: VideoProject, audio: EngineSceneVoice[], voiceId: string | null): NarrationView['scenes'] {
    const byIndex = new Map(audio.map((a) => [a.index, a]));
    return [...p.scenes]
      .sort((a, b) => a.index - b.index)
      .map((scene) => {
        const a = byIndex.get(scene.index);
        // "svc-": made by ElevenLabs before Vidzzora copied voices itself, so it is nobody's recording.
        if (!a || a.tag.startsWith('svc-')) return { index: scene.index, state: 'missing' as const, seconds: null };
        let state: SceneNarrationState;
        if (p.voiceMode === 'CLONE') state = voiceId && a.tag === cloneTag(voiceId, scene.narration) ? 'ok' : 'stale';
        else state = a.tag === recordingTag(scene.narration) ? 'ok' : 'changed';
        return { index: scene.index, state, seconds: a.seconds };
      });
  }

  async setMode(id: string, mode: VoiceMode, user: AuthUser): Promise<NarrationView> {
    const p = await this.ownProject(id, user);
    this.notBusy(p);
    if (mode === 'CLONE' && !(await this.mine(user.id))) {
      throw new ConflictException('Make your voice on the Voice page first.');
    }
    await this.projectsRepo.update(p.id, { voiceMode: mode });
    await this.audit.record(user, 'NARRATION_MODE_SET', 'VideoProject', p.id, { mode });
    return this.narration(id, user);
  }

  /** A built-in narrator for this video, or null for the style's own voice. */
  async setNarrator(id: string, voiceId: string | null, user: AuthUser): Promise<NarrationView> {
    const p = await this.ownProject(id, user);
    this.notBusy(p);
    if (voiceId && !NARRATOR_IDS.includes(voiceId)) throw new NotFoundException('There is no such narrator.');
    await this.projectsRepo.update(p.id, { narratorVoice: voiceId });
    await this.audit.record(user, 'NARRATOR_SET', 'VideoProject', p.id, { narrator: voiceId ?? 'style default' });
    return this.narration(id, user);
  }

  async narratorSample(voiceId: string): Promise<Response> {
    if (!NARRATOR_IDS.includes(voiceId)) throw new NotFoundException('There is no such narrator.');
    return this.engine.narratorSample(voiceId);
  }

  async uploadScene(id: string, index: number, audio: EngineAudio, user: AuthUser) {
    const p = await this.ownProject(id, user);
    this.notBusy(p);
    const scene = p.scenes.find((s) => s.index === index);
    if (!scene) throw new NotFoundException(`There is no scene ${index}.`);
    const engineId = await this.engineProject(p);
    const r = await this.engine.putVoice(engineId, index, audio, recordingTag(scene.narration));
    await this.audit.record(user, 'NARRATION_RECORDED', 'Scene', scene.id, { projectId: p.id, index, seconds: r.seconds });
    return { index, seconds: r.seconds };
  }

  async uploadWhole(id: string, audio: EngineAudio, user: AuthUser) {
    const p = await this.ownProject(id, user);
    this.notBusy(p);
    const scenes = [...p.scenes].sort((a, b) => a.index - b.index);
    if (!scenes.length) throw new ConflictException('Write the script first.');
    const engineId = await this.engineProject(p);
    const pieces = await this.engine.splitVoice(engineId, scenes.map((s) => s.index), audio, scenes.map((s) => recordingTag(s.narration)));
    await this.audit.record(user, 'NARRATION_RECORDED', 'VideoProject', p.id, { scenes: pieces.length, wholeScript: true });
    return { scenes: pieces };
  }

  async removeScene(id: string, index: number, user: AuthUser) {
    const p = await this.ownProject(id, user);
    this.notBusy(p);
    if (p.engineProjectId) await this.engine.deleteVoice(p.engineProjectId, index);
    return { index, removed: true };
  }

  private readonly making = new Map<string, { done: number; total: number }>();
  private readonly makingErrors = new Map<string, string>();

  /**
   * Has the user's cloned voice read every scene that has no audio yet, or whose words or voice
   * changed. A long script takes minutes, so this returns at once and the page asks how far it is.
   */
  async generate(id: string, user: AuthUser, only?: number): Promise<NarrationView> {
    const p = await this.ownProject(id, user);
    this.notBusy(p);
    if (p.voiceMode !== 'CLONE') throw new ConflictException('Choose "My cloned voice" for this video first.');
    const v = await this.mine(user.id);
    if (!v) throw new ConflictException('Make your voice on the Voice page first.');
    if (this.making.has(p.id)) throw new ConflictException('Your voice is already reading this video.');
    if (only !== undefined && !p.scenes.some((s) => s.index === only)) throw new NotFoundException(`There is no scene ${only}.`);
    const progress = { done: 0, total: 0 };
    this.making.set(p.id, progress);
    this.makingErrors.delete(p.id);
    let todo: number[];
    let engineId: string;
    try {
      engineId = await this.engineProject(p);
      const have = new Map((await this.engine.voiceList(engineId, 'clone')).map((a) => [a.index, a.tag]));
      todo = [...p.scenes]
        .sort((a, b) => a.index - b.index)
        .filter((s) => (only === undefined ? have.get(s.index) !== cloneTag(v.voiceId, s.narration) : s.index === only))
        .map((s) => s.index);
      progress.total = todo.length;
    } catch (e) {
      this.making.delete(p.id);
      throw e;
    }
    void this.readScenes(p.id, engineId, todo, v, user, progress);
    return this.narration(id, user);
  }

  /** Runs in the background, so every failure ends in makingErrors and none is thrown. */
  private async readScenes(id: string, engineId: string, todo: number[], v: ClonedVoice, user: AuthUser, progress: { done: number }): Promise<void> {
    try {
      for (const index of todo) {
        await this.inTurn(async () => {
          // Read again each time: the words, the voice or the whole video may have changed meanwhile.
          const p = await this.projects.get(id, user);
          const scene = p.scenes.find((s) => s.index === index);
          const same = (await this.mine(user.id))?.voiceId === v.voiceId;
          if (p.voiceMode !== 'CLONE' || !same) throw new ConflictException('The voice was changed, so the reading stopped.');
          if (scene) await this.engine.speakClone(engineId, index, v.voiceId, scene.narration, cloneTag(v.voiceId, scene.narration));
        });
        progress.done += 1;
      }
    } catch (e) {
      this.logger.warn(`narration of ${id} stopped: ${(e as Error).message}`);
      this.makingErrors.set(id, e instanceof HttpException ? e.message : 'The reading stopped. Try again.');
    } finally {
      this.making.delete(id);
    }
    if (progress.done) await this.audit.record(user, 'NARRATION_GENERATED', 'VideoProject', id, { scenes: progress.done, voiceName: v.name }).catch(() => undefined);
  }

  /** Before a render: every scene needs usable audio when the video is not read by the computer voice. */
  async assertReady(p: VideoProject): Promise<void> {
    if (!p.voiceMode || p.voiceMode === 'COMPUTER') return;
    if (this.making.has(p.id)) throw new ConflictException('Your voice is still reading this video. Start the render when it is done.');
    const v = await this.mine(p.ownerId);
    const audio = p.engineProjectId ? await this.engine.voiceList(p.engineProjectId, kindOf(p)) : [];
    const states = this.states(p, audio, v?.voiceId ?? null);
    const list = (xs: { index: number }[]) => xs.slice(0, 6).map((x) => x.index).join(', ');
    const missing = states.filter((x) => x.state === 'missing');
    if (missing.length) throw new ConflictException(`Scene ${list(missing)} has no narration yet. Add it in the Narration panel of the script.`);
    const stale = states.filter((x) => x.state === 'stale');
    if (stale.length) throw new ConflictException(`The words or voice of scene ${list(stale)} changed. Make the narration again in the Narration panel.`);
  }
}
