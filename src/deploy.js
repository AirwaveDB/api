import worker from './worker.js';
import manifest from '../.worker-assets/manifest.json' with { type: 'json' };

// Present the router with the original v1/ filesystem. Large files are
// streamed from this deployment's own assets, never from a moving GitHub URL.
async function asset(request, binding) {
  const path = new URL(request.url).pathname;
  const file = manifest[path];
  if (!file) return binding.fetch(request);

  const headers = {
    'content-type': path.endsWith('.ndjson') ? 'application/x-ndjson' : 'application/json; charset=utf-8',
    etag: file.etag,
  };
  const validators = request.headers.get('if-none-match')?.split(',') || [];
  if (validators.some((tag) => ['*', file.etag].includes(tag.trim().replace(/^W\//, '')))) {
    return new Response(null, { status: 304, headers });
  }
  headers['content-length'] = String(file.size);
  if (request.method === 'HEAD') return new Response(null, { headers });

  // Request whole parts in order, without forwarding client range or cache
  // validators for the complete file. pipeTo provides backpressure and keeps
  // the response binary even across multi-byte UTF-8 boundaries.
  const readPart = (part) => binding.fetch(new Request(new URL(part, request.url)));
  const first = await readPart(file.parts[0]);
  if (first.status !== 200 || !first.body) return new Response(null, { status: 502 });
  const { readable, writable } = typeof FixedLengthStream === 'function'
    ? new FixedLengthStream(file.size)
    : new TransformStream();
  async function send() {
    for (const [i, part] of file.parts.entries()) {
      const response = i === 0 ? first : await readPart(part);
      if (response.status !== 200 || !response.body) throw new Error(`Missing part ${i} of ${path}`);
      await response.body.pipeTo(writable, { preventClose: true });
    }
    await writable.close();
  }
  send().catch((error) => writable.abort(error));
  return new Response(readable, { headers });
}

export default {
  fetch(request, env) {
    return worker.fetch(request, { ...env, ASSETS: { fetch: (input) => asset(input, env.ASSETS) } });
  },
};
