# Supervision verification map — 034 T007/T008

Status: documentation only. Maps each T007/T008 obligation in [tasks.md](tasks.md) to current source and precise tests at candidate `799b7fd993b8a1e07bdb6b77d6a213e57215133d` (inspected through immutable git objects; the checkout may be older). No runtime execution, no sign-off, no checkbox claims. OD-2 authorization stays deferred to the owner; this file requests nothing and authorizes nothing. See [kitchen-integration-evidence.md](kitchen-integration-evidence.md) row #423 for the prior code-existence record and its open-gate statement.

## 1. T007 adapter obligations → source and tests

| T007 obligation | Current source (candidate) | Precise test proof |
|---|---|---|
| Supervisor alone creates and drops each disposable database | `scripts/qa/restaurant-019-supervisor.ts` — lifecycle state machine (identity admission, pinned admin handle, creation, evidence capture, worker handoff, drain, cleanup grant, removal); drop fires only after a matching cleanup grant; `qa_service_charge_` name prefix enforced | `src/lib/db/__tests__/restaurant-019-supervisor.test.ts` "runs the full supervised lifecycle with one pinned admin handle and a minimal LeaseManifest"; `src/lib/db/__tests__/restaurant-pg18-cli.test.ts` §1 "runs createDatabase 1x, dropDatabase 1x with matching grantId, and releaseAdmin 1x"; §7 "executes exact 1 CREATE DATABASE and 1 DROP DATABASE through superviseRestaurant019" |
| Supervised suites skip their own create/drop hooks and use only verified pools | `src/lib/db/test-support/restaurant-pg18-supervised-runtime.ts` (`resolveSupervisedSuiteContext`, `runSuiteLocalAdminHook`, `createSupervisedPgPool`, `POSPAY_PG18_DISABLE_SUITE_DB_ADMIN`); wired in `src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts:32,130,133–134,146,180` (`expect(createHook.skipped).toBe(true)` under supervision; task text cites the same hooks as `:123,149` at an older head) | CLI §3 "skips both create_database and drop_database hooks under valid supervised env"; "allows ordinary SELECT and DML queries and comment-only mentions of DATABASE admin" |
| Fail closed without a valid lease | `validateLeaseManifest`, `parseLeaseExpiryMs` (runtime); `LeaseManifest` requires `clusterId, processId, processStartedAt, serverVersion, localPort, localPortOwnerPid, databaseName, databaseOid, ownerRole, effectiveRole, runId, leaseId` (`src/lib/db/test-support/restaurant-019-verified-pool.ts` `LEASE_KEYS`) | CLI §2 "rejects missing od2AuthorizationId and opsReviewRef…"; malformed plan → `PLAN_FILE_REJECTED`; §6 "refuses pre-admission expired lease with exitCode 1 … and zero hooks called" |
| Disable suite-local database administration under supervision | `SupervisedRuntimeError` codes `SUPERVISED_MODE_REQUIRED`, `SUITE_DB_ADMIN_FORBIDDEN_IN_SUPERVISED_MODE` (runtime error map) | CLI §3 hook-skip cases; runtime rejection messages asserted in the CLI suite |
| Reject raw URLs | `containsRawPostgresUrl`, `assertNoRawUrlEnv`, `isForbiddenRawUrlEnvKey`, `FORBIDDEN_RAW_URL_ENV_KEYS` (runtime); strict CLI parser rejects URL tokens and credential-bearing flags in both `--flag value` and `--flag=value` forms | CLI §2 "rejects raw URL positional and inline tokens"; fixed sanitized `RAW_URL_REJECTED` message, exception text never echoed |
| Reject unlisted suites | `isAllowedPg18Suite` — exact 10-entry `ALLOWED_PG18_SUITES`; rejects backslashes, `..`, `./`, absolute and drive paths | CLI §2 "rejects invalid or unlisted suite path %s with UNLISTED_SUITE_REJECTED" (`UNLISTED_SUITE_REJECTED`); §2 "accepts all 10 canonical ALLOWED_PG18_SUITES in parseCliArgs" |

## 2. T008 verification obligations → synthetic proof today

| T008 obligation | Precise test proof (all synthetic, dependency-injected) |
|---|---|
| Verify with synthetic hooks and fault injection before any live run | `restaurant-019-supervisor.test.ts` (24 fault-injection cases over injected `acquireAdmin/inspectAdmin/createDatabase/runWorker/drain/dropDatabase`); CLI suite fault-injection sections §5, §7, §9, §11 |
| One create/drop cycle per successful run | CLI §1 happy-path call-count test; CLI §7 synthetic `PgDriverClient` counting exactly 1 CREATE + 1 DROP |
| Zero unsafe drops on failure | CLI §5: quarantine with 0 drops on worker throw (secret-bearing error, no secret echo), incomplete/throwing/timed-out drain, and createDatabase throw; "calls dropDatabase exactly once (0 retries) … when dropDatabase throws"; supervisor tests retain the database on worker throw and admin disconnect |
| Pinned instance, database name/OID, role and lease on every checkout | `restaurant-019-verified-pool.ts` `matchesLease` revalidates per checkout; `restaurant-019-verified-pool.test.ts` "revalidates the same client on later checkout and invalidates it on drift" and "rejects stale database identity"; CLI §4 "invokes inspect on every checkout and rejects drift on 2nd checkout"; supervisor `observeLease`/`inspectAdmin` against `expectedAdminDatabaseOid`, `expectedAdminRole`, `expectedOwnerRole`, `expectedWorkerRole`; CLI §10 "inspectAdmin observes live identity…", §7 "rejects silent backend PID change on a 2nd inspectAdmin call", NaN OID rejection |
| On expiry or cancellation stop admission, cancel workers and drain | CLI §6 "refuses pre-admission aborted signal … zero hooks called"; "orders stopAdmission, deduplicated cancelWorker 1x, and drain 1x before worker rejection leaves"; "stops admission, cancels worker 1x, drains 1x, and quarantines on mid-worker lease expiry"; §9 workerMs/overallMs deadline cases; §11 pre-create cancel and lease-expiry cases with 0 create/drop calls |
| Revalidate ownership before cleanup; quarantine on identity loss or incomplete drain | Cleanup grant is issued only after an observed drain (supervisor state machine); CLI §7 "refuses unissued grantId, mismatched target grant, and grant replay without unauthorized DROP SQL"; CLI §5 quarantine cases; pool "enforces the drain deadline without destructive lifecycle access" |
| A separate verifier records signed results, approved scope, expiry and cleanup obligations against the exact candidate | **Not satisfied in tree.** The CLI emits plan-side evidence only (`<stem>.lease.json`, `<stem>.instance.json`, `<stem>.grant.json`, source-suite sha256) and `assertJestReportProvesExecutedPass` (CLI §8). No verifier-record schema, validator, storage path or signed-result format exists at the candidate. Author before any T008 execution claim. |

## 3. Existing evidence vs remaining checks

Existing at the candidate (code and synthetic suites only — no executed receipt is claimed here):

- `scripts/qa/restaurant-019-supervisor.ts`, `scripts/qa/restaurant-pg18-cli.ts`, `src/lib/db/test-support/restaurant-019-verified-pool.ts`, `src/lib/db/test-support/restaurant-pg18-supervised-runtime.ts` (exact ten-suite allowlist, deliberately inert at import).
- Synthetic suites: `src/lib/db/__tests__/restaurant-019-supervisor.test.ts`, `src/lib/db/__tests__/restaurant-019-verified-pool.test.ts`, `src/lib/db/__tests__/restaurant-pg18-cli.test.ts`.
- Static inspection shows supervised wiring in all five existing allow-listed suites (`order-to-kitchen`, `restaurant-bill-split`, `restaurant-service-charge`, `restaurant-delivery-lock-order`, `customer-display` concurrency `*.pg.test.ts`); the four `kitchen-stations-*-concurrency.pg.test.ts` suites share the helpers but sit outside the ten-suite allowlist by design.
- [kitchen-integration-evidence.md](kitchen-integration-evidence.md) row #423: code exists as such; no signed T007 verification receipt, T008 Ops sign-off or dated OD-2 record was found in that tree.

Remaining checks (none executed for this file; each needs its own authoring or authorization):

1. Run the applicable synthetic suites in §4 at the exact candidate head and record results in a verifier record (schema gap above).
2. Author supervised wiring for the five allow-listed suites that do not exist at this candidate: `kitchen-stations-submission-concurrency.pg.test.ts`, `delivery-platform-concurrency.pg.test.ts`, `restaurant-qr/__tests__/admission.pg.test.ts`, `qr-acceptance.pg.test.ts`, `qr-withdrawal.pg.test.ts`. They are forward-listed entries; admission would pass the allowlist while the suites themselves are absent, so no supervised run can cover them yet.
3. Author the verifier-record schema/validator (signed results, approved scope, lease expiry, cleanup obligations, exact candidate reference).
4. T008 signed Ops review and dated OD-2 authorization — owner decision, deferred; plus separate approval for any additional races. No live PG18 execution and no T034 execution is authorized or performed here.

## 4. Bounded synthetic QA (no Docker, no live environment, no network)

The baseline at `799b7fd99` contains the first three suites. The current verification set also covers the exact allowlist (§5 item 2) and the service-charge worker environment (§5 item 4). Use all five paths on revisions containing both additions.

These suites exercise the adapter with synthetic dependencies. The CLI imports the PostgreSQL driver, so an import alone is not proof of a live connection. The designated QA runner should use a clean checkout of the candidate with database URLs and supervised environment markers unset, and run only the following tests:

```sh
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --runTestsByPath \
  src/lib/db/__tests__/restaurant-019-supervisor.test.ts \
  src/lib/db/__tests__/restaurant-019-verified-pool.test.ts \
  src/lib/db/__tests__/restaurant-pg18-cli.test.ts \
  src/lib/db/__tests__/restaurant-pg18-allowlist.test.ts \
  src/lib/db/__tests__/restaurant-pg18-service-charge-wiring.test.ts
```

Record the head SHA and executed test names. A synthetic pass proves adapter behavior only; it is not T008 sign-off and never substitutes for the supervised live-run gates.

## 5. Missing test cases to author

This list records gaps at the original baseline. Items 2 and 4 now have synthetic tests listed in §4. Items 1 and 3 remain open.

1. Per-suite supervised wiring tests for the five forward-listed suites once authored, mirroring the service-charge pattern (`runSuiteLocalAdminHook` skip assertions plus `createSupervisedPgPool` admission).
2. A runtime-level tamper guard pinning `ALLOWED_PG18_SUITES` to exactly the ten canonical paths (today only parseCliArgs acceptance of the ten is asserted).
3. Verifier-record validator tests: refuse records missing signed results, approved scope, expiry, cleanup obligations or the exact candidate reference.
4. A CLI→runtime seam test proving `resolveSupervisedSuiteContext` output drives `createVerifiedPool` for the service-charge suite under valid markers (currently covered only indirectly via `buildSupervisedWorkerEnv` and the §8 pool-facade tests).

## 6. Explicitly out of scope

OD-2 remains deferred. No live PG18 run, no T034 execution, no `GUARD_034` change, no Ops sign-off claim and no checkbox state change are made or requested by this file.
