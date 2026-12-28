import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Confirmed email addresses, and the list of video folders the engine still has to delete.
 * Accounts that exist already count as confirmed, so nobody is locked out.
 */
export class AddEmailAndCleanup1797700000000 implements MigrationInterface {
  name = 'AddEmailAndCleanup1797700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD "email_confirmed_at" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`UPDATE "users" SET "email_confirmed_at" = now()`);
    await queryRunner.query(`
      CREATE TABLE "engine_cleanups" (
        "engine_project_id" character varying(100) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_engine_cleanups" PRIMARY KEY ("engine_project_id")
      )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "engine_cleanups"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "email_confirmed_at"`);
  }
}
