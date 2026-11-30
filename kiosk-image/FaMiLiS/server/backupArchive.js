import { createReadStream, createWriteStream } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

// Keep the existing JSON archive format, but never retain the full database,
// uploads, or base64 representation in the API process's heap.
async function* archiveContents(pool, uploadsRoot, excludedDirectory, createdAt) {
  yield `{"createdAt":${JSON.stringify(createdAt)},"tables":{`;
  const connection = await pool.getConnection();
  try {
    const [tables] = await connection.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
    let tableSeparator = '';
    for (const table of tables) {
      const name = String(Object.values(table)[0]);
      yield `${tableSeparator}${JSON.stringify(name)}:[`;
      const rows = connection.connection.query(`SELECT * FROM \`${name.replaceAll('`', '``')}\``).stream({ highWaterMark: 16 });
      let rowSeparator = '';
      for await (const row of rows) {
        yield rowSeparator + JSON.stringify(row);
        rowSeparator = ',';
      }
      yield ']';
      tableSeparator = ',';
    }
  } finally { connection.release(); }
  yield '},"uploads":[';
  let separator = '';
  async function* files(folder, prefix = '') {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const absolute = path.join(folder, entry.name);
      if (path.resolve(absolute) === path.resolve(excludedDirectory)) continue;
      const relative = path.posix.join(prefix, entry.name);
      if (entry.isDirectory()) yield* files(absolute, relative);
      else if (entry.isFile()) {
        yield `${separator}{"path":${JSON.stringify(relative)},"data":"`;
        let remainder = Buffer.alloc(0);
        for await (const chunk of createReadStream(absolute, { highWaterMark: 48 * 1024 })) {
          const bytes = remainder.length ? Buffer.concat([remainder, chunk]) : chunk;
          const end = bytes.length - bytes.length % 3;
          yield bytes.subarray(0, end).toString('base64');
          remainder = bytes.subarray(end);
        }
        if (remainder.length) yield remainder.toString('base64');
        yield '"}';
        separator = ',';
      }
    }
  }
  yield* files(uploadsRoot);
  yield ']}';
}

export async function writeBackupArchive({ pool, uploadsRoot, excludedDirectory, outputPath, createdAt }) {
  try {
    await pipeline(Readable.from(archiveContents(pool, uploadsRoot, excludedDirectory, createdAt)), createGzip(), createWriteStream(outputPath, { flags: 'wx', mode: 0o600 }));
  } catch (error) {
    await rm(outputPath, { force: true });
    throw error;
  }
}
