import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StylePreset } from './style-preset.entity';
import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { NARRATORS } from '../voice/narrators';
import { StyleCover } from './style-cover.entity';
import { CreatePresetDto, UpdatePresetDto } from './dto/preset.dto';
import { VideoProject } from '../projects/video-project.entity';
import { BUILT_IN_PRESETS, CURRENT_SEED_LOOKS, PREVIOUS_BUILT_IN_LOOKS, PREVIOUS_PRESET_NAMES } from './built-in-presets';

/** A look the video engine knows (engine/brands/<id>.yaml): its music, captions, voice and picture rules. */
export interface BaseStyle {
  id: string;
  description: string;
}

/** The picture types a cover may have, told by the file's first bytes rather than its name. */
export function pictureType(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

@Injectable()
export class PresetsService implements OnModuleInit {
  private readonly logger = new Logger(PresetsService.name);

  constructor(
    @InjectRepository(StylePreset) private readonly repo: Repository<StylePreset>,
    @InjectRepository(StyleCover) private readonly covers: Repository<StyleCover>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectRepository(VideoProject) private readonly projects: Repository<VideoProject>,
  ) {}

  /**
   * Presets added after the first setup are created on start, so an existing database gets them
   * too. A built-in preset still on an earlier built-in look is moved to the current one; a look
   * someone edited is kept.
   */
  async onModuleInit(): Promise<void> {
    for (const preset of BUILT_IN_PRESETS) {
      await this.renameFromOldName(preset.name!);
      const stored = await this.repo.findOne({ where: { name: preset.name } });
      if (!stored) {
        await this.repo.save(this.repo.create(preset));
        this.logger.log(`Added the "${preset.name}" style preset`);
        continue;
      }
      await this.moveToCurrentLook(stored, preset);
    }
    // Sample presets from the seed are not re-created when missing, only moved to their new look.
    for (const [name, look] of Object.entries(CURRENT_SEED_LOOKS)) {
      const stored = await this.repo.findOne({ where: { name } });
      if (stored) await this.moveToCurrentLook(stored, look);
    }
  }

  /** A built-in preset stored under an earlier name takes its current one, keeping its id and projects. */
  private async renameFromOldName(name: string): Promise<void> {
    if (await this.repo.findOne({ where: { name } })) return;
    for (const old of PREVIOUS_PRESET_NAMES[name] ?? []) {
      const stored = await this.repo.findOne({ where: { name: old } });
      if (!stored) continue;
      stored.name = name;
      await this.repo.save(stored);
      this.logger.log(`Renamed the "${old}" style preset to "${name}"`);
      return;
    }
  }

  /** Moves a preset nobody edited from an earlier built-in look to the current one. */
  private async moveToCurrentLook(stored: StylePreset, current: { imageStyle?: string; description?: string }): Promise<void> {
    const old = PREVIOUS_BUILT_IN_LOOKS[stored.name];
    if (!old) return;
    let changed = false;
    if (current.imageStyle && old.imageStyle.includes(stored.imageStyle)) {
      stored.imageStyle = current.imageStyle;
      changed = true;
    }
    if (current.description && stored.description && old.description.includes(stored.description)) {
      stored.description = current.description;
      changed = true;
    }
    if (changed) {
      await this.repo.save(stored);
      this.logger.log(`Updated the "${stored.name}" style preset to the current built-in look`);
    }
  }

  list(includeInactive: boolean): Promise<StylePreset[]> {
    return this.repo.find({ where: includeInactive ? {} : { isActive: true }, order: { name: 'ASC' } });
  }

  async get(id: string, includeInactive = true): Promise<StylePreset> {
    const p = await this.repo.findOne({ where: { id } });
    if (!p || (!includeInactive && !p.isActive)) throw new NotFoundException('Style preset not found.');
    return p;
  }

  /** The base styles the engine has. When its folder cannot be read, the ones the styles already use. */
  async baseStyles(): Promise<BaseStyle[]> {
    const dir = join(this.config.engine.dataDir, 'brands');
    try {
      const ids = (await readdir(dir)).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -5)).sort();
      return await Promise.all(
        ids.map(async (id) => ({ id, description: (await readFile(join(dir, `${id}.yaml`), 'utf8')).match(/^niche:[ \t]*(.+)$/m)?.[1].trim() ?? '' })),
      );
    } catch {
      const used = [...new Set((await this.repo.find()).map((p) => p.brandId))].sort();
      return used.map((id) => ({ id, description: '' }));
    }
  }

  async options() {
    return { bases: await this.baseStyles(), voices: NARRATORS };
  }

  private async assertBase(brandId: string): Promise<void> {
    if (!(await this.baseStyles()).some((b) => b.id === brandId)) throw new BadRequestException('Pick one of the base styles in the list.');
  }

  async cover(id: string): Promise<StyleCover> {
    const c = await this.covers.findOne({ where: { presetId: id } });
    if (!c) throw new NotFoundException('This style has no uploaded cover.');
    return c;
  }

  async setCover(id: string, data: Buffer | undefined): Promise<StylePreset> {
    const p = await this.get(id);
    const mime = data && pictureType(data);
    if (!data || !mime) throw new BadRequestException('Use a JPG, PNG or WebP picture.');
    await this.covers.save({ presetId: id, mime, data });
    p.coverVersion += 1;
    return this.repo.save(p);
  }

  async removeCover(id: string): Promise<StylePreset> {
    const p = await this.get(id);
    await this.covers.delete({ presetId: id });
    p.coverVersion = 0;
    return this.repo.save(p);
  }

  async create(dto: CreatePresetDto): Promise<StylePreset> {
    await this.assertBase(dto.brandId);
    return this.repo.save(this.repo.create(dto));
  }

  async update(id: string, dto: UpdatePresetDto): Promise<StylePreset> {
    const p = await this.get(id);
    if (dto.brandId && dto.brandId !== p.brandId) await this.assertBase(dto.brandId);
    Object.assign(p, Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)));
    return this.repo.save(p);
  }

  async remove(id: string): Promise<StylePreset> {
    const p = await this.get(id);
    if (await this.projects.exist({ where: { presetId: id } })) {
      throw new ConflictException('Projects use this preset. Turn it off instead.');
    }
    await this.repo.remove({ ...p });
    return p;
  }
}
