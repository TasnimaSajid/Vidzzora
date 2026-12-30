// Saves a copy of the database now: node scripts/backup.mjs   (start.bat also does this once a day)
import { note, say } from './common.mjs';
import { backup } from './database.mjs';

say('Backing up the database');
const file = backup();
if (!file) {
  console.error('\nSTOPPED: The database could not be copied. Is PostgreSQL (or Docker Desktop) running?\n');
  process.exit(1);
}
note(`Saved ${file}`);
note('It holds accounts, scripts and settings. Videos and pictures are in engine/data and are not copied.');
