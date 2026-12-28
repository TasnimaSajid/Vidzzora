import { MigrationInterface, QueryRunner } from 'typeorm';

/** A schedule's own length, who can watch its videos, and whether they post without a review. Schedules made earlier keep asking. */
export class AddScheduleSettings1798000000000 implements MigrationInterface {
  name = 'AddScheduleSettings1798000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "schedules"
        ADD "target_minutes" real,
        ADD "visibility" character varying(10) NOT NULL DEFAULT 'private',
        ADD "auto_post" boolean NOT NULL DEFAULT false`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "schedules" DROP COLUMN "auto_post", DROP COLUMN "visibility", DROP COLUMN "target_minutes"`);
  }
}
