import { MigrationInterface, QueryRunner } from 'typeorm';

/** A schedule's videos are made the day before they post, and post only once their owner has approved them. */
export class AddPostReview1797800000000 implements MigrationInterface {
  name = 'AddPostReview1797800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "video_projects" ADD "post_at" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "schedules" ADD "last_slot_at" TIMESTAMP WITH TIME ZONE`);
    // Days that already have a video, booked or still being made, do not get a second one.
    await queryRunner.query(`
      UPDATE "schedules" s SET "last_slot_at" = COALESCE(
        (SELECT MAX(pub."scheduled_for") FROM "publications" pub JOIN "video_projects" p ON p."id" = pub."project_id"
          WHERE p."schedule_id" = s."id" AND pub."status" <> 'CANCELLED'),
        (SELECT s."last_run_at" + interval '1 day' FROM "video_projects" p
          WHERE p."schedule_id" = s."id" AND p."auto_state" = 'running' LIMIT 1))`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "schedules" DROP COLUMN "last_slot_at"`);
    await queryRunner.query(`ALTER TABLE "video_projects" DROP COLUMN "post_at"`);
  }
}
