import { MigrationInterface, QueryRunner } from 'typeorm';

/** Videos from a daily schedule are made without anyone pressing buttons. Projects made earlier keep waiting for their owner. */
export class AddAutopilot1797500000000 implements MigrationInterface {
  name = 'AddAutopilot1797500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "video_projects"
        ADD "auto_state" character varying(10) NOT NULL DEFAULT '',
        ADD "auto_tries" integer NOT NULL DEFAULT 0,
        ADD "auto_next_at" TIMESTAMP WITH TIME ZONE,
        ADD "auto_note" text`);
    await queryRunner.query(`CREATE INDEX "IDX_video_projects_auto_running" ON "video_projects" ("auto_state") WHERE "auto_state" = 'running'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_video_projects_auto_running"`);
    await queryRunner.query(`
      ALTER TABLE "video_projects"
        DROP COLUMN "auto_note",
        DROP COLUMN "auto_next_at",
        DROP COLUMN "auto_tries",
        DROP COLUMN "auto_state"`);
  }
}
