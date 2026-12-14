import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FETCH_MOCK = join(ROOT, 'tests', 'support', 'offline-fetch.mjs');
const GENERATED_AT = '2026-12-03T00:31:57.700Z';
const DANCE_ID = 'awb_12f4d75fe91165f196d0';
const RETRO_ID = 'awb_79a9e8272fa6b4410b75';
const BAD_DE_ID = 'aws_65751b495ceee88b5ad2';
const BAD_HU_ID = 'aws_c317586e6559079435ff';

function makeStation(id, country, name, languages) {
  return {
    id, country, name, languages, subdivision: null, categories: ['electronic'],
    tags: ['electronic'], homepage: null, favicon: null, type: null,
    sourceCount: 1, updatedAt: GENERATED_AT,
  };
}

function makeStream(station, index, overrides = {}) {
  const suffix = createHash('sha256').update(`${station.id}/${index}`).digest('hex').slice(0, 20);
  return {
    id: `aws_${suffix}`, stationId: station.id, name: station.name,
    country: station.country, url: `https://example.test/${station.id}/${index}.mp3`,
    codec: 'mp3', bitrate: 128, protocol: 'https', hls: false,
    sources: ['radio-browser'], sourceIds: [`fixture-${suffix}`],
    lastCheckOk: true, lastCheckedAt: GENERATED_AT, ...overrides,
  };
}

// This is a downstream contract fixture, not a replacement for testing the
// database generator. Its broken form reproduces the six production errors;
// its canonical form specifies the input contract that database must produce.
function responses(databaseSha, streamsSha, {
  broken = false, mismatchedSnapshot = false,
  databaseTime = GENERATED_AT, streamsTime = '2026-12-03T02:34:00.000Z',
} = {}) {
  const stations = [
    makeStation('awb_aaaaaaaaaaaaaaaaaaaa', 'DE', 'German control', ['de']),
    makeStation('awb_bbbbbbbbbbbbbbbbbbbb', 'HU', 'Hungarian control', ['hu']),
    makeStation(DANCE_ID, 'ZZ', 'Dance Wave!', ['de']),
    makeStation(RETRO_ID, 'ZZ', 'Dance Wave Retro!', ['hu']),
  ];
  const streams = stations.flatMap((station) => {
    const count = station.id === DANCE_ID ? 3 : station.id === RETRO_ID ? 6 : 1;
    return Array.from({ length: count }, (_, index) => {
      const overrides = {};
      if (index === 0 && station.id === DANCE_ID) {
        overrides.id = BAD_DE_ID;
        if (broken) overrides.country = 'DE';
      }
      if (index === 0 && station.id === RETRO_ID) {
        overrides.id = BAD_HU_ID;
        overrides.sources = ['verified-radio-streams'];
        overrides.sourceIds = ['HU:dance-wave-retro'];
        if (broken) overrides.country = 'HU';
      }
      return makeStream(station, index, overrides);
    });
  });
  const countries = ['DE', 'HU', 'ZZ'].map((code) => ({
    code, stationCount: stations.filter((item) => item.country === code).length,
  }));
  const db = `https://raw.githubusercontent.com/AirwaveDB/database/${databaseSha}/data`;
  const st = `https://raw.githubusercontent.com/AirwaveDB/streams/${streamsSha}/data`;
  const result = {
    [`${db}/index.json`]: {
      schemaVersion: 1, generatedAt: databaseTime, stationCount: stations.length, countries,
    },
    [`${st}/index.json`]: {
      schemaVersion: 1, generatedAt: streamsTime,
      databaseGeneratedAt: mismatchedSnapshot ? '2026-12-02T00:00:00.000Z' : databaseTime,
      streamCount: streams.length, idStrategy: 'source-provenance-v1',
      countries: countries.map(({ code }) => ({ code, streamCount: streams.filter((item) => item.country === code).length })),
    },
    [`${db}/countries.json`]: countries,
    [`${db}/languages.json`]: ['de', 'hu'].map((code) => ({ code, stationCount: 2 })),
    [`${db}/categories.json`]: [{ id: 'electronic', stationCount: 4 }],
    [`${db}/language_aliases.json`]: [
      { alias: 'deu', code: 'de' }, { alias: 'ger', code: 'de' }, { alias: 'hun', code: 'hu' },
    ],
  };
  for (const { code } of countries) {
    result[`${db}/stations/${code}.json`] = stations.filter((item) => item.country === code);
    result[`${st}/streams/${code}.json`] = streams.filter((item) => item.country === code);
  }
  return { result, stations, streams };
}

async function fixture(t, options) {
  const root = await mkdtemp(join(tmpdir(), 'airwavedb-api-country-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'scripts'));
  for (const name of ['build.mjs', 'build-language-aliases.mjs', 'validate.mjs', 'validate-language-aliases.mjs']) {
    await copyFile(join(ROOT, 'scripts', name), join(root, 'scripts', name));
  }
  // Exercise the real git ls-remote command against isolated, file-only repos.
  // No HTTP ref lookup (including the formerly rate-limited REST API) is mocked.
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty.gitconfig'),
    GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.${pathToFileURL(root).href}/.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://github.com/AirwaveDB/',
  };
  const git = (...args) => execFileSync('git', args, { env, cwd: root, encoding: 'utf8' }).trim();
  function source(repo) {
    git('init', '-q', '--initial-branch=main', '--object-format=sha1', repo);
    git('-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test',
      'commit', '-q', '--allow-empty', '-m', repo);
    return git('-C', repo, 'rev-parse', 'HEAD');
  }
  const databaseSha = source('database.git');
  const streamsSha = source('streams.git');
  const data = responses(databaseSha, streamsSha, options);
  const responsePath = join(root, 'responses.json');
  await writeFile(responsePath, JSON.stringify(data.result));
  const run = (script) => spawnSync(process.execPath, ['--import', FETCH_MOCK, join(root, 'scripts', script)], {
    cwd: root, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024,
    env: { ...env, AIRWAVEDB_TEST_RESPONSES: responsePath },
  });
  const read = async (name) => JSON.parse(await readFile(join(root, 'v1', name), 'utf8'));
  return { root, ...data, run, read, git, databaseSha, streamsSha };
}

function success(result) {
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('mixed source countries reproduce the six failures without weakening validation', async (t) => {
  const f = await fixture(t, { broken: true });
  success(f.run('build.mjs'));
  success(f.run('build-language-aliases.mjs'));
  const validation = f.run('validate.mjs');
  assert.equal(validation.status, 1);
  assert.deepEqual(validation.stderr.split('\n').filter((line) => line.startsWith('ERROR ')).sort(), [
    `ERROR stream ${BAD_DE_ID} country DE != station country ZZ`,
    `ERROR stream ${BAD_HU_ID} country HU != station country ZZ`,
    `ERROR country ZZ: station ${DANCE_ID} has 2 streams, expected 3`,
    `ERROR country ZZ: station ${RETRO_ID} has 5 streams, expected 6`,
    `ERROR 12.json: station ${DANCE_ID} has 2 streams, expected 3`,
    `ERROR 79.json: station ${RETRO_ID} has 5 streams, expected 6`,
  ].sort());
  assert.match(validation.stderr, /Validation failed with 6 errors/);
});

test('canonical country inputs preserve the public API and all joined stream sets', async (t) => {
  const f = await fixture(t);
  success(f.run('build.mjs'));
  success(f.run('build-language-aliases.mjs'));
  success(f.run('validate.mjs'));
  success(f.run('validate-language-aliases.mjs'));

  await t.test('JSON and NDJSON retain every station, stream ID, URL and provenance', async () => {
    assert.deepEqual(await f.read('stations.json'), f.stations);
    assert.deepEqual(await f.read('streams.json'), f.streams);
    for (const name of ['stations', 'streams']) {
      const ndjson = (await readFile(join(f.root, 'v1', `${name}.ndjson`), 'utf8')).trim().split('\n').map(JSON.parse);
      assert.deepEqual(ndjson, await f.read(`${name}.json`));
    }
    const index = await f.read('index.json');
    assert.equal(index.schemaVersion, 1);
    assert.equal(index.stationCount, 4);
    assert.equal(index.streamCount, 11);
    assert.equal(index.languageAliasCount, 3);
    assert.equal(index.sourceSnapshots.database.commit, f.databaseSha);
    assert.equal(index.sourceSnapshots.streams.commit, f.streamsSha);
  });

  await t.test('country, station, category, language and alias joins contain all endpoints', async () => {
    const joined = new Map();
    for (const code of ['de', 'hu', 'zz']) {
      const country = await f.read(`countries/${code}.json`);
      assert.equal(country.streamCount, country.stations.flatMap((item) => item.streams).length);
      for (const station of country.stations) {
        const expected = f.streams.filter((stream) => stream.stationId === station.id);
        assert.deepEqual(station.streams, expected);
        assert(station.streams.every((stream) => stream.country === station.country));
        joined.set(station.id, station);
        const shard = await f.read(`_lookup/stations/${station.id.slice(4, 6)}.json`);
        assert.deepEqual(shard[station.id], station);
      }
    }
    assert.equal(joined.get(DANCE_ID).streams.length, 3);
    assert.equal(joined.get(RETRO_ID).streams.length, 6);
    for (const path of ['categories/electronic.json', 'languages/de.json', 'languages/hu.json', 'languages/deu.json', 'languages/ger.json', 'languages/hun.json']) {
      const doc = await f.read(path);
      for (const station of doc.stations) assert.deepEqual(station, joined.get(station.id));
    }
    for (const { alias, code } of await f.read('language_aliases.json')) {
      const aliasDoc = await f.read(`languages/${alias}.json`);
      assert.equal(aliasDoc.code, alias);
      assert.equal(aliasDoc.canonicalCode, code);
      assert.deepEqual(aliasDoc.stations, (await f.read(`languages/${code}.json`)).stations);
    }
  });

  await t.test('Worker routes, GET/HEAD, caching, CORS, 404 and 405 remain compatible', async () => {
    const { default: worker } = await import(pathToFileURL(join(ROOT, 'src', 'worker.js')));
    const env = { ASSETS: { async fetch(request) {
      const path = new URL(request.url).pathname;
      try {
        const body = await readFile(join(f.root, 'v1', path));
        return new Response(request.method === 'HEAD' ? null : body, {
          headers: { 'content-type': path.endsWith('.ndjson') ? 'application/x-ndjson' : 'application/json' },
        });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return new Response(null, { status: 404 });
      }
    } } };
    const call = (path, method = 'GET') => worker.fetch(new Request(`https://api.example.test${path}`, { method }), env);
    const routes = new Map([
      ['/v1', 'index.json'], ['/v1/stations', 'stations.json'], ['/v1/streams', 'streams.json'],
      ['/v1/countries', 'countries.json'], ['/v1/countries/ZZ', 'countries/zz.json'],
      ['/v1/categories', 'categories.json'], ['/v1/categories/electronic', 'categories/electronic.json'],
      ['/v1/languages', 'languages.json'], ['/v1/languages/de', 'languages/de.json'],
      ['/v1/languages/ger', 'languages/ger.json'], ['/v1/language-aliases', 'language_aliases.json'],
      ['/v1/streams.json', 'streams.json'],
    ]);
    for (const [route, file] of routes) {
      const response = await call(route);
      assert.equal(response.status, 200, route);
      assert.deepEqual(await response.json(), await f.read(file), route);
      assert.equal(response.headers.get('access-control-allow-origin'), '*');
      assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
      const head = await call(route, 'HEAD');
      assert.equal(head.status, 200, route);
      assert.equal(await head.text(), '', route);
    }
    for (const id of [DANCE_ID, RETRO_ID]) {
      const route = `/v1/stations/${id}`;
      const response = await call(route);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), (await f.read(`_lookup/stations/${id.slice(4, 6)}.json`))[id]);
      const head = await call(route, 'HEAD');
      assert.equal(head.status, 200);
      assert.equal(await head.text(), '');
    }
    for (const name of ['stations', 'streams']) {
      const response = await call(`/v1/${name}.ndjson`);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), await readFile(join(f.root, 'v1', `${name}.ndjson`), 'utf8'));
    }
    for (const route of ['/v1/stations/invalid', '/v1/stations/awb_cccccccccccccccccccc', '/v1/_lookup/stations/12.json', '/v1/countries/xx', '/not-found']) {
      assert.equal((await call(route)).status, 404, route);
    }
    const post = await call('/v1/streams', 'POST');
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');
  });
});

test('a mismatched database snapshot is still rejected before output is written', async (t) => {
  const f = await fixture(t, { mismatchedSnapshot: true });
  const result = f.run('build.mjs');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Source snapshots are inconsistent/);
  await assert.rejects(readFile(join(f.root, 'v1', 'index.json')), { code: 'ENOENT' });
});

test('a missing main branch cannot fall back to HEAD, a tag, or mutable source URLs', async (t) => {
  const f = await fixture(t);
  f.git('-C', 'streams.git', 'branch', '-m', 'other');
  f.git('-C', 'streams.git', 'tag', 'main');
  const result = f.run('build.mjs');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /git ls-remote.*streams\.git refs\/heads\/main/);
  assert.doesNotMatch(result.stderr, /Unmocked request/);
  await assert.rejects(readFile(join(f.root, 'v1', 'index.json')), { code: 'ENOENT' });
});

for (const [name, options, message] of [
  ['equal but invalid dates', { databaseTime: '2026-02-30T00:00:00.000Z' }, /Invalid source snapshot timestamp: database.generatedAt/],
  ['non-string dates', { streamsTime: 1 }, /Invalid source snapshot timestamp: streams.generatedAt/],
  ['missing dates', { streamsTime: null }, /Invalid source snapshot timestamp: streams.generatedAt/],
  ['streams older than the database', { streamsTime: '2026-12-02T00:00:00.000Z' }, /streams predate/],
]) {
  test(`${name} leave a previous build untouched`, async (t) => {
    const f = await fixture(t, options);
    await mkdir(join(f.root, 'v1'));
    await writeFile(join(f.root, 'v1', 'index.json'), '{"previous":true}');
    const result = f.run('build.mjs');
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.deepEqual(await f.read('index.json'), { previous: true });
  });
}
