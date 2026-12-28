import { MigrationInterface, QueryRunner } from 'typeorm';

/** The user's own voice: their own voice service account, or their own recordings per video. */
export class AddVoiceOptions1797100000000 implements MigrationInterface {
  name = 'AddVoiceOptions1797100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "video_projects" ADD "voice_mode" character varying(16) NOT NULL DEFAULT 'COMPUTER'`);
    await queryRunner.query(`ALTER TABLE "video_projects" ADD "narrator_voice" character varying(40)`);
    await queryRunner.query(`
      CREATE TABLE "voice_settings" (
        "user_id" uuid NOT NULL,
        "provider" character varying(20) NOT NULL DEFAULT 'elevenlabs',
        "encrypted_key" text NOT NULL,
        "key_last4" character varying(8) NOT NULL,
        "voice_id" character varying(64),
        "voice_name" character varying(100),
        "cloned_at" TIMESTAMP WITH TIME ZONE,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_voice_settings_user" PRIMARY KEY ("user_id"),
        CONSTRAINT "FK_voice_settings_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "voice_settings"`);
    await queryRunner.query(`ALTER TABLE "video_projects" DROP COLUMN "narrator_voice"`);
    await queryRunner.query(`ALTER TABLE "video_projects" DROP COLUMN "voice_mode"`);
  }
}
