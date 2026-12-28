import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Vidzzora copies the user's own voice itself, so ElevenLabs accounts are gone. The saved keys are
 * deleted with their table. The voices stay on the users' ElevenLabs accounts.
 */
export class OwnVoiceCloning1798100000000 implements MigrationInterface {
  name = 'OwnVoiceCloning1798100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "voice_settings"`);
    await queryRunner.query(`UPDATE "video_projects" SET "voice_mode" = 'CLONE' WHERE "voice_mode" = 'SERVICE'`);
    await queryRunner.query(`
      CREATE TABLE "cloned_voices" (
        "user_id" uuid NOT NULL,
        "voice_id" uuid NOT NULL,
        "name" character varying(60) NOT NULL,
        "seconds" real NOT NULL,
        "consented_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_cloned_voices_user" PRIMARY KEY ("user_id"),
        CONSTRAINT "FK_cloned_voices_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "cloned_voices"`);
    await queryRunner.query(`UPDATE "video_projects" SET "voice_mode" = 'SERVICE' WHERE "voice_mode" = 'CLONE'`);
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
}
