# Private attachments: production rollout (station 1.9c.v)

The private-attachments code is in production with the switch OFF. Nothing in this
runbook copies, moves or deletes an object: production has no legacy attachments, so
there is no backfill to run.

Every step that touches production is marked **needs owner yes** and is never run by an
agent. The order matters and is not negotiable: the public CDN has to refuse the
`private/` prefix **before** the switch is turned on. Uploads that land between
"switch on" and "CDN checked" would be reachable by anyone who guesses the key.

The check of the CDN is read-only: no database, no bucket API, no credentials — only
unauthenticated plain GET requests to the public CDN base (`R2_PUBLIC_URL`, or
`--base`).

## 1. Deploy the code with the switch off — **needs owner yes**

Deploy with `ATTACHMENTS_PRIVATE` unset (any value other than `true` keeps it off).
Behaviour is unchanged: uploads stay public and the lists answer the legacy
`filePath` / `photoUrl`.

## 2. Owner: put a known, non-sensitive probe object under `private/` — **needs owner yes**

The check can only prove protection for an object the CDN actually has: a key that does
not exist answers 404 whatever the rule is. So before anything else, the owner makes
sure such an object exists:

- upload a **non-sensitive** probe file straight to the bucket, under the private
  prefix, for example `private/<slug>/cdn-probe/probe.txt` (a few bytes of text, no
  customer data, no document); or
- pick an existing private object and write its key down.

Keep that object in place: it is the key every check below probes. Note the exact key
(`private/<slug>/cdn-probe/probe.txt`) or its stored path
(`/storage/private/<slug>/cdn-probe/probe.txt`) — both forms are accepted.

## 3. Owner: run the CDN check on that key, BEFORE enabling the switch — **needs owner yes**

    node scripts/check-private-cdn.mjs --key private/<slug>/cdn-probe/probe.txt

- At least one `--key` is required; the script refuses to run without one and never
  probes a synthetic key (exit 2).
- The probe is a plain GET — no Range header, no credential, no redirect followed —
  and the body is dropped as soon as the headers are read, so a served object is never
  downloaded.
- **PASS (exit 0)** only when every probed key is refused with 401 or 403. That proves
  the rule holds for an object that exists.
- **INCONCLUSIVE (exit 3)**: no key was served, but at least one probed key answered 404 — "key not found on CDN,
  cannot prove protection". That is NOT a PASS: fix the key (wrong slug, wrong path,
  probe object not uploaded) and re-run. Do not enable the switch on an inconclusive
  run.
- **FAIL (exit 1)**: a 2xx (the object is served), a redirect, or an answer that never
  arrived. Go to step 6 immediately.
- Exit 2: bad arguments or no CDN base configured.

Do not continue while the run is not a PASS.

## 4. Owner: on PASS, set `ATTACHMENTS_PRIVATE=true` — **needs owner yes**

Only after step 3 printed PASS. One environment change on the app, then a restart.
Nothing to copy, nothing to migrate. From that moment every new upload of a branch
document (purchase, purchase order, inspection, estimate) and every new inspection photo
is stored under `private/` and answered with `contentUrl`, never with a raw URL.

## 5. Owner: re-run the CDN check after enabling the switch — **needs owner yes**

    node scripts/check-private-cdn.mjs --key private/<slug>/cdn-probe/probe.txt

The same command, right after the restart of step 4, and again with the keys of the
first real private uploads once they exist (one `--key` per key). The run has to
answer PASS again: the switch must not change what the CDN does. Any FAIL or
INCONCLUSIVE goes to step 6.

## 6. If any check fails: block public CDN access to `private/` at once — **needs owner yes**

A FAIL means the public CDN serves the private prefix: every object stored there is
reachable by anyone who has the key. Stop the exposure first, investigate second.

1. **Block the prefix on the CDN.** In Cloudflare R2, bucket Public access only turns
   the whole bucket's public domains on or off; it has no per-prefix setting. Put the
   block on the custom domain that fronts the bucket: a WAF custom rule (or a
   Cloudflare Access policy) on that hostname that blocks requests whose URI path starts
   with `/private/`. If the bucket's `r2.dev` public URL is enabled, disable it, because
   that rule does not cover it. Turning the application switch off is NOT
   enough: it stops new private uploads, but the objects already stored under
   `private/` stay there and stay reachable.
2. **Verify the block from outside** — not from the app host, and not with the bucket
   credentials:

       node scripts/check-private-cdn.mjs --key private/<slug>/cdn-probe/probe.txt

   The run has to answer **403 or 401 on the key that exists** (exit 0). A 404 is
   INCONCLUSIVE (exit 3): the key was not found, so nothing is proven — probe the key
   of an object you know exists. A 2xx is still an exposure (exit 1).

   If you check by hand as well, use a plain GET, not HEAD (`curl -sI` sends HEAD, and
   a CDN can refuse HEAD while still serving GET):

       curl -s -o /dev/null -w "%{http_code}\n" "https://<public-cdn-base>/private/<slug>/cdn-probe/probe.txt"

   It has to print 401 or 403, never 200. The incident is closed only when the script
   run above prints PASS (exit 0); a manual check alone does not close it.
3. Only when the block is verified: fix the cause (CDN rule, bucket policy, custom
   domain), re-run step 5, and keep the switch off until a run prints PASS.

## 7. Per-tenant rollout instead of the whole company — **needs owner yes**

Leave `ATTACHMENTS_PRIVATE` unset and list the slugs in `ATTACHMENTS_PRIVATE_TENANTS`
(comma separated, e.g. `acme,blue-car`). Only those tenants get private uploads and
`contentUrl` answers; every other tenant is unchanged. Adding a slug needs no deploy.
The CDN check of steps 3 and 5 is the same: the prefix is one prefix for the whole
bucket, so a PASS covers every tenant.

## 8. Switching off (rollback) — **needs owner yes**

Remove `ATTACHMENTS_PRIVATE=true` and clear `ATTACHMENTS_PRIVATE_TENANTS`, restart.
Public rows go back to the legacy fields. Objects born private stay private: they have
no public original, so a row whose object lives under `private/` keeps being served
through `contentUrl` — it never returns a raw `fileUrl`, with the switch on or off.
The CDN rule for `private/` stays in place after a rollback.

## 9. Parked

- The finalize step (purge of the public originals after the grace period) and the
  copy/purge rollout machinery are parked: they are moot while production has no legacy
  public attachments. `scripts/migrate-private-attachments.mjs` is not part of this
  rollout.
- Revisit only if rows with a public `fileUrl` attached to a branch document ever appear
  in production (a restored backup, a re-import): the copy script and the purge then
  need their own station.
