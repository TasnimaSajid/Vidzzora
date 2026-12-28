import { MigrationInterface, QueryRunner } from 'typeorm';

/** Why YouTube did not take a video's thumbnail, so the owner can see it and send it again. */
export class AddThumbnailError1797900000000 implements MigrationInterface {
  name = 'AddThumbnailError1797900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "publications" ADD "thumbnail_error" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "publications" DROP COLUMN "thumbnail_error"`);
  }
}
