import { MigrationInterface, QueryRunner } from 'typeorm';

/** Users' own Cloudflare accounts, for making pictures on their own allowance. */
export class AddImageAccounts1797300000000 implements MigrationInterface {
  name = 'AddImageAccounts1797300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "image_accounts" (
        "user_id" uuid NOT NULL,
        "method" character varying(10) NOT NULL,
        "account_id" character varying(32) NOT NULL,
        "account_name" character varying(120) NOT NULL,
        "encrypted_secret" text NOT NULL,
        "needs_reconnect" boolean NOT NULL DEFAULT false,
        "connected_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_image_accounts_user" PRIMARY KEY ("user_id"),
        CONSTRAINT "FK_image_accounts_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "image_accounts"`);
  }
}
