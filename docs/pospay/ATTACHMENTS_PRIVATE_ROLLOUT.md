# Private attachments: production rollout (station 1.9c.v)

The private-attachments code is in production with the switch OFF. Nothing in this
runbook copies, moves or deletes an object: production has no legacy attachments, so
there is no backfill to run.

## 1. Deploy with the switch off

Deploy with `ATTACHMENTS_PRIVATE` unset (any value other than `true` keeps it off).
Behaviour is unchanged: uploads stay public and the lists answer the legacy
`filePath` / `photoUrl`.

## 2. Owner: set `ATTACHMENTS_PRIVATE=true` on production

One environment change on the app, then a restart. Nothing to copy, nothing to migrate.
From that moment every new upload of a branch document (purchase, purchase order,
inspection, estimate) and every new inspection photo is stored under `private/` and
answered with `contentUrl`, never with a raw URL.

## 3. Run the CDN check right after step 2 (owner approved on production)

    node scripts/check-private-cdn.mjs private/<slug>/<...>/<file>

- Read-only: no database, no bucket API, no credentials - only unauthenticated
  HEAD/GET requests to the public CDN base (`R2_PUBLIC_URL`, or `--base`).
- PASS only when every request is refused (401, 403, 404). A 2xx, a redirect or a
  network error is a FAIL; exit code 1 on FAIL, 2 on bad arguments or configuration.
- Pass the keys of real private objects. Without a key the script probes a synthetic
  key and says so: a 404 for a key that does not exist proves nothing about an object
  that does.
- On FAIL: switch off (step 5), fix the CDN rule for the `private/` prefix, re-run.

## 4. Per-tenant rollout instead of the whole company

Leave `ATTACHMENTS_PRIVATE` unset and list the slugs in `ATTACHMENTS_PRIVATE_TENANTS`
(comma separated, e.g. `acme,blue-car`). Only those tenants get private uploads and
`contentUrl` answers; every other tenant is unchanged. Adding a slug needs no deploy.

## 5. Switching off (rollback)

Remove `ATTACHMENTS_PRIVATE=true` and clear `ATTACHMENTS_PRIVATE_TENANTS`, restart.
Public rows go back to the legacy fields. Objects born private stay private: they have
no public original, so a row whose object lives under `private/` keeps being served
through `contentUrl` - it never returns a raw `fileUrl`, with the switch on or off.

## 6. Parked

- The finalize step (purge of the public originals after the grace period) and the
  copy/purge rollout machinery are parked: they are moot while production has no legacy
  public attachments. `scripts/migrate-private-attachments.mjs` is not part of this
  rollout.
- Revisit only if rows with a public `fileUrl` attached to a branch document ever appear
  in production (a restored backup, a re-import): the copy script and the purge then
  need their own station.
