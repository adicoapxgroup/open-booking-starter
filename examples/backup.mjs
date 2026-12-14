import { linkSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [source, destination, ...extra] = process.argv.slice(2);
if (!source || !destination || extra.length) {
  console.error('Usage: node examples/backup.mjs SOURCE.sqlite NEW-BACKUP.sqlite');
  process.exitCode = 2;
} else {
  let temporary;
  let database;
  try {
    process.umask(0o077);
    const target = resolve(destination);
    temporary = mkdtempSync(join(dirname(target), '.booking-backup-'));
    const snapshot = join(temporary, 'snapshot.sqlite');
    database = new DatabaseSync(resolve(source), { readOnly: true });
    database.exec('PRAGMA busy_timeout = 5000');
    database.prepare('VACUUM INTO ?').run(snapshot);
    linkSync(snapshot, target);
    console.log('Backup created.');
  } catch (error) {
    console.error(`Backup failed: ${error.code ?? 'unknown error'}`);
    process.exitCode = 1;
  } finally {
    database?.close();
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}
