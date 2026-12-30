import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RenderJobState } from '../../common/enums';
import { EngineAudio, EngineClient, EnginePublishInfo, EngineSceneImage, EngineSceneVoice, EngineScript, EngineStatus, EngineVoiceKind } from './engine-client';

/** vidforge's stage order. "review" is Gate 2. */
export const STAGES = ['voice', 'images', 'review', 'captions', 'clips', 'assemble', 'package', 'qa'] as const;

interface FakeJob {
  projectId: string;
  step: number;
  accepted: boolean;
  seconds: number;
}

/**
 * Simulates vidforge so the web app runs end to end without Python, FFmpeg or
 * any API key. Each status poll moves the job one stage forward, and it waits
 * at "review" until images are accepted, exactly like the real engine.
 */
@Injectable()
export class FakeEngineClient implements EngineClient {
  readonly name = 'fake';
  private readonly jobs = new Map<string, FakeJob>();

  async submit(script: EngineScript, existing: string | null) {
    const engineProjectId = existing ?? `fake-${randomUUID().slice(0, 8)}`;
    const engineJobId = randomUUID();
    const words = script.scenes.reduce((n, s) => n + s.narration.split(/\s+/).length, 0);
    this.jobs.set(engineJobId, {
      projectId: engineProjectId,
      step: -1,
      accepted: false,
      seconds: Math.round((words / 150) * 60 + script.scenes.length * 0.35),
    });
    return { engineProjectId, engineJobId };
  }

  async status(engineJobId: string): Promise<EngineStatus> {
    const job = this.jobs.get(engineJobId);
    if (!job) return { state: RenderJobState.FAILED, stage: 'unknown', progress: 0, error: 'The engine restarted and lost this job. Start the render again.' };
    const reviewAt = STAGES.indexOf('review');
    if (job.step < reviewAt || job.accepted) job.step = Math.min(job.step + 1, STAGES.length);
    if (job.step === reviewAt && !job.accepted) {
      return { state: RenderJobState.WAITING_FOR_REVIEW, stage: 'review', progress: 35 };
    }
    if (job.step >= STAGES.length) {
      return {
        state: RenderJobState.DONE,
        stage: 'qa',
        progress: 100,
        videoPath: `data/projects/${job.projectId}/final.mp4`,
        thumbnailPath: `data/projects/${job.projectId}/upload/thumbnail_1.png`,
        durationSeconds: job.seconds,
      };
    }
    return {
      state: RenderJobState.RUNNING,
      stage: STAGES[Math.max(job.step, 0)],
      progress: Math.round((Math.max(job.step, 0) / STAGES.length) * 100),
    };
  }

  async setImageAccount(): Promise<void> {
    return;
  }

  /** The fake engine makes no files. */
  async sceneImages(): Promise<EngineSceneImage[]> {
    return [];
  }

  async regenImage(): Promise<void> {
    return;
  }

  async publishInfo(): Promise<EnginePublishInfo> {
    return { scenes: [], durationSeconds: 0, musicCredit: null };
  }

  async setThumbnailText(): Promise<void> {
    return;
  }

  private readonly ownThumbs = new Map<string, Set<number>>();

  async setThumbnailPicture(engineProjectId: string, n: number): Promise<void> {
    this.ownThumbs.set(engineProjectId, (this.ownThumbs.get(engineProjectId) ?? new Set()).add(n));
  }

  async removeThumbnailPicture(engineProjectId: string, n: number): Promise<void> {
    this.ownThumbs.get(engineProjectId)?.delete(n);
  }

  async ownThumbnails(engineProjectId: string): Promise<number[]> {
    return [...(this.ownThumbs.get(engineProjectId) ?? [])].sort();
  }

  async file(): Promise<Response> {
    throw new NotFoundException('Test mode makes no pictures or video. Set ENGINE_MODE=http to render for real.');
  }

  /** Supplied narration is remembered by length only: about 16 kB a second, like a small MP3. */
  private readonly voices = new Map<string, Map<number, { tag: string; seconds: number }>>();

  async createProject(): Promise<string> {
    return `fake-${randomUUID().slice(0, 8)}`;
  }

  async deleteProject(engineProjectId: string): Promise<void> {
    this.voices.delete(engineProjectId);
    this.voices.delete(`${engineProjectId}/clone`);
  }

  async voiceList(engineProjectId: string, kind: EngineVoiceKind): Promise<EngineSceneVoice[]> {
    const rows = this.voices.get(kind === 'clone' ? `${engineProjectId}/clone` : engineProjectId) ?? new Map();
    return [...rows.entries()].sort(([a], [b]) => a - b).map(([index, v]) => ({ index, ...v }));
  }

  async putVoice(engineProjectId: string, index: number, audio: EngineAudio, tag: string) {
    const seconds = Math.max(0.5, Math.round((audio.data.length / 16000) * 100) / 100);
    if (!this.voices.has(engineProjectId)) this.voices.set(engineProjectId, new Map());
    this.voices.get(engineProjectId)!.set(index, { tag, seconds });
    return { seconds };
  }

  async splitVoice(engineProjectId: string, indexes: number[], audio: EngineAudio, tags: string[]) {
    const share = { data: audio.data.subarray(0, Math.floor(audio.data.length / indexes.length)), contentType: audio.contentType };
    const out: { index: number; seconds: number }[] = [];
    for (const [i, index] of indexes.entries()) out.push({ index, ...(await this.putVoice(engineProjectId, index, share, tags[i] ?? '')) });
    return out;
  }

  async deleteVoice(engineProjectId: string, index: number): Promise<void> {
    this.voices.get(engineProjectId)?.delete(index);
  }

  private readonly clones = new Set<string>();

  async saveClone(voiceId: string, audio: EngineAudio) {
    this.clones.add(voiceId);
    return { seconds: Math.min(30, Math.max(8, Math.round(audio.data.length / 16000))) };
  }

  async deleteClone(voiceId: string): Promise<void> {
    this.clones.delete(voiceId);
  }

  async cloneSample(): Promise<Response> {
    throw new NotFoundException('Test mode plays no voices. Set ENGINE_MODE=http to hear them.');
  }

  async speakClone(engineProjectId: string, index: number, voiceId: string, text: string, tag: string) {
    if (!this.clones.has(voiceId)) throw new NotFoundException('The recording of this voice is gone.');
    return this.putVoice(`${engineProjectId}/clone`, index, { data: Buffer.alloc(text.length * 1000), contentType: 'audio/wav' }, tag);
  }

  async narratorSample(): Promise<Response> {
    throw new NotFoundException('Test mode plays no voices. Set ENGINE_MODE=http to hear them.');
  }

  async acceptImages(_engineProjectId: string, engineJobId: string) {
    const job = this.jobs.get(engineJobId);
    if (!job) throw new NotFoundException('Engine job not found.');
    job.accepted = true;
  }
}
