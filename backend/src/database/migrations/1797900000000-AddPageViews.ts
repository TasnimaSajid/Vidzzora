import { MigrationInterface, QueryRunner } from 'typeorm';

/** Anonymous visit counts per page and day. */
export class AddPageViews1797900000000 implements MigrationInterface {
  name = 'AddPageViews1797900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "page_views" (
        "day" date NOT NULL,
        "page" character varying(60) NOT NULL,
        "views" integer NOT NULL DEFAULT 0,
        "measured" integer NOT NULL DEFAULT 0,
        "slow" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_page_views" PRIMARY KEY ("day", "page")
      )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "page_views"`);
  }
}
