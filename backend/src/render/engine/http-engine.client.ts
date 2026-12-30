import { BadGatewayException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { RenderJobState } from '../../common/enums';
import { EngineAudio, EngineClient, EngineFileKind, EnginePublishInfo, EngineSceneImage, EngineSceneVoice, EngineScript, EngineStatus, EngineStyle, EngineUser, EngineVoiceKind } from './engine-client';

const STATE_MAP: Record<string, RenderJobState> = {
  queued: RenderJobState.QUEUED,
  running: RenderJobState.RUNNING,
  waiting_for_review: RenderJobState.WAITING_FOR_REVIEW,
  done: RenderJobState.DONE,
  failed: RenderJobState.FAILED,
};

/**
 * Talks to vidforge's local automation API (`vf serve`, engine/src/vidforge/api.py).
 */
@Injectable()
export class HttpEngineClient implements EngineClient {
  readonly name = 'http';

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown, audio?: EngineAudio, timeoutMs = audio ? 180_000 : 30_000): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': audio ? audio.contentType || 'application/octet-stream' : 'application/json', 'X-VF-Token': this.token },
        body: audio ? new Uint8Array(audio.data) : body === undefined ? undefined : JSON.stringify(body),
        // Converting a long recording takes a while.
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new ServiceUnavailableException(`The video engine is not running. Start it with "vf serve" in the engine folder. (${(e as Error).message})`);
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 400);
      let reason = text;
      try {
        reason = (JSON.parse(text) as { error?: string }).error ?? text;
      } catch {
        /* not JSON */
      }
      if (res.status === 409 || res.status === 422) throw new ConflictException(`Video engine: ${reason}`);
      if (res.status === 404) throw new NotFoundException(`Video engine: ${reason}`);
      if (res.status === 401) throw new BadGatewayException('The video engine refused the token. VF_API_TOKEN must be the same in backend/.env and engine/.env.');
      throw new BadGatewayException(`The video engine answered ${res.status}: ${reason}`);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  async createProject(brand: string, topic: string): Promise<string> {
    return (await this.call<{ id: string }>('POST', '/projects', { brand, topic })).id;
  }

  async deleteProject(engineProjectId: string): Promise<void> {
    await this.call('DELETE', `/projects/${encodeURIComponent(engineProjectId)}`);
  }

  async voiceList(engineProjectId: string, kind: EngineVoiceKind): Promise<EngineSceneVoice[]> {
    return (await this.call<{ scenes: EngineSceneVoice[] }>('GET', `/projects/${engineProjectId}/voice?kind=${kind}`)).scenes;
  }

  async putVoice(engineProjectId: string, index: number, audio: EngineAudio, tag: string) {
    return this.call<{ seconds: number }>('PUT', `/projects/${engineProjectId}/voice/${index}?tag=${encodeURIComponent(tag)}`, undefined, audio);
  }

  async splitVoice(engineProjectId: string, indexes: number[], audio: EngineAudio, tags: string[]) {
    const q = `indexes=${indexes.join(',')}&tags=${encodeURIComponent(tags.join(','))}`;
    return (await this.call<{ scenes: { index: number; seconds: number }[] }>('POST', `/projects/${engineProjectId}/voice/split?${q}`, undefined, audio)).scenes;
  }

  async deleteVoice(engineProjectId: string, index: number): Promise<void> {
    await this.call('DELETE', `/projects/${engineProjectId}/voice/${index}`);
  }

  async saveClone(voiceId: string, audio: EngineAudio) {
    return this.call<{ seconds: number }>('PUT', `/clones/${encodeURIComponent(voiceId)}`, undefined, audio);
  }

  async deleteClone(voiceId: string): Promise<void> {
    await this.call('DELETE', `/clones/${encodeURIComponent(voiceId)}`);
  }

  async cloneSample(voiceId: string): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}/clones/${encodeURIComponent(voiceId)}/sample`, { headers: { 'X-VF-Token': this.token }, signal: AbortSignal.timeout(90_000) });
    } catch (e) {
      throw new ServiceUnavailableException(`The video engine is not running. (${(e as Error).message})`);
    }
  }

  async speakClone(engineProjectId: string, index: number, voiceId: string, text: string, tag: string) {
    // Just under the 5 minutes after which fetch itself gives up waiting for an answer.
    return this.call<{ seconds: number }>('POST', `/projects/${engineProjectId}/voice/${index}/speak`, { voice_id: voiceId, text, tag }, undefined, 290_000);
  }

  async narratorSample(voiceId: string): Promise<Response> {
    try {
      // The first play of a voice is made on the spot, which takes a few seconds.
      return await fetch(`${this.baseUrl}/voices/${encodeURIComponent(voiceId)}/sample`, { headers: { 'X-VF-Token': this.token }, signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      throw new ServiceUnavailableException(`The video engine is not running. (${(e as Error).message})`);
    }
  }

  async submit(script: EngineScript, existing: string | null, style?: EngineStyle, user?: EngineUser) {
    const engineProjectId = existing ?? (await this.createProject(script.brand, script.topic));
    await this.call('PUT', `/projects/${engineProjectId}/script`, { script, style, user });
    await this.call('POST', `/projects/${engineProjectId}/approve`);
    const job = await this.call<{ job_id: string }>('POST', `/projects/${engineProjectId}/run`);
    return { engineProjectId, engineJobId: job.job_id };
  }

  async setImageAccount(userId: string, account: { accountId: string; token: string } | null): Promise<void> {
    const path = `/users/${encodeURIComponent(userId)}/image-account`;
    if (account) await this.call('PUT', path, { account_id: account.accountId, token: account.token });
    else await this.call('DELETE', path);
  }

  async status(engineJobId: string): Promise<EngineStatus> {
    const j = await this.call<{
      state: string;
      stage?: string;
      progress?: number;
      error?: string;
      video_path?: string;
      thumbnail_path?: string;
      duration_s?: number;
    }>('GET', `/jobs/${engineJobId}`);
    return {
      state: STATE_MAP[j.state] ?? RenderJobState.FAILED,
      stage: j.stage ?? j.state,
      progress: j.progress ?? 0,
      error: j.error,
      videoPath: j.video_path,
      thumbnailPath: j.thumbnail_path,
      durationSeconds: j.duration_s,
    };
  }

  async acceptImages(engineProjectId: string) {
    await this.call('POST', `/projects/${engineProjectId}/accept-images`);
  }

  async sceneImages(engineProjectId: string): Promise<EngineSceneImage[]> {
    const r = await this.call<{
      scenes: {
        index: number;
        has_image: boolean;
        version: string | null;
        regenerations: number;
        drawn_locally: boolean;
        regenerating: boolean;
        error: string | null;
      }[];
    }>('GET', `/projects/${engineProjectId}/scenes`);
    return r.scenes.map((s) => ({
      index: s.index,
      hasImage: s.has_image,
      version: s.version,
      regenerations: s.regenerations,
      drawnLocally: s.drawn_locally,
      regenerating: s.regenerating,
      error: s.error,
    }));
  }

  async regenImage(engineProjectId: string, index: number, prompt?: string): Promise<void> {
    await this.call('POST', `/projects/${engineProjectId}/scenes/${index}/regen`, prompt ? { prompt } : {});
  }

  async publishInfo(engineProjectId: string): Promise<EnginePublishInfo> {
    const r = await this.call<{ scenes: { index: number; start_s: number }[]; duration_s: number; music_credit: string | null }>(
      'GET',
      `/projects/${engineProjectId}/publish-info`,
    );
    return { scenes: r.scenes.map((s) => ({ index: s.index, startSeconds: s.start_s })), durationSeconds: r.duration_s, musicCredit: r.music_credit };
  }

  async setThumbnailText(engineProjectId: string, text: string): Promise<void> {
    await this.call('POST', `/projects/${engineProjectId}/thumbnail-text`, { text });
  }

  async setThumbnailPicture(engineProjectId: string, n: number, picture: EngineAudio, text: string): Promise<void> {
    await this.call('PUT', `/projects/${engineProjectId}/thumbnail-picture/${n}?text=${encodeURIComponent(text)}`, undefined, picture, 60_000);
  }

  async removeThumbnailPicture(engineProjectId: string, n: number, text: string): Promise<void> {
    await this.call('DELETE', `/projects/${engineProjectId}/thumbnail-picture/${n}?text=${encodeURIComponent(text)}`);
  }

  async ownThumbnails(engineProjectId: string): Promise<number[]> {
    return (await this.call<{ own: number[] }>('GET', `/projects/${engineProjectId}/thumbnail-pictures`)).own;
  }

  async file(engineProjectId: string, kind: EngineFileKind, n?: number, opts: { width?: number; range?: string } = {}): Promise<Response> {
    const path =
      kind === 'video' || kind === 'captions'
        ? kind
        : kind === 'recording' || kind === 'clone'
          ? `voice/${n}?kind=${kind}`
        : kind === 'thumbnail'
          ? `thumbnail/${n ?? 1}`
          : `scene/${n}${opts.width ? `?w=${opts.width}` : ''}`;
    const headers: Record<string, string> = { 'X-VF-Token': this.token };
    if (opts.range) headers.Range = opts.range;
    try {
      return await fetch(`${this.baseUrl}/projects/${engineProjectId}/files/${path}`, { headers });
    } catch (e) {
      throw new ServiceUnavailableException(`The video engine is not running. (${(e as Error).message})`);
    }
  }
}
