import { it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { openDb, tx } from '../src/db/db.js';
import { MIGRATIONS } from '../src/db/schema.js';

it('creates the schema at the latest version', () => {
  const db = openDb(':memory:');
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r: any) => r.name);
  expect(names).toEqual(expect.arrayContaining(['compaction','prompt','quota_snapshot','session','source_file','step','step_file','usage']));
});
it('migrates forward and keeps existing rows', async () => {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'ad-')), 'i.db');
  const v1 = ['CREATE TABLE t(a INTEGER);'];
  const db1 = openDb(file, v1);
  db1.exec('INSERT INTO t VALUES (7)');
  db1.close();
  const db2 = openDb(file, [...v1, 'ALTER TABLE t ADD COLUMN b TEXT;']);
  expect(db2.prepare('SELECT a, b FROM t').all()).toEqual([{ a: 7, b: null }]);
  expect(db2.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 });
  db2.close();
});
it('rolls back a failed transaction', () => {
  const db = openDb(':memory:', ['CREATE TABLE t(a INTEGER);']);
  expect(() => tx(db, () => { db.exec('INSERT INTO t VALUES (1)'); throw new Error('boom'); })).toThrow('boom');
  expect(db.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 0 });
});
