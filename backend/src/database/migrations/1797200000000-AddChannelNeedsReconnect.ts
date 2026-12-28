import { MigrationInterface, QueryRunner } from 'typeorm';

/** Marks a channel whose Google sign-in has expired or was removed. */
export class AddChannelNeedsReconnect1797200000000 implements MigrationInterface {
  name = 'AddChannelNeedsReconnect1797200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "channels" ADD "needs_reconnect" boolean NOT NULL DEFAULT false`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "channels" DROP COLUMN "needs_reconnect"`);
  }
}
