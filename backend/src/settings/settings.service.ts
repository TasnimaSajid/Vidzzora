import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Repository } from 'typeorm';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { AppSettings } from './app-settings.entity';

export class UpdateSettingsDto {
  /** 0 means no limit. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000) dailyImagesPerUser?: number;
  @IsOptional() @IsBoolean() signupsOpen?: boolean;
  @IsOptional() @IsString() @MaxLength(300) announcement?: string;
}

export interface SettingsView {
  /** Null means no limit. */
  dailyImagesPerUser: number | null;
  signupsOpen: boolean;
  announcement: string;
}

@Injectable()
export class SettingsService {
  constructor(
    @InjectRepository(AppSettings) private readonly repo: Repository<AppSettings>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async view(): Promise<SettingsView> {
    const s = await this.repo.findOne({ where: { id: 1 } });
    const own = s?.dailyImagesPerUser ?? null;
    return {
      dailyImagesPerUser: own === null ? this.config.dailyImagesPerUser : own || null,
      signupsOpen: s?.signupsOpen ?? true,
      announcement: s?.announcement ?? '',
    };
  }

  async dailyImagesPerUser(): Promise<number | null> {
    return (await this.view()).dailyImagesPerUser;
  }

  async update(dto: UpdateSettingsDto): Promise<SettingsView> {
    const changes = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
    if (dto.announcement !== undefined) changes.announcement = dto.announcement.trim();
    await this.repo.save({ id: 1, ...changes });
    return this.view();
  }
}
