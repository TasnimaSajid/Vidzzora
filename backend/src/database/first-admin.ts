/**
 * Prepares the database of a live site: the styles and one admin account with a random password.
 *   node dist/database/first-admin.js you@example.com "Your Name"
 * It makes no sample accounts. When an admin exists already, it changes nothing.
 */
import 'reflect-metadata';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import dataSource from './data-source';
import { Role } from '../common/enums';
import { Plan } from '../plans/plan.entity';
import { STARTER_PRESETS } from '../presets/starter-presets';
import { StylePreset } from '../presets/style-preset.entity';
import { User } from '../users/user.entity';
import { BCRYPT_ROUNDS } from '../users/users.service';

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email?.includes('@')) throw new Error('Say which email the admin uses: node dist/database/first-admin.js you@example.com');
  await dataSource.initialize();
  try {
    await dataSource.runMigrations();
    const m = dataSource.manager;
    if (await m.exists(User, { where: { role: Role.ADMIN } })) {
      console.log('There is an admin account already. Nothing was changed.');
      return;
    }
    if (await m.exists(User, { where: { email } })) throw new Error(`${email} already has a creator account. Use another email for the admin.`);
    for (const preset of STARTER_PRESETS) {
      if (!(await m.exists(StylePreset, { where: { name: preset.name } }))) await m.save(m.create(StylePreset, preset));
    }
    // The 1 and the a keep it within the app's own password rule.
    const password = `${randomBytes(15).toString('base64url')}1a`;
    await m.save(
      m.create(User, {
        name: process.argv[3]?.trim() || 'Admin',
        email,
        passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
        role: Role.ADMIN,
        planId: (await m.findOneByOrFail(Plan, { isDefault: true })).id,
        emailConfirmedAt: new Date(),
      }),
    );
    console.log(`\nAdmin account:  ${email}\nPassword:       ${password}\n\nSave it now. It is not shown again.`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
