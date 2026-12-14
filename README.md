# AirwaveDB API

Find internet radio stations and their stream URLs in public JSON files. No API key, SDK or server required.

[Radio browser](https://airwavedb.riyo.me/) · [Browse countries](https://github.com/AirwaveDB/.github/blob/main/COUNTRIES.md) · [Japan example](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/countries/jp.json) · [M3U playlists](https://github.com/AirwaveDB/streams#playlists) · [Latest build](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/index.json)

## Get stream URLs

Open [jp.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/countries/jp.json) and find a station by name. Its `streams` array holds the audio URLs. The station's `homepage` is a website, not the audio.

Print the station name, codec and URL for each endpoint with `curl` and `jq`:

```sh
curl -fsSL https://raw.githubusercontent.com/AirwaveDB/api/main/v1/countries/jp.json |
  jq -r '.stations[] | .name as $name | .streams[] | [$name, (.codec // "?"), .url] | @tsv'
```

In a browser or Node.js module, find HTTPS streams that do not require HLS support:

```js
const base = 'https://raw.githubusercontent.com/AirwaveDB/api/main/v1';
const response = await fetch(`${base}/countries/jp.json`);
if (!response.ok) throw new Error(`AirwaveDB: HTTP ${response.status}`);
const { stations } = await response.json();
const results = stations.flatMap(station =>
  station.streams
    .filter(stream => stream.protocol === 'https' && !stream.hls)
    .map(stream => ({ station: station.name, url: stream.url }))
);
console.table(results.slice(0, 5));
```

Keep the full URL, including query parameters. Save `station.id` for favorites and resolve the URL again when it stops working. For a specific rendition, also keep `stream.id`. Some endpoints rotate, require an HLS-capable player or restrict playback by region.

## Public files

Use the links below as-is. The base for constructing URLs is `https://raw.githubusercontent.com/AirwaveDB/api/main/v1/`. GitHub serves these files as plain text; JSON clients can still parse the body.

| Find | Index | Example with streams |
| --- | --- | --- |
| By location | [countries.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/countries.json) | [countries/jp.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/countries/jp.json) |
| By language | [languages.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/languages.json) | [languages/ja.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/languages/ja.json) |
| By category | [categories.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/categories.json) | [categories/jazz.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/categories/jazz.json) |

- A country file uses the index’s two-letter `code` in lowercase in the filename (`JP` → `jp.json`). `ZZ` denotes an unknown location. Language and category files use `code` and `id` respectively.
- The country, language and category indexes are arrays. A detail file is an object with `stationCount` and `stations`. Each station has `streams`, which may be empty. Country files also include `streamCount`.
- Location and language answer different questions. `jp` is Japan; `ja` is Japanese across all locations. [Language aliases](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/language_aliases.json) map legacy codes to canonical ones. For example, [jpn.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/languages/jpn.json) returns `code: "jpn"` and `canonicalCode: "ja"` with the same stations as `ja.json`.

### Bulk imports

| Records | JSON array | NDJSON (one record per line) |
| --- | --- | --- |
| [Station schema](https://github.com/AirwaveDB/database/blob/main/schema/station.schema.json) | [stations.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/stations.json) | [stations.ndjson](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/stations.ndjson) |
| [Stream schema](https://github.com/AirwaveDB/streams/blob/main/schema/stream.schema.json) | [streams.json](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/streams.json) | [streams.ndjson](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/streams.ndjson) |

The bulk station files have **no embedded streams**. Join `stream.stationId` to `station.id`, not the display name. Use a single country file for a small client, or cache a bulk snapshot locally for repeated searches. Do not fetch the entire directory for every lookup.

[**index.json**](https://raw.githubusercontent.com/AirwaveDB/api/main/v1/index.json) records `generatedAt`, counts, schema versions and the source commits in `sourceSnapshots`. For repeatable multi-file imports, replace `main` in each API URL with the same commit from [this repository](https://github.com/AirwaveDB/api/commits/main/). The two source commits identify the inputs, not the API commit.

## Optional HTTP router

The [Worker](src/worker.js) adds routes on a deployment you control. **GitHub raw URLs require filenames.** In particular, there is no static file at `/v1/stations/:id`. To find a single station without a Worker, filter a country file by `station.id`.

| GET or HEAD route on your Worker | Result |
| --- | --- |
| `/v1` | Build index |
| `/v1/stations/:id` | One station with its streams, using an `awb_…` ID from the data |
| `/v1/countries`, `/v1/categories`, `/v1/languages` | Indexes |
| `/v1/countries/:code`, `/v1/categories/:id`, `/v1/languages/:code` | Stations with streams |
| `/v1/language-aliases` | Language aliases |
| `/v1/stations`, `/v1/streams` | Bulk JSON arrays |
| `/v1/stations.ndjson`, `/v1/streams.ndjson` | Bulk NDJSON |

The files under `v1/_lookup/` are implementation details. Do not use them as a client API.

## Maintainers

The [build workflow](.github/workflows/build.yml) pins [database](https://github.com/AirwaveDB/database) and [streams](https://github.com/AirwaveDB/streams) to immutable commits. It rejects a mismatched database timestamp rather than combining incompatible snapshots. Fix records at their [source](https://github.com/AirwaveDB/database/blob/main/CONTRIBUTING.md); do not edit generated files in `v1/`.

Use Node.js 22.12+ and Git. Run [the offline tests](tests/README.md) first. Regenerating the data requires network access and replaces the local `v1/` directory.

```sh
node --test tests/*.test.mjs
node scripts/build.mjs
node scripts/build-language-aliases.mjs
node scripts/validate.mjs
node scripts/validate-language-aliases.mjs
```

### Deploy your own Worker

After validation, run `npx wrangler deploy` with your Cloudflare account. The [Wrangler configuration](wrangler.toml) runs `node scripts/prepare-worker-assets.mjs` to stage files in `.worker-assets/`. It splits oversized files into private parts that the Worker streams back as a single response. The public files in `v1/` stay unchanged. You can skip deployment entirely if you use the GitHub links above.

## License and availability

[CC0 1.0](LICENSE) covers AirwaveDB's directory data. Audio comes directly from broadcasters. Station names, logos, sites and broadcasts remain subject to [third-party rights](https://github.com/AirwaveDB/database/blob/main/NOTICE.md). `lastCheckOk` is an upstream observation, not a guarantee of playback.
