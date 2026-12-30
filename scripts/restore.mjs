// Puts a backup back: node scripts/restore.mjs backups/vidzzora-2026-12-24-10-00.dump
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { note, say } from './common.mjs';
import { backup, restore } from './database.mjs';

const stop = (msg) => {
  console.error(`\nSTOPPED: ${msg}\n`);
  process.exit(1);
};
const file = process.argv[2];
if (!file || !existsSync(file)) stop('Say which backup to use, for example: node scripts/restore.mjs backups/vidzzora-2026-12-24-10-00.dump');
const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = await rl.question(`\nThis replaces everything in the database with ${file}.\nClose Vidzzora first. Type restore to go on: `);
rl.close();
if (answer.trim().toLowerCase() !== 'restore') stop('Nothing was changed.');
say('Saving the database as it is now');
const before = backup('-before-restore');
if (!before) stop('The database could not be copied first, so nothing was changed. Is PostgreSQL (or Docker Desktop) running?');
note(`Saved ${before}`);
say('Putting the backup back');
if (!restore(file)) stop('The backup could not be put back. The database is as it was.');
note('Done. Start Vidzzora again.');
