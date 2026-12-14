#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep the GitHub distributions intact. Only Wrangler's ignored staging
// directory has to respect Workers Static Assets' 25 MiB per-file limit.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const INPUT = join(ROOT, 'v1');
const STAGE = join(ROOT, '.worker-assets');
const FILES = join(STAGE, 'files');
const LIMIT = 25 * 1024 * 1024;
const PART_SIZE = 8 * 1024 * 1024;
const manifest = {};

const entries = (await readdir(INPUT, { recursive: true })).sort();
if (!entries.includes('index.json')) throw new Error('Missing generated v1/index.json');
await rm(STAGE, { recursive: true, force: true });
await mkdir(join(FILES, '_parts'), { recursive: true });

for (const name of entries) {
  const source = join(INPUT, name);
  const info = await lstat(source);
  if (info.isDirectory()) continue;
  if (!info.isFile() || !/\.(?:json|ndjson)$/.test(name)) throw new Error(`Unexpected asset: ${name}`);
  if (info.size <= LIMIT) {
    const destination = join(FILES, name);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(source, destination);
    continue;
  }

  // Parts are binary, not standalone JSON. A UTF-8 sequence may span two
  // parts; neither the packager nor the Worker decodes or reserializes them.
  const hash = createHash('sha256');
  const parts = [];
  let size = 0;
  for await (const chunk of createReadStream(source, { highWaterMark: PART_SIZE })) {
    const digest = createHash('sha256').update(chunk).digest('hex');
    await writeFile(join(FILES, '_parts', `${digest}.bin`), chunk);
    parts.push(`/_parts/${digest}.bin`);
    size += chunk.length;
    hash.update(chunk);
  }
  if (size !== info.size) throw new Error(`Asset changed while packaging: ${name}`);
  const path = '/' + name.split(sep).join('/');
  manifest[path] = { parts, size, etag: `"${hash.digest('hex')}"` };
  console.log(`${path}: ${size} bytes in ${parts.length} parts`);
}

// Bundle the manifest with the Worker, outside its public assets directory.
await writeFile(join(STAGE, 'manifest.json'), JSON.stringify(manifest) + '\n');
