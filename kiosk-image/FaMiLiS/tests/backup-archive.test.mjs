import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { writeBackupArchive } from '../server/backupArchive.js';

test('streamed backup preserves JSON, database rows and file bytes; excludes older archives', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'familis-backup-'));
  const backups = path.join(root, 'backups');
  const outputPath = path.join(backups, 'new.partial');
  let released = false;
  try {
    await mkdir(backups);
    await writeFile(path.join(backups, 'old.gz'), 'must not be included');
    const bytes = Buffer.alloc(98_309, 193);
    await writeFile(path.join(root, 'frame.jpg'), bytes);
    const pool = { getConnection: async () => ({
      query: async () => [[{ name: 'sessions' }]],
      connection: { query: () => ({ stream: () => Readable.from([{ id: 1, label: '"test"' }, { id: 2 }]) }) },
      release: () => { released = true; },
    }) };
    await writeBackupArchive({ pool, uploadsRoot: root, excludedDirectory: backups, outputPath, createdAt: 'now' });
    const archive = JSON.parse(gunzipSync(await readFile(outputPath)));
    assert.deepEqual(archive.tables.sessions, [{ id: 1, label: '"test"' }, { id: 2 }]);
    assert.equal(archive.uploads.length, 1);
    assert.deepEqual(Buffer.from(archive.uploads[0].data, 'base64'), bytes);
    assert.equal(released, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('failed database export releases connection and removes incomplete archive', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'familis-backup-'));
  let released = false;
  const outputPath = path.join(root, 'bad.partial');
  try {
    const pool = { getConnection: async () => ({ query: async () => { throw new Error('database unavailable'); }, release: () => { released = true; } }) };
    await assert.rejects(writeBackupArchive({ pool, uploadsRoot: root, excludedDirectory: root, outputPath, createdAt: 'now' }), /database unavailable/);
    assert.equal(released, true);
    await assert.rejects(stat(outputPath), { code: 'ENOENT' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
