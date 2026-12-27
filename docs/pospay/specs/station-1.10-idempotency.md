# Station 1.10 — idempotent sale, return and payment writes
> Scoped source for [SALE](../../modules/sales/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Status: station spec, 2026-12-06. Parent spec: `platform-foundation.md` §1.10 and the binding revisions
R4, R8, R11 and R15 in its §8. Stage-2 plan by Codex `gpt-6.2-astra` (read-only), trimmed by the
orchestrator after checking the code. Where this file and the parent differ, this file is the
implementation contract for this PR; anything moved out of scope is listed in §9.

## 1. Goal

A sale, return, sale payment or gift-card redemption sent twice with the same `Idempotency-Key`
records once and the second request gets the first response. Invoice numbers for `INV`, `RTN` and
`VS` come from a per-tenant counter row and are unique per tenant.

Owner/PM decision C4: the header is optional on the server in this release (missing = accepted and
logged); the POS starts sending it in this PR; a later release makes it required for POS.

## 2. Migration `0140_sale_idempotency_and_document_counters.sql`

Number is provisional; the PM confirms it before merge. Hand-written SQL in the journal, with
matching Drizzle definitions in `src/lib/db/schema.ts` and snapshot, so `db:generate` stays empty.

```sql
CREATE TABLE idempotency_keys (
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  scope           text NOT NULL,          -- 'sale.create' | 'sale.return' | 'payment.create' | 'gift-card.redeem'
  key             uuid NOT NULL,
  user_id         uuid NOT NULL,          -- resolved users.id (resolveUserIdRequired)
  route_resources jsonb NOT NULL DEFAULT '{}'::jsonb,   -- e.g. {"saleId": "..."}; R4
  branch_id       uuid,                   -- reserved for 1.8/1.9 (R4); always NULL now, never from the client
  request_hash    text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  status          text NOT NULL CHECK (status IN ('in_progress','done')),
  response_status integer,
  response_body   jsonb,
  resource_id     uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, scope, key),
  CHECK ((status = 'in_progress' AND response_status IS NULL AND response_body IS NULL)
      OR (status = 'done' AND response_status IS NOT NULL AND response_status BETWEEN 200 AND 299
          AND response_body IS NOT NULL))
);
CREATE INDEX idempotency_keys_created_at_idx ON idempotency_keys (created_at);

CREATE TABLE document_counters (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  series     text NOT NULL,               -- 'INV' | 'RTN' | 'VS'
  last_value bigint NOT NULL CHECK (last_value >= 0),
  PRIMARY KEY (tenant_id, series)
);
```

Both tables: `ENABLE` + `FORCE ROW LEVEL SECURITY` and the standard `tenant_isolation_policy`
(same shape as 0121/0123: `FOR ALL TO app_user USING/WITH CHECK tenant_id =
current_setting('app.tenant_id', true)::uuid`). Grants: app_user keeps the default
SELECT/INSERT/UPDATE from 0073; `REVOKE DELETE` on both (no tenant route deletes; the purge runs on
the privileged path). Add both tables to `app-user-grants.pglite.test.ts` and the tenant-isolation
tests as required.

Seed and unique index, in the same migration:

1. `DO` block: if any `(tenant_id, invoice_no)` appears twice in `sales`, `RAISE EXCEPTION` with the
   query to find them. No automatic renumbering (receipts reference the numbers; no production sales
   exist yet, D7). The PM runs the duplicate query on production before merge.
2. Seed `document_counters` from `max(numeric suffix)` per tenant for `invoice_no ~ '^(INV|RTN|VS)-[0-9]+$'`.
3. `CREATE UNIQUE INDEX sales_tenant_invoice_no_uidx ON sales (tenant_id, invoice_no)`.

No new database role in this PR (R9 belongs to 1.11; prod auto-migrates on start and must not need
CREATE ROLE rights beyond what 0138 already did).

## 3. Invoice numbering (R8)

`src/lib/db/document-number.ts`: new `nextCounterNumber(tx, tenantId, series)` for `INV`, `RTN`, `VS`:
keep the existing advisory lock (`sales_invoice_` for INV and VS, `sales_return_` for RTN), then

```sql
INSERT INTO document_counters (tenant_id, series, last_value) VALUES ($1, $2, 1)
ON CONFLICT (tenant_id, series) DO UPDATE SET last_value = document_counters.last_value + 1
RETURNING last_value::text
```

and pad to 6 digits as text (no `Number` overflow). Writers of `sales.invoice_no` to switch (verified
by grep of `insert(sales)` on 2026-12-06):

| Prefix | Writer |
|---|---|
| INV | `api/sales/route.ts`, `api/work-orders/[id]/invoice/route.ts`, `api/sales-orders/[id]/create-invoice/route.ts`, `api/restaurant-orders/[id]/route.ts`, `api/layaways/[id]/complete/route.ts` |
| RTN | return branch of `api/sales/route.ts` |
| VS | `api/vehicle-sales/route.ts` (via `DOCUMENT_SERIES.vehicleSaleInvoice`) |

A ratchet test lists every `insert(sales)` site under `src/` and fails if one does not use
`nextCounterNumber` (or is added without updating the list). The other 16 `DOCUMENT_SERIES` keep
`nextDocumentNumber` until branch RLS (1.9) needs them moved.

Deploy note: if an old container writes a sale after the counters are seeded, the next new-code
sale could collide on the unique index. The deploy must not overlap old and new containers (Dokploy
stop-then-start), stated in the PR.

## 4. Idempotency helper — `src/lib/idempotency/`

- `parseIdempotencyKey(request)`: header absent → `null` (log once: `idempotency_key_missing`,
  tenant + operation only); present but empty, repeated or not a UUID → 400 before any write.
- `hashRequest(operation, params, body)`: SHA-256 hex of canonical JSON of
  `{ operation, params, body }` (object keys sorted recursively, array order kept, `null` kept);
  `body` is the parsed `validateBody` output.
- `reserveOrReplay(tx, { tenantId, scope, key, userId, routeResources, requestHash })`:
  `INSERT … ON CONFLICT (tenant_id, scope, key) DO NOTHING RETURNING key`. On zero rows, a separate
  `SELECT` (READ COMMITTED; a concurrent twin waits on the PK until the first transaction ends).
  - row `done`, same `user_id`, same hash and resources → replay: stored `response_status` + body,
    header `Idempotent-Replay: true`; nothing else runs (no stock reads, no side effects).
  - other `user_id` → 403 generic, no stored content leaked.
  - same user, different hash or resources → 422.
  - row `in_progress` visible after conflict, or row missing after conflict → 503 retryable (log it).
  Permission is re-checked by the route before reservation, so a replay never bypasses the current
  permission (R4). The stored role is not compared (a role change must not block a legitimate retry).
- `finishIdempotency(tx, …, { status, body, resourceId })`: `UPDATE … SET status='done' … WHERE
  tenant_id AND scope AND key AND status='in_progress'`, must affect exactly one row.
- Every query carries an explicit `tenantId` filter (WSR-012).

### Transaction boundary and errors

Reservation happens inside the route's existing `withTenant` transaction, after auth, permission and
`validateBody` (R11), before mutable checks (stock, balance, credit, accounting config that reads
mutable rows). The key row, the write and `finishIdempotency` share that transaction; an inner
`db.transaction` is a savepoint, not a commit.

Only success is stored. Any non-2xx result after reservation must roll back the whole transaction
(key row included), so a fixed retry with the same key runs normally. Implement this once in a
wrapper, not by editing every early return: the route body runs inside
`runIdempotent(…)`, which, when the handler's `NextResponse` status is not 2xx, throws an internal
`AbortWrite(response)`; the route catches it outside `withTenant` and returns that response. The
same rollback rule applies to requests without the header (an error must not leave partial writes;
confirm no existing error path relies on a write committed before it returns — the review checks
this).

## 5. Covered writes

| Route | Scope | Hash covers | Reservation point |
|---|---|---|---|
| `POST /api/sales` (sale) | `sale.create` | full `createSaleSchema` output | inside `withTenant`, after permission + body validation, before accounting/stock/credit checks |
| `POST /api/sales` (return) | `sale.return` | full body incl. `returnAgainst` | same; before reading the original sale and returned quantities |
| `POST /api/sales/[id]/payments` | `payment.create` | `{ saleId }` + body | after validation, before locking the sale and reading the balance |
| `POST /api/gift-cards/[id]/redeem` | `gift-card.redeem` | `{ giftCardId }` + body | after validation, before reading card status/balance |

`resource_id` = the sale id (sale/return/payment) or the gift-card transaction id.

Refunds: `GET /api/refunds` is a report; refund writes happen inside the return branch of
`POST /api/sales`, so `sale.return` covers them. Held-sale completion: the POS recalls a hold by
deleting it and then checks out through `POST /api/sales`, so `sale.create` covers it; consuming the
hold inside the sale transaction is R13 work for 1.8 (§9).

## 6. Side effects (R15)

In `POST /api/sales` the transaction returns `{ response, effects }`:

- Inside the owning transaction (new request only): the work-order update
  (`saleId`, `status='invoiced'`) with `tenant_id` + `id` filters and a check that one row changed —
  replaces today's separate `withTenant(db2)` call that swallows failures; the sale `activity_logs`
  row via a new `logActivityTx(tx, …)` (awaited; failure aborts the sale).
- After `await withTenant(…)` resolves (commit done), once, only for a new execution:
  `broadcastChange` for sale, items, warehouse stock, gift cards, work order;
  `checkSaleAnomalies`, `checkDuplicateTransaction`, `checkRefundAnomalies` and the existing audit
  checks with the same inputs as today.
- A replay runs none of them. Durable delivery is 1.11 (outbox).

Payments and gift-card redeem keep their side effects but move them after the outer commit in the
same way (no broadcast of an uncommitted write).

## 7. POS client

New `src/lib/pos/checkout-intent.ts`, used by `src/app/c/[slug]/pos/page.tsx` and
`src/app/(dashboard)/pos/page.tsx` (logic only, no screen change):

- `beginIntent(kind)` creates `crypto.randomUUID()` when a sale or return starts (first cart line or
  return loaded), not when Pay is pressed.
- Before the first `fetch` of `POST /api/sales`, persist `{ key, tenantId, userId, kind, startedAt }`
  in `sessionStorage` (R11); if storage fails, do not send and show an error. Send header
  `Idempotency-Key`. Disable double submit while the request is in flight.
- Network error / timeout / 5xx / 503: retry keeps the same key. 4xx (validation, stock, 422): the
  user fixes the cart; the same key is kept only if the body is unchanged, otherwise a new key
  (body changed = new intent; avoids a 422 loop).
- Clear the key after a 2xx (original or replay) or explicit cancel / clear cart.
- Today the cart does not survive a reload, so no payload recovery is added; a reload starts a new
  intent.

## 8. Purge

`POST /api/cron/cleanup-idempotency-keys`, same auth as `cleanup-held-sales`
(`isValidCronAuthorization`, 401 before any DB access), runs `DELETE FROM idempotency_keys WHERE
created_at < now() - interval '7 days'` through `withoutTenant` (privileged login), returns the count.
Register it in the tenant-isolation allowlist like the other cron routes. Scheduling it on Dokploy is
an ops step listed in the PR.

## 9. Out of scope (moved, with reason)

- Extracting the sale code into a shared service and a new `POST /api/held-sales/[id]` completion
  route: too large a move of the money route for this PR; R13 hold consumption goes to 1.8.
- `held_sales.pos_opening_entry_id`: 1.8 (R13).
- Dedicated purge role (R9): 1.11.
- Counter migration of the other 16 document series: 1.9.
- Membership id / custom role snapshot on the key row: role changes must not break retries; branch
  re-check on replay arrives with 1.9 (`branch_id` column reserved).

## 10. Tests (PGlite, `/** @jest-environment node */`)

| File | Proves |
|---|---|
| `src/lib/idempotency/__tests__/server.pglite.test.ts` | hash stable under key order, changes with body/params; missing header allowed, malformed 400; same key other user 403; different body 422; other tenant same UUID independent; replay returns stored status/body + header |
| `src/app/api/__tests__/sale-idempotency.pglite.test.ts` | same key twice → one sale, one invoice number, one stock movement, identical JSON; stock changed between calls still replays; return twice → one RTN and one refund row |
| `src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts` | an error after reservation (e.g. insufficient stock, missing advance account) leaves no key row, no sale, no counter increment; fixing the cause and retrying with the same key succeeds |
| `src/app/api/__tests__/payment-giftcard-idempotency.pglite.test.ts` | payment twice → one payment; redeem twice → one transaction, balance deducted once |
| `src/lib/db/__tests__/document-number.pglite.test.ts` (extend) | INV/RTN/VS counters per tenant, 999999 → 1000000, rollback does not consume a number, concurrent allocations distinct |
| `src/lib/db/__tests__/idempotency-migration.pglite.test.ts` | from-empty; seed from mixed existing numbers; duplicate fixture aborts with the message; unique index rejects a duplicate in one tenant, allows it across tenants |
| `src/__tests__/invoice-writers-ratchet.test.ts` | every `insert(sales)` site uses `nextCounterNumber` |
| `src/app/api/__tests__/idempotency-purge.pglite.test.ts` | 401 without secret; deletes rows older than 7 days across tenants, keeps newer |
| `src/lib/pos/__tests__/checkout-intent.test.ts` | key created at start, persisted before send, reused on retry, cleared on success/cancel, new key when body changes after a 4xx |
| existing `app-user-grants`, `tenant-isolation` tests | new tables covered |

Not provable on PGlite (single backend): that a parallel twin blocks on the primary key. The
concurrency test fires two requests at one PGlite and checks one sale; the PR lists the PK-wait as
not verified.

## 11. Implementation order (one dispatch each, gates after each)

1. Migration, schema, snapshot/journal, counters, invoice writers, ratchet.
2. Idempotency helper + `POST /api/sales` (wrapper, R15 effects).
3. Payments + gift-card redeem.
4. POS key handling + purge cron.

## 12. Plan-critique revisions (Codex gpt-6.2-astra, 2026-12-06)

Binding; they override §§2–11 where they differ.

- **K1 POS recovery (§7).** Persist the key *and the exact request body* (endpoint + JSON) in
  `sessionStorage`, scoped to tenant, user and operation, before the first send. After an unknown
  outcome (network error, timeout, 5xx, 503, page reload) the POS resends that stored request with the
  same key, not a body rebuilt from the cart. A 422 never mints a new key automatically: the POS shows
  "a previous attempt with different content exists", and the cashier must check the last sale before
  starting a new one. Pending attempts expire after 24 h (well inside the 7-day purge). Tests: lost
  response after commit then reload → replay, changed cart → 422 path, other user → stored attempt
  ignored, expiry.
- **K2 Replay ownership (§4, R4).** The key row also stores `membership_id` (`account_tenants.id`
  when the login is an account membership; NULL for a legacy local user). Replay requires: same
  `user_id`, same `membership_id`, the membership still active, and the route's current permission.
  A role change that keeps the permission replays; a revoked membership gets 403. Branch: none exists
  before 1.7; the company-wide case is explicit, and 1.9 must add the branch re-check before scoped
  memberships are enabled (recorded in 1.9).
- **K3 Deferred effects (§6).** `logAndBroadcast` and `broadcastChange` consult an
  `AsyncLocalStorage` effect scope (`src/lib/effects/scope.ts`): inside `withDeferredEffects(fn)` they
  queue instead of firing (this also catches the calls inside `createGLEntries` in
  `src/lib/accounting/gl.ts`). The route flushes the queue only after the outer `withTenant` resolves
  and discards it on any throw or `AbortWrite`; a replay never queues. Flushing keeps today's
  behaviour (broadcast, then fire-and-forget activity row). The sale's own activity row is written
  through `tx` (R15). Test: forced outer rollback after GL posting → zero dispatched effects and zero
  activity rows; success → each effect once; replay → none.
- **K4 Held sale (§5, §7, R13).** Recall no longer deletes the hold. The POS sends `heldSaleId` in the
  sale body (it is part of the hash). Inside the sale transaction, after reservation, the route locks
  the hold (`tenant_id` + `id`, `FOR UPDATE`), checks it is not expired, excludes it from its own
  stock-reservation count, and deletes it before commit. A missing hold (already consumed) on a new
  key → 409; on a replay the stored response is returned. Explicit delete/cancel keeps using `DELETE`.
  Tests: failed checkout keeps the hold; same key replays after consumption; two keys on one hold →
  one sale.
- **K5 Work-order lock order (§6).** For a sale with `workOrderId`: lock the work order
  (`FOR UPDATE`, tenant filter) and require an invoiceable status and empty `saleId` *before*
  allocating the invoice number, matching `work-orders/[id]/invoice` lock order; otherwise 409 and
  full rollback. Test: POS vs a second POS key, and POS vs the invoice endpoint → one invoice.
- **K6 Mutable prechecks after reservation (§4).** `requireQuota` and `requireAccountingConfig`
  move after reservation in sales, payments and redeem (accounting reads through the tenant `tx`),
  so a committed sale replays even if quota or accounting setup changed later. Auth, current
  permission and body validation stay before. Tests: replay with quota exhausted and accounting
  config removed.
- **K7 Actor identity (§4).** Validate header and body before `resolveUserIdRequired` (its fallback
  provisions a user). Payments and redeem write the resolved tenant `users.id`, not
  `session.user.id`, in actor fields. Test: account-id session; invalid body creates no user.
- **K8 Allocation last (§3).** In every invoice writer, call `nextCounterNumber` immediately before
  `insert(sales)`, after all checks that return an error normally. The allocator takes the existing
  `tx` from both `withTenant` and `withAuthTenantTransaction` writers. Test: work-order invoice with
  missing advance account leaves the counter unchanged.
- **K9 Wrapper and outer catch (§4).** The wrapper inspects the route's final `NextResponse` inside
  the outer transaction; the outer catch unwraps `AbortWrite` before generic error mapping. Tests force
  a failure after sale, stock, payment, GL, audit and counter writes but before commit, with and
  without a key: original error status/body, no residual rows, no dispatched effects, retry succeeds.
- **K10 Redeem GL failure.** A standalone redemption propagates a GL posting failure (rollback) instead
  of logging it and returning 2xx; sale-linked redemption keeps its current path inside the sale
  transaction. Test: injected posting failure → balance unchanged, no key row; retry posts once.
- **K11 Cutover (§2–3).** The migration sets `lock_timeout = '10s'`, checks duplicates and suffix
  capacity (a suffix longer than 18 digits aborts with a message), then seeds and indexes. Rolling
  back to an image older than 0140 is not supported without the reconcile SQL in
  `docs/pospay/DEPLOY_DOKPLOY.md` (raise every counter to the observed per-series max before new
  writers reopen); the PR states it.
- **K12 Grants (§2).** Explicit `GRANT SELECT, INSERT, UPDATE` to `app_user` and `REVOKE DELETE` on
  both tables. Tests assert effective privileges for `app_user` and `pospay_tenant`, cross-tenant
  denial under forced RLS, and the privileged purge.
- **K13 Real two-connection test.** Not available on PGlite; repository rule is PGlite only. Listed
  as not verified in the PR; a Docker Postgres test is a PM/owner decision.
