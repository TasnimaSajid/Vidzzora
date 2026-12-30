/**
 * Makes one account the only admin of the site, with a password its owner chose:
 *   echo "THE PASSWORD" | node dist/database/sole-admin.js you@gmail.com "Your Name"
 * On the server, deploy/admin.sh asks for both. Safe to run again, also to change the password.
 * Every other admin becomes a blocked creator, and the sample accounts (@vidzzora.local) are blocked.
 */
import 'reflect-metadata';
import * as bcrypt from 'bcrypt';
import { readFileSync } from 'fs';
import { Not } from 'typeorm';
import dataSource from './data-source';
import { AuditLog } from '../audit/audit-log.entity';
import { Role } from '../common/enums';
import { Plan } from '../plans/plan.entity';
import { User } from '../users/user.entity';
import { BCRYPT_ROUNDS } from '../users/users.service';

async function main() {
  const email = process.argv[2]?.trim().toLowerCase() ?? '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Say which email becomes the only admin.');
  if (email.endsWith('@vidzzora.local')) throw new Error('That is a sample account. Use your own email.');
  const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  // bcrypt reads the first 72 bytes only, so a longer password would be weaker than it looks.
  if (password.length < 12 || Buffer.byteLength(password) > 72) throw new Error('The password must have 12 to 72 characters.');
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error('The password must contain at least one letter and one number.');

  await dataSource.initialize();
  try {
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const closed = await dataSource.transaction(async (m) => {
      const found = await m.findOneBy(User, { email });
      const access = { role: Role.ADMIN, isActive: true, passwordHash };
      let id = found?.id;
      if (found) {
        await m.update(User, found.id, { ...access, emailConfirmedAt: found.emailConfirmedAt ?? new Date(), tokenVersion: () => 'token_version + 1' });
      } else {
        const planId = (await m.findOneByOrFail(Plan, { isDefault: true })).id;
        const name = process.argv[3]?.trim() || 'Admin';
        id = (await m.save(m.create(User, { ...access, name, email, planId, emailConfirmedAt: new Date() }))).id;
      }
      const others = await m.findBy(User, { id: Not(id!) });
      const out = others.filter((u) => u.role === Role.ADMIN || u.email.endsWith('@vidzzora.local'));
      // A higher token version ends their open sessions.
      for (const u of out) await m.update(User, u.id, { role: Role.CREATOR, isActive: false, tokenVersion: () => 'token_version + 1' });
      const details = { closed: out.map((u) => u.email) };
      await m.save(m.create(AuditLog, { actorId: id, actorEmail: email, action: 'SOLE_ADMIN_SET', entityType: 'User', entityId: id, details }));
      return details.closed;
    });
    console.log(`\n${email} is now the only admin.`);
    if (closed.length) console.log(`Can no longer sign in: ${closed.join(', ')}`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
