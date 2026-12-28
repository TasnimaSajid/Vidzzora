import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialSchema1795772628594 implements MigrationInterface {
    name = 'InitialSchema1795772628594'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."style_presets_format_enum" AS ENUM('STICKMAN_STORY', 'BOOK_REVIEW', 'STORY', 'TIMELINE', 'EXPLAINER', 'DOCUMENTARY')`);
        await queryRunner.query(`CREATE TYPE "public"."style_presets_aspect_enum" AS ENUM('LANDSCAPE', 'PORTRAIT')`);
        await queryRunner.query(`CREATE TABLE "style_presets" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(80) NOT NULL, "format" "public"."style_presets_format_enum" NOT NULL, "aspect" "public"."style_presets_aspect_enum" NOT NULL DEFAULT 'LANDSCAPE', "brand_id" character varying(60) NOT NULL, "description" text NOT NULL DEFAULT '', "voice_id" character varying(40) NOT NULL DEFAULT 'am_michael', "image_style" text NOT NULL DEFAULT '', "default_minutes" real NOT NULL DEFAULT '1', "is_active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_78acd63ce48c464601e8ee084cc" UNIQUE ("name"), CONSTRAINT "CHK_dfd11bd2eb17b043dfea7e73b3" CHECK ("default_minutes" > 0 AND "default_minutes" <= 30), CONSTRAINT "PK_a2644f42e0af502c611d899371a" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."scenes_motion_enum" AS ENUM('zoom_in', 'zoom_out', 'pan_left', 'pan_right')`);
        await queryRunner.query(`CREATE TYPE "public"."scenes_visual_enum" AS ENUM('ai_image', 'code', 'diagram', 'cover')`);
        await queryRunner.query(`CREATE TABLE "scenes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "index" integer NOT NULL, "section" character varying(40) NOT NULL DEFAULT 'body', "narration" text NOT NULL, "image_prompt" text NOT NULL, "motion" "public"."scenes_motion_enum" NOT NULL DEFAULT 'zoom_in', "visual" "public"."scenes_visual_enum" NOT NULL DEFAULT 'ai_image', "visual_source" text, "timeline_date" character varying(40), "timeline_label" character varying(80), "image_path" character varying(300), "project_id" uuid NOT NULL, CONSTRAINT "uq_scene_project_index" UNIQUE ("project_id", "index"), CONSTRAINT "CHK_5eaae211e78c83a5b5a63225fe" CHECK ("index" >= 1), CONSTRAINT "PK_071fd0f410cbb449feebafd46ac" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."render_jobs_state_enum" AS ENUM('queued', 'running', 'waiting_for_review', 'done', 'failed')`);
        await queryRunner.query(`CREATE TABLE "render_jobs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "state" "public"."render_jobs_state_enum" NOT NULL DEFAULT 'queued', "stage" character varying(30) NOT NULL DEFAULT 'queued', "progress" integer NOT NULL DEFAULT '0', "error" text, "engine_job_id" character varying(80), "project_id" uuid NOT NULL, "started_by_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_96f952009cc54d7f122b0403fd" CHECK ("progress" >= 0 AND "progress" <= 100), CONSTRAINT "PK_aba5c0a21fde0ac72852aab245e" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_40624ecff4dedf89c4cdb77747" ON "render_jobs" ("state") `);
        await queryRunner.query(`CREATE TABLE "schedules" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(80) NOT NULL, "time_of_day" character varying(5) NOT NULL, "timezone" character varying(60) NOT NULL DEFAULT 'UTC', "topics" text array NOT NULL DEFAULT '{}', "next_topic" integer NOT NULL DEFAULT '0', "is_active" boolean NOT NULL DEFAULT true, "last_run_at" TIMESTAMP WITH TIME ZONE, "owner_id" uuid NOT NULL, "channel_id" uuid NOT NULL, "preset_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_7e33fc2ea755a5765e3564e66dd" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."channels_platform_enum" AS ENUM('YOUTUBE')`);
        await queryRunner.query(`CREATE TABLE "channels" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "platform" "public"."channels_platform_enum" NOT NULL DEFAULT 'YOUTUBE', "external_id" character varying(64) NOT NULL, "title" character varying(120) NOT NULL, "encrypted_refresh_token" text, "daily_upload_limit" integer NOT NULL DEFAULT '1', "owner_id" uuid NOT NULL, "connected_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_channel_owner_external" UNIQUE ("owner_id", "platform", "external_id"), CONSTRAINT "PK_bc603823f3f741359c2339389f9" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."publications_status_enum" AS ENUM('SCHEDULED', 'UPLOADING', 'PUBLISHED', 'FAILED', 'CANCELLED')`);
        await queryRunner.query(`CREATE TYPE "public"."publications_visibility_enum" AS ENUM('private', 'unlisted', 'public')`);
        await queryRunner.query(`CREATE TABLE "publications" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "status" "public"."publications_status_enum" NOT NULL DEFAULT 'SCHEDULED', "scheduled_for" TIMESTAMP WITH TIME ZONE NOT NULL, "visibility" "public"."publications_visibility_enum" NOT NULL DEFAULT 'private', "external_video_id" character varying(64), "url" character varying(300), "error" text, "published_at" TIMESTAMP WITH TIME ZONE, "project_id" uuid NOT NULL, "channel_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_2c4e732b044e09139d2f1065fae" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_1f4c58f152f82ad0296ce742d7" ON "publications" ("status") `);
        await queryRunner.query(`CREATE INDEX "IDX_7ee97dc3f4dc2bcbb635420ba5" ON "publications" ("scheduled_for") `);
        await queryRunner.query(`CREATE TYPE "public"."video_projects_aspect_enum" AS ENUM('LANDSCAPE', 'PORTRAIT')`);
        await queryRunner.query(`CREATE TYPE "public"."video_projects_status_enum" AS ENUM('DRAFT', 'SCRIPTED', 'APPROVED', 'RENDERING', 'IMAGES_REVIEW', 'READY', 'PUBLISHED', 'FAILED')`);
        await queryRunner.query(`CREATE TABLE "video_projects" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "title" character varying(120) NOT NULL, "topic" character varying(300) NOT NULL, "aspect" "public"."video_projects_aspect_enum" NOT NULL DEFAULT 'LANDSCAPE', "status" "public"."video_projects_status_enum" NOT NULL DEFAULT 'DRAFT', "target_minutes" real NOT NULL DEFAULT '1', "structure" character varying(60) NOT NULL DEFAULT '', "central_question" text NOT NULL DEFAULT '', "description" text NOT NULL DEFAULT '', "tags" text array NOT NULL DEFAULT '{}', "engine_project_id" character varying(80), "video_path" character varying(300), "thumbnail_path" character varying(300), "duration_seconds" real, "approved_at" TIMESTAMP WITH TIME ZONE, "owner_id" uuid NOT NULL, "preset_id" uuid NOT NULL, "schedule_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_530a29c4e0c8d451021ca61015" CHECK ("target_minutes" > 0 AND "target_minutes" <= 30), CONSTRAINT "PK_c65cf7edd7fd291ac7be1f2ee4b" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_7f77fa724d968f7e2028fd69f2" ON "video_projects" ("status") `);
        await queryRunner.query(`CREATE INDEX "IDX_1ce3394ad6b9bdc410db023403" ON "video_projects" ("owner_id") `);
        await queryRunner.query(`CREATE TYPE "public"."users_role_enum" AS ENUM('ADMIN', 'CREATOR')`);
        await queryRunner.query(`CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(80) NOT NULL, "email" character varying(160) NOT NULL, "password_hash" character varying NOT NULL, "role" "public"."users_role_enum" NOT NULL DEFAULT 'CREATOR', "is_active" boolean NOT NULL DEFAULT true, "token_version" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "audit_logs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "actor_id" uuid, "actor_email" character varying(160) NOT NULL, "action" character varying(60) NOT NULL, "entity_type" character varying(40) NOT NULL, "entity_id" character varying(64) NOT NULL, "details" jsonb NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_1bb179d048bbc581caa3b013439" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_177183f29f438c488b5e8510cd" ON "audit_logs" ("actor_id") `);
        await queryRunner.query(`CREATE INDEX "IDX_cee5459245f652b75eb2759b4c" ON "audit_logs" ("action") `);
        await queryRunner.query(`CREATE INDEX "IDX_ea9ba3dfb39050f831ee3be40d" ON "audit_logs" ("entity_type") `);
        await queryRunner.query(`CREATE INDEX "IDX_2cd10fda8276bb995288acfbfb" ON "audit_logs" ("created_at") `);
        await queryRunner.query(`ALTER TABLE "scenes" ADD CONSTRAINT "FK_57e03679b6541aba1e4d55e20b5" FOREIGN KEY ("project_id") REFERENCES "video_projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "render_jobs" ADD CONSTRAINT "FK_fbd1703b6f83d4d49c0b4396796" FOREIGN KEY ("project_id") REFERENCES "video_projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "schedules" ADD CONSTRAINT "FK_52f3a77ce7fc99ede093968b89d" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "schedules" ADD CONSTRAINT "FK_225cc21e9ee9bf0439384e12b09" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "schedules" ADD CONSTRAINT "FK_b3dfdc6278eb04715c3173cc84f" FOREIGN KEY ("preset_id") REFERENCES "style_presets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "channels" ADD CONSTRAINT "FK_3873ed438575cce703ecff4fc7b" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "publications" ADD CONSTRAINT "FK_567f4f8b27c5c83e3c4acc97a19" FOREIGN KEY ("project_id") REFERENCES "video_projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "publications" ADD CONSTRAINT "FK_a8ed0806e446261476f1bd831bc" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "video_projects" ADD CONSTRAINT "FK_1ce3394ad6b9bdc410db0234030" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "video_projects" ADD CONSTRAINT "FK_3d5d82129e806a2ecca8790258c" FOREIGN KEY ("preset_id") REFERENCES "style_presets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "video_projects" ADD CONSTRAINT "FK_f5671c78b9deb36569898753161" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "audit_logs" ADD CONSTRAINT "FK_177183f29f438c488b5e8510cdb" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "audit_logs" DROP CONSTRAINT "FK_177183f29f438c488b5e8510cdb"`);
        await queryRunner.query(`ALTER TABLE "video_projects" DROP CONSTRAINT "FK_f5671c78b9deb36569898753161"`);
        await queryRunner.query(`ALTER TABLE "video_projects" DROP CONSTRAINT "FK_3d5d82129e806a2ecca8790258c"`);
        await queryRunner.query(`ALTER TABLE "video_projects" DROP CONSTRAINT "FK_1ce3394ad6b9bdc410db0234030"`);
        await queryRunner.query(`ALTER TABLE "publications" DROP CONSTRAINT "FK_a8ed0806e446261476f1bd831bc"`);
        await queryRunner.query(`ALTER TABLE "publications" DROP CONSTRAINT "FK_567f4f8b27c5c83e3c4acc97a19"`);
        await queryRunner.query(`ALTER TABLE "channels" DROP CONSTRAINT "FK_3873ed438575cce703ecff4fc7b"`);
        await queryRunner.query(`ALTER TABLE "schedules" DROP CONSTRAINT "FK_b3dfdc6278eb04715c3173cc84f"`);
        await queryRunner.query(`ALTER TABLE "schedules" DROP CONSTRAINT "FK_225cc21e9ee9bf0439384e12b09"`);
        await queryRunner.query(`ALTER TABLE "schedules" DROP CONSTRAINT "FK_52f3a77ce7fc99ede093968b89d"`);
        await queryRunner.query(`ALTER TABLE "render_jobs" DROP CONSTRAINT "FK_fbd1703b6f83d4d49c0b4396796"`);
        await queryRunner.query(`ALTER TABLE "scenes" DROP CONSTRAINT "FK_57e03679b6541aba1e4d55e20b5"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_2cd10fda8276bb995288acfbfb"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_ea9ba3dfb39050f831ee3be40d"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_cee5459245f652b75eb2759b4c"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_177183f29f438c488b5e8510cd"`);
        await queryRunner.query(`DROP TABLE "audit_logs"`);
        await queryRunner.query(`DROP TABLE "users"`);
        await queryRunner.query(`DROP TYPE "public"."users_role_enum"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_1ce3394ad6b9bdc410db023403"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_7f77fa724d968f7e2028fd69f2"`);
        await queryRunner.query(`DROP TABLE "video_projects"`);
        await queryRunner.query(`DROP TYPE "public"."video_projects_status_enum"`);
        await queryRunner.query(`DROP TYPE "public"."video_projects_aspect_enum"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_7ee97dc3f4dc2bcbb635420ba5"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_1f4c58f152f82ad0296ce742d7"`);
        await queryRunner.query(`DROP TABLE "publications"`);
        await queryRunner.query(`DROP TYPE "public"."publications_visibility_enum"`);
        await queryRunner.query(`DROP TYPE "public"."publications_status_enum"`);
        await queryRunner.query(`DROP TABLE "channels"`);
        await queryRunner.query(`DROP TYPE "public"."channels_platform_enum"`);
        await queryRunner.query(`DROP TABLE "schedules"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_40624ecff4dedf89c4cdb77747"`);
        await queryRunner.query(`DROP TABLE "render_jobs"`);
        await queryRunner.query(`DROP TYPE "public"."render_jobs_state_enum"`);
        await queryRunner.query(`DROP TABLE "scenes"`);
        await queryRunner.query(`DROP TYPE "public"."scenes_visual_enum"`);
        await queryRunner.query(`DROP TYPE "public"."scenes_motion_enum"`);
        await queryRunner.query(`DROP TABLE "style_presets"`);
        await queryRunner.query(`DROP TYPE "public"."style_presets_aspect_enum"`);
        await queryRunner.query(`DROP TYPE "public"."style_presets_format_enum"`);
    }

}
