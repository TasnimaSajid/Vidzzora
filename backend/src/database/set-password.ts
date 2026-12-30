/**
 * Gives an account a new random password and signs it out everywhere:
 *   npm run set-password -- admin@vidzzora.local
 * For the first admin login on a live site, or when somebody forgot theirs.
 */
import 'reflect-metadata';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import dataSource from './data-source';
import { User } from '../users/user.entity';
import { BCRYPT_ROUNDS } from '../users/users.service';

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw new Error('Say whose password to change: npm run set-password -- someone@example.com');
  // The 1 and the a keep it within the app's own password rule.
  const password = `${randomBytes(15).toString('base64url')}1a`;
  await dataSource.initialize();
  const res = await dataSource
    .getRepository(User)
    .update({ email }, { passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS), tokenVersion: () => 'token_version + 1' });
  await dataSource.destroy();
  if (!res.affected) throw new Error(`There is no account with the email ${email}.`);
  console.log(`\nNew password for ${email}:  ${password}\n\nSave it now. It is not shown again.`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
