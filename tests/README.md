# Offline API regression tests

Run with Git 2.29+ and Node.js 22 or newer:

```sh
node --test tests/*.test.mjs
```

The tests copy the production build and validation scripts into temporary
directories. Git resolves the exact `refs/heads/main` of two local repositories
with network transports disabled. Only commit-pinned data URLs have HTTP
fixtures: a REST ref lookup or a mutable branch URL fails the test. No network
requests or writes to the checked-in `v1/` distribution are allowed.

The build must stop if only a tag named `main` exists, if the two snapshots
disagree, or if their timestamps are invalid or out of order. These checks run
before removing existing output.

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
