import { MigrationInterface, QueryRunner } from "typeorm";

export class AddSceneTitle1797000000000 implements MigrationInterface {
    name = 'AddSceneTitle1797000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "scenes" ADD "title" character varying(60)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "scenes" DROP COLUMN "title"`);
    }
}
