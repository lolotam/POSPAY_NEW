# Station 5.3 implementation evidence

## Round 1 corrections (2026-12-14)

This section supersedes the dispatch-time migration gap and server history notes below. The lead supplied the contiguous 0167 journal entry and reported 561/561 passing for the catalog and ratchet rerun. Those results are separate from the implementer runs.

- B1/B2 red: 3 failures across 4 suites, including duplicate column on replay, missing branch visibility and failed polling. Green: 32/32. A failed output poll retains the last valid list. Only an explicit cashier mode suppresses a branch on the board and in Retractions. Branch selection still applies.
- T022/T097/T100: 0166 (1797260000000) precedes 0167 (1797270000000). Migration validation passed, 168 files from 0000 to 0167. One SQL migration with replay-safe columns and constraint. Existing tenant deletion coverage exercises configured branches. Both tables retain their existing tenant policies. No browser-local kitchen state, auto-print, bridge, queue or drawer kick.
- NB1–NB8/NB10 red: 11 failures in 5 focused suites. The scoped print route uses the existing restaurant permission, a tenant-owned user, the batch's branch and active output mode. Two-tenant PGlite tests exercise malformed input, wrong screen, mismatched branch, foreign tenant, scoped manager and a second actor. The test auth fixture loads the real user resolver lazily to avoid a circular import before withAuthTenant sees the mocked session. A separate red test caught attribution leaking into the kitchen projection.
- The server records a manual ticket request before opening the dialog. Cancellation, a lost response or a browser failure after the write leaves the next request marked COPY. A VOID does not consume a ticket original. The real competing-transaction case is in order-to-kitchen-concurrency.pg.test.ts for the lead. No PostgreSQL race or physical output is claimed here.
- NB9: the owner override in documents §9 and data-model §§6–8 supersedes the historical browser preference design. The legacy label replaces a raw UUID on unnumbered tickets.

> Data change — Adds `branches.kitchen_output` with default `kds` for existing and new branches. No branch enables paper tickets automatically. Kitchen tickets require an explicit Print action. No browser-local automatic kitchen printing preference is stored. Adds nullable `kitchen_orders.printed_at` and `printed_by` for the first manual ticket request. No existing history is backfilled. Sales, payments, preparation state and profile preferences remain unchanged.

## Historical baseline before round 1

### Setup and specification analysis

Dispatch revision feat/5-3-browser-printing, through 0166_restaurant_kitchen_integrity. Git inspection prohibited. The 5.0 order version is updatedAt. kitchenOrders use UUID and batchNo, with kitchenOrderItems tied to original lines and restaurantOrderItemVoids. Active GET returns X-Server-Time and X-Kitchen-Scope. Reconciliation uses updatedAt/id pagination and serverTime. Orders expose saleId and saved sale items carry restaurant snapshots. Use persisted identities after settlement.

High: 0167 absent. Numbering gap reported in the originating session, no discontinuous journal entry. Manual analysis of the specified folder (no branch discovery). Owner override supersedes FR-009 through FR-015 automation and SC-004/005/010. Four kitchen values and fixed receipt remain covered by T015–032. No existing kitchen print listener, preference or messages found. Separate retail receipt preferences remain. Pilot fixtures and hardware unconfirmed.

T006–009 red. Missing browser-document and documents modules. One unwanted popup after an uncertain invocation. The unprivileged tenant context normally masks a missing predicate, but a privileged PGlite read returned 3 copies instead of the shared 2.

T002 prerequisite check passed with explicit feature directory. T010–014 green. 7 suites, 78 tests including the two-tenant predicate and offline execution. T011 automatic path deferred.

T003 baseline ran concurrently with the newly added manual regression. 332 passed, 1 failed (new popup assertion), then passed in T014. T015–021 red, 5 suites failed: missing migration and choices, output view ignored incompatible query, valid PATCH refused. Scope coverage GET P remains applicable.

T022–031. SQL prepared provisionally, no journal gap introduced. Local test runs only use an extra applyJournaledMigration call after the last journaled migration pending PM numbering. Remove this temporary replay step before final gates.

T032 passed 73/73 across seven focused suites after distinguishing discovery from reconciliation in the fetch fixture and providing the missing cache invalidator for tenant deletion. SQL manually replayed in PGlite.

T033–039 red. Missing print components and builder. With voided_at supplied, the authorized batch detail lacks outputMode, withdrawn printItems and withdrawal facts. Additional send and audience coverage remains in the existing 5.0 suites.

T040–046. Added tenant-qualified recorded withdrawals, refreshed source and location checks, separate printItems for historical quantities, manual cashier and KDS actions. No send listener.

T047–048 manual document suites 8/8. Combined run 62/64 before fixing the test withdrawal ID that also matched the VOID label. 5.0 visibility, submission, send, void audit and settlement passed. Physical rehearsal outstanding.

T071–077 red. No raw receipt tender evidence, precision helper, Orders copy action or profile message. Modal remained enabled while pending. Restaurant completion test observed 1 automatic invocation instead of 0 after isolating cart and modifier controls.

T078–086 shared saved-sale rendering, exact K1 validation, authorized profile, serial groups of 100, manual restaurant completion and COPY controls. Initial intermediate typecheck exhausted the default JavaScript heap. Retrying with a larger heap.

T087–089. Receipt and recovery run 103/104, then 38/38 including corrected accessible COPY description. Disposable Playwright matrix written, not executed. Requires all modes with active tickets plus KITCHEN_PRINT_RUNNING_ID, KITCHEN_PRINT_SETTLED_NUMBER and KITCHEN_PRINT_CANCELLED_NUMBER in addition to 5.0 local fixtures.

T089 red missing receiptDocument, then green 47/47 with real localized document construction for all three types and mocked browser execution. Temporary PGlite replay step removed. First 8 GiB typecheck reported two TS1501 regex flags, replaced with equivalent character classes.

T090–097. All i18n suites passed. Ratchets and catalog: 31/34 suites passed, 369/840 tests. The 469 company-only-403 setup failures share the missing kitchen_output column with schema-catalog. migrations-integrity also detects the pending journal entry. No allowlist or counter changes. Orders completion, failed settlement and linked sale tests passed. Cashier profile 58 mm override red against 80 mm settings.

Supplementary PGlite rehearsal, directly applying the assigned SQL after 0166 only in the disposable harness. 17 suites, 97/97 tests passed including send replay, empty and rejected sends, serial warehouse visibility and cashier roll override. Restored standard journal-only replay after the run.

Review regressions. Missing durable batch reference, KDS record selection and cross-branch fallback of receipt profile all failed first. Added selection tied to the authorized board, durable ID on paper and profile scope check.

## Delivery review

T096. UI controls added for output selection, kitchen actions, history and receipt actions use ui-sdk. Existing unrelated drawer, modal and toast boundaries remain. Source routes only read recorded data. No bridge, queue, drawer kick, automatic kitchen printing, device state, new tables, financial mutations or server print history. The four modes have callers. Manual verification still required on an isolated browser, printer and iPad. The 5.0 test fixtures cover preparation and settlement. Automated tests do not prove physical output.

Data change — Adds `branches.kitchen_output` with default `kds` for existing and new branches. No branch enables paper tickets automatically. Kitchen tickets require an explicit Print action. No browser-local automatic kitchen printing preference is stored. No order, sale, payment, kitchen history or profile preference is rewritten.

T097 and T100. Last journal entry 0166_restaurant_kitchen_integrity, idx 166, when 1797260000000. 0168_branch_kitchen_output.sql is provisional. validate:migrations exits 0 with a missing 0167 warning. Do not ship until PM sequencing permits a contiguous matching entry. The migration test currently replays through 0166 before applying the provisional tag. Adjust that predecessor and tag when sequencing is final. No production commands executed.

### Pre-review verification (2026-12-14)

The final non-overlapping status must be read per command. Do not add counts across overlapping runs.

- Focused Jest with --ci --maxWorkers=2 and the standard harness passed 24 suites, 185 tests. This includes the explicit SQL upgrade test, print settings isolation, KDS and receipt interactions, offline execution, templates, recovery and returns.
- Review subset passed 9 suites, 96 tests. Deferred kitchen automation has no source listener or toggle. A restaurant receipt retains its accessible Print Receipt name and describes subsequent requests as copies.
- Tenant inventory, branch writer and scope ratchets, schema indexes, migrations from empty, scope RLS, no-hardcoded-plan-price and i18n passed. Failed standard-harness suites: schema-catalog, migrations-integrity and company-only-403. Direct SQL rehearsal is not a green journal replay.
- Branch UI, Orders, POS and KDS need human keyboard, hardware and visual verification. No pilot browser or printer, physical samples or Playwright fixture run is claimed. The full Jest gate belongs to lead and CI. Review rounds, commit, one PR and merge remain outside this implementation.
- Review first: migration sequence and journal, freshly authorized receipt tenders and branch-linked profile, KDS visibility after branch changes, acknowledged withdrawals and cashier COPY recovery.

- T098 npx tsc --noEmit --incremental false -p . exited 0 after the final changes with NODE_OPTIONS=--max-old-space-size=8192.
- T099 npx eslint . exited 0 with 0 errors and 151 warnings. T100 npm run validate:migrations exited 0, but the separate contiguous numbering requirement remains unresolved.
- Partial tasks T005, T022, T048, T087, T090, T097 and T100 remain unchecked. Automated evidence above covers the code portions. T091–093 and T095 need disposable fixtures or people. T101–107 require lead/CI/reviewer/PM action.


## Part 1 verification after host interruption

Re-read the lead delta and checked the committed partial tree. The migration, KDS fallback, COPY endpoint, document changes and T022/T097/T100 are present. The previous broad targeted run reported 93/97 suites green including the requested catalog and ratchet suites, 1,244 passed, 12 failed and 4 skipped. Three failures were suites using a changing predecessor fixture (missing kitchen_output and conflicting SQL parameter types). Branch seed SQL now uses only predecessor columns and separate typed parameters. The fourth, order-to-kitchen-void-audit, timed out under load and passed alone 4/4 with the original timeout. The post-resume targeted verification passed 70/70 in 12 suites with one worker, including migration upgrade and rollback, snapshots, isolation and board/printing tests. No real Postgres or pilot fixture is configured. Round 1b supersedes the manual-only policy and retains the atomic server stamp.

### Round 1b checkpoint

T011 red (one unexpected fallback window), then 18/18 green. T049–T056 test sources written. T057 red: four missing modules/suites. The browser rehearsal requires KITCHEN_DISPOSABLE_ORIGIN and isolated signed-in fixtures, absent here. No dev server started. T058–T063: 16 local coordination and executor tests passed. Automatic requests initially failed validation with 400. After adding the scoped version check and explicitly selecting the cashier opening, the PGlite and observation runs passed 8/8. The observer uses the full 5.0 active snapshot on reconciliation so it can recover late commits independently of the board cursor.

### Round 1b browser rehearsal

T053/T056/T057/T069. The local Playwright runner used installed headless Chrome with one worker, no webServer, and only the isolated automatic printing cases in 12-browser-printing.spec.ts. Both POS and KDS cases passed (2/2 in 3.8 minutes). Real React controls, browser storage, Web Locks, two tabs and a second browser context exercised 20 pre-existing and 100 new identities per screen. Each had 100 originals and one deliberate manual COPY. A delayed commit, manual-first and automatic-first races, reload, branch-separated reset and corrupt storage were exercised. The network responses, server mark and reconciliation trigger were test doubles. The iframe print function was instrumented. Real claims are separately covered in PGlite. T057 pre-implementation red evidence is from Jest, not an application-server Playwright run. The signed-in workflows, real PostgreSQL concurrency and physical kiosk pilot are unverified.

### Round 1b automated gates

One worker throughout. The focused run passed 33 suites with 292 passed and 4 existing opt-in Chromium measurements. The inventory, both branch ratchets, scope RLS, schema catalog and indexes, migrations integrity/from-empty, company-only-403, price ratchet and i18n group passed 840/840 across 34 suites. Migration validation passed 168 files. PRINT_LAYOUT_BROWSER=1 first exposed a pre-existing English test fixture mismatch on both thermal widths (14/16 passed). The measurement searched for the Arabic symbol in both directions. English uses KWD under getCurrencySymbol and money-formatting.test.ts. The measurement now searches for the exact expected symbol per locale, retaining the geometry, sign, decimal and overflow assertions.

## Part 2 final verification (2026-12-14)

Owner decision 2026-12-14: opt-in browser auto-print. T011 and T049–T069 are implemented and exercised. T070 remains a human pilot. The cashier POS (cashier and cashier_kds) and kitchen PC (kitchen_pc) opt in independently. Orders has no automatic listener. A failed outputs poll cannot clear a valid mapping or create new permission. Unknown modes remain visible on the KDS without enabling automatic printing. Browser locks protect the tenant/branch preference, manual and automatic local claims, reset and bounded pruning. Only the server's first claim may invoke automatically. A losing automatic claim skips printing. A deliberate repeat is COPY. The browser cannot confirm paper delivery.

The final combined targeted Jest run with --ci --maxWorkers=1 and PRINT_LAYOUT_BROWSER=1 passed **71/71 suites, 1,151/1,151 tests, zero skipped**. This includes the previously timed-out void audit, migration snapshot/rollback, all four receipt measurements, tenant inventory, branch writer and scope ratchets, schema catalog/indexes, migrations integrity/from-empty, scope RLS, company-only-403, price ratchet and src/i18n tests. Earlier counts overlap and are not additive.

- npx tsc --noEmit --incremental false -p . passed after fixing a test double signature and explicitly checking the browser harness listener.
- npx eslint . passed with 0 errors and 151 warnings after isolating the keyed baseline and correcting effect cleanup.
- npm run validate:migrations passed, 168 files through 0167. No other migration was created.
- The isolated Chrome rehearsal passed again, 2/2 in 3.6 minutes, using one browser worker and no application webServer. The source callbacks, storage and browser executor ran locally. A simulated claim endpoint supplied cross-device responses. The separate PostgreSQL contention cases (manual and automatic) require DATABASE_URL_TEST and remain for the lead. No local Postgres was provided.
- Full Jest, signed-in pilot fixtures, real Chrome and Edge shortcuts, printer, iPad, visual review, review disposition, commits and delivery remain with the lead/PM/human. No commands touched Git or a production database.

> Data change — Adds `branches.kitchen_output` with default `kds` for existing and new branches. No branch enables paper tickets automatically. Browser auto-print defaults off. Each profile stores its opt-in and up to 1,024 claimed batch IDs per tenant and branch locally. Adds nullable `kitchen_orders.printed_at` and `printed_by` for the first manual or automatic ticket request. No existing history is backfilled. Sales, payments, preparation state and profile preferences remain unchanged.
