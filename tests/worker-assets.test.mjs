import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MiB = 1024 * 1024;

async function digest(stream) {
  const hash = createHash('sha256');
  for await (const bytes of stream) hash.update(bytes);
  return hash.digest('hex');
}

test('Wrangler staging preserves exact bulk bytes, validators and public paths', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'airwavedb-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ['v1', 'src', 'scripts']) await mkdir(join(root, dir));
  for (const path of ['src/worker.js', 'src/deploy.js', 'scripts/prepare-worker-assets.mjs']) {
    await copyFile(join(ROOT, path), join(root, path));
  }

  const data = Buffer.alloc(25 * MiB + 1, 0x61);
  data.write('["');
  data.write('📻', 8 * MiB - 1); // deliberately split a multi-byte character
  data.write('"]\n', data.length - 3);
  const expected = createHash('sha256').update(data).digest('hex');
  const source = join(root, 'v1');
  await writeFile(join(source, 'index.json'), '{"schemaVersion":1}');
  await writeFile(join(source, 'stations.ndjson'), '{}\n');
  for (const name of ['stations.json', 'streams.ndjson']) await writeFile(join(source, name), data);
  const pack = () => execFileSync(process.execPath, ['scripts/prepare-worker-assets.mjs'], { cwd: root });
  pack();

  const dir = join(root, '.worker-assets', 'files');
  for (const name of await readdir(dir, { recursive: true })) {
    assert((await stat(join(dir, name))).size <= 25 * MiB, name);
  }
  assert.equal(await digest(createReadStream(join(source, 'stations.json'))), expected);
  const manifest = JSON.parse(await readFile(join(root, '.worker-assets', 'manifest.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest).sort(), ['/stations.json', '/streams.ndjson']);
  const parts = manifest['/stations.json'].parts;
  assert(parts.length > 1);

  const { default: worker } = await import(pathToFileURL(join(root, 'src', 'deploy.js')));
  const calls = [];
  const env = { ASSETS: { async fetch(request) {
    const path = new URL(request.url).pathname;
    calls.push(path);
    assert.equal(request.method, 'GET');
    assert.equal(request.headers.get('range'), null);
    assert.equal(request.headers.get('if-none-match'), null);
    const file = join(dir, path);
    if (!(await stat(file).catch(() => null))) return new Response(null, { status: 404 });
    return new Response(Readable.toWeb(createReadStream(file)));
  } } };
  const call = (route, options) => worker.fetch(new Request(`https://api.example.test${route}`, options), env);
  for (const route of ['/v1/stations', '/v1/stations.json', '/v1/streams.ndjson']) {
    calls.length = 0;
    const head = await call(route, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(data.length));
    assert.equal(head.headers.get('access-control-allow-origin'), '*');
    assert.equal(head.headers.get('etag'), `"${expected}"`);
    assert.equal(await head.text(), '');
    const cached = await call(route, { headers: { 'if-none-match': `W/"${expected}"` } });
    assert.equal(cached.status, 304);
    assert.equal(await cached.text(), '');
    assert.deepEqual(calls, []);
    const response = await call(route, { headers: { range: 'bytes=0-', 'if-none-match': '"old"' } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), route.endsWith('.ndjson') ? /x-ndjson/ : /application\/json/);
    assert.equal(await digest(response.body), expected);
    assert.deepEqual(calls, parts);
  }
  const direct = await call('/v1/stations.ndjson');
  assert.equal(direct.headers.get('content-type'), 'application/x-ndjson');
  assert.equal(await direct.text(), '{}\n');
  assert.deepEqual(await (await call('/v1')).json(), { schemaVersion: 1 });
  assert.equal((await call('/v1' + parts[0])).status, 404);

  await rm(join(dir, parts.at(-1)));
  await assert.rejects(digest((await call('/v1/stations')).body), /Missing part/);
  await rm(join(dir, parts[0]));
  const missing = await call('/v1/stations');
  assert.equal(missing.status, 502);
  assert.equal(missing.headers.get('cache-control'), 'no-store');

  // A smaller subsequent build must not retain stale fragments or overrides.
  await writeFile(join(source, 'stations.json'), '[]');
  await writeFile(join(source, 'streams.ndjson'), '{}\n');
  pack();
  assert.deepEqual(await readdir(join(dir, '_parts')), []);
  assert.deepEqual(JSON.parse(await readFile(join(root, '.worker-assets', 'manifest.json'), 'utf8')), {});
});
