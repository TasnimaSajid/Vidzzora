import { MigrationInterface, QueryRunner } from 'typeorm';

/** The owner's panel: plans, product settings, cover pictures for styles and test videos. Existing users go on Free. */
export class AddOwnerPanel1797600000000 implements MigrationInterface {
  name = 'AddOwnerPanel1797600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "plans" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying(60) NOT NULL,
        "description" character varying(300) NOT NULL DEFAULT '',
        "price_cents" integer NOT NULL DEFAULT 0,
        "currency" character varying(3) NOT NULL DEFAULT 'USD',
        "interval" character varying(5) NOT NULL DEFAULT 'month',
        "videos_per_month" integer,
        "images_per_day" integer,
        "preset_ids" uuid array,
        "is_active" boolean NOT NULL DEFAULT true,
        "is_default" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_plans" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_plans_name" UNIQUE ("name"),
        CONSTRAINT "CHK_plans_price" CHECK ("price_cents" >= 0)
      )`);
    await queryRunner.query(`INSERT INTO "plans" ("name", "description", "is_default") VALUES ('Free', 'Everything in Vidzzora, free while it is new.', true)`);
    await queryRunner.query(`ALTER TABLE "users" ADD "plan_id" uuid`);
    await queryRunner.query(`ALTER TABLE "users" ADD CONSTRAINT "FK_users_plan" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT`);
    await queryRunner.query(`UPDATE "users" SET "plan_id" = (SELECT "id" FROM "plans" WHERE "is_default")`);
    await queryRunner.query(`
      CREATE TABLE "app_settings" (
        "id" integer NOT NULL,
        "daily_images_per_user" integer,
        "signups_open" boolean NOT NULL DEFAULT true,
        "announcement" character varying(300) NOT NULL DEFAULT '',
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_app_settings" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(`INSERT INTO "app_settings" ("id") VALUES (1)`);
    await queryRunner.query(`ALTER TABLE "style_presets" ADD "cover_version" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`
      CREATE TABLE "style_covers" (
        "preset_id" uuid NOT NULL,
        "mime" character varying(20) NOT NULL,
        "data" bytea NOT NULL,
        CONSTRAINT "PK_style_covers" PRIMARY KEY ("preset_id"),
        CONSTRAINT "FK_style_covers_preset" FOREIGN KEY ("preset_id") REFERENCES "style_presets"("id") ON DELETE CASCADE
      )`);
    await queryRunner.query(`ALTER TABLE "video_projects" ADD "is_test" boolean NOT NULL DEFAULT false`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "video_projects" DROP COLUMN "is_test"`);
    await queryRunner.query(`DROP TABLE "style_covers"`);
    await queryRunner.query(`ALTER TABLE "style_presets" DROP COLUMN "cover_version"`);
    await queryRunner.query(`DROP TABLE "app_settings"`);
    await queryRunner.query(`ALTER TABLE "users" DROP CONSTRAINT "FK_users_plan"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "plan_id"`);
    await queryRunner.query(`DROP TABLE "plans"`);
  }
}
