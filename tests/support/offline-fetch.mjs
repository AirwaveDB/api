import { readFile } from 'node:fs/promises';

const fixtures = JSON.parse(await readFile(process.env.AIRWAVEDB_TEST_RESPONSES, 'utf8'));

// A missing fixture is an error, never a request to the live upstream service.
globalThis.fetch = async (input) => {
  const url = typeof input === 'string' ? input : input.url || input.href;
  if (!Object.hasOwn(fixtures, url)) throw new Error(`Unmocked request: ${url}`);
  return new Response(JSON.stringify(fixtures[url]), {
    headers: { 'content-type': 'application/json' },
  });
};
