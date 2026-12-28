import { MigrationInterface, QueryRunner } from 'typeorm';

/** The title and thumbnail words a video goes to YouTube with, and who wrote them. */
export class AddYoutubeDetails1797400000000 implements MigrationInterface {
  name = 'AddYoutubeDetails1797400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "video_projects" ADD "youtube_title" character varying(100) NOT NULL DEFAULT ''`);
    await queryRunner.query(`ALTER TABLE "video_projects" ADD "thumbnail_text" character varying(40) NOT NULL DEFAULT ''`);
    await queryRunner.query(`ALTER TABLE "video_projects" ADD "details_state" character varying(10) NOT NULL DEFAULT ''`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "video_projects" DROP COLUMN "details_state"`);
    await queryRunner.query(`ALTER TABLE "video_projects" DROP COLUMN "thumbnail_text"`);
    await queryRunner.query(`ALTER TABLE "video_projects" DROP COLUMN "youtube_title"`);
  }
}
