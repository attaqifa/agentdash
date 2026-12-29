import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ARCHIVE_SCHEMA, MIGRATIONS } from './schema.js';

const sqlite = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export type Db = DatabaseSync;

/**
 * Opens (or creates) the index and runs every pending migration. The copies of the logs are in a file
 * of their own beside it, attached as `archive`, so the index stays small and can be built anew without them.
 */
export function openDb(file: string, migrations: string[] = MIGRATIONS): Db {
  const db = new sqlite.DatabaseSync(file);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode=WAL');
  db.exec('PRAGMA foreign_keys=ON');
  db.exec('PRAGMA busy_timeout=5000');
  db.prepare('ATTACH ? AS archive').run(file === ':memory:' ? file : path.join(path.dirname(file), 'archive.db'));
  if (file !== ':memory:') db.exec('PRAGMA archive.journal_mode=WAL');
  db.exec(ARCHIVE_SCHEMA);
  const current = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  for (let v = current; v < migrations.length; v++) {
    tx(db, () => {
      db.exec(migrations[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return db;
}

/** Runs fn inside BEGIN/COMMIT, rolling back and rethrowing on error. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
