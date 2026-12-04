# Offline API country join regression

Run with Node.js 22 or newer:

```sh
node --test tests/*.test.mjs
```

The tests copy the production build and validation scripts into temporary
directories and intercept every upstream request. No network requests or writes
to the checked-in `v1/` distribution are allowed.

The mixed-country fixture reproduces the six errors from Build API run
`47030257507`: two streams disagree with their station's country, and those two
streams disappear from the corresponding country response and station lookup.
The canonical fixture verifies the downstream contract after upstream generation
has assigned each stream its station's canonical country, including `ZZ`.

This suite does not repair upstream data. The database generator must separately
prove that it produces canonical `source_map.country` values. In particular, a
passing canonical fixture alone is not evidence that the database bug is fixed.

Production `scripts/validate.mjs` and the source snapshot consistency check run
unchanged. The suite also checks JSON and NDJSON distributions, category and
language joins, aliases, immutable source metadata, station lookup, and Worker
GET/HEAD and error responses.
