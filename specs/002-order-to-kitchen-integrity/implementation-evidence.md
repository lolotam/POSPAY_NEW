# Station 5.0 integration evidence

## T001 and T089

The supplied integration tree contains constitution 1.1.1, including K1, K2 and K3, and the sales tip column in 0164. Both financial writers use withTenant and a database transaction. POS requires createSales for a sale. Orders requires manageRestaurantOrders and checks createSales for settlement. Both use planTenders for the payment list. The cash guard takes a share lock against shift close. The linked invoice supplies the recorded tip. A missing historical tip requires reconciliation.

The B9 drawer finalisation and restaurant sale link PGlite suites passed together (69 tests). The station parity suite compares independent companies through the two real handlers and checks linked invoice recovery using persisted tax and redemption fixtures. The first recovery fixtures omitted order lines and received HTTP 400. After seeding the lines, all seven cases passed. This is pre-integration evidence only. No Git revision was read.

## T003 observations before shared changes

Sources are the restaurant pilot readiness walkthrough and quickstart automated regression baseline. These observations do not constitute executable T176 evidence.

| Case | Existing behaviour |
| --- | --- |
| B1 | Adding a table item starts preparation. Send only shows a toast. |
| B2 | Pre-table, takeaway and delivery items can remain local. |
| B3 | Removing a tea leaves KWD 4.750 persisted while the cart shows KWD 4.500. |
| B4 | Selecting an empty table can occupy it. Paid or cancelled work can remain active. |
| B5 | All Ready can report success after rejected pending-to-ready requests. |
| B6 | Kitchen and receipt details omit modifiers and preparation instructions. |
| B7 | An occupied table cannot restore its bill at another POS. |

Generic Hold and Recall can detach a bill. Reloading current catalogue prices can replace accepted prices. Floating discount shares and client tax values can affect settlement. Tax helpers return numeric money. Mixed submitted and unsent quantities lack an unambiguous instruction replacement. A status-only action can ignore a withdrawal, and an allocation update can overwrite the status of its entire restaurant line.

## Focused test record after resumption

The replay and financial parity recheck passed 10/10 tests with two Jest workers. The fixture check exposed company-wide access on the two users with branch grants. Setting their access mode to scoped made that check pass.

The combined focused run used Jest with --ci --maxWorkers=2 --runTestsByPath on the 15 station and ratchet suites. Of 103 tests, 46 passed and 57 failed, across 4 passing and 11 failing suites. No production change has been integrated. Checkmarks for test-authoring tasks describe authored and executed regressions only. Their implementation and green runs remain outstanding.

| Task | Pre-implementation result |
| --- | --- |
| T005 / T006 | Unknown cutoff and absent transactional replay failed first. All three checks passed after the test helper change. |
| T007 | No duplicate notices. The opening lifecycle case stopped at the missing batch_no column. |
| T008 | All five invalid or injected cases resolved because no migration follows 0164. Rollback assertions remain unverified. |
| T009 | The first history insert needs sale_items.restaurant_order_item_id. The deletion and billing assertions have not been reached. |
| T010 | Eight failures in creation and reference validation. Three checks passed. |
| T011 | Nine failures including zero tax instead of the rounded line amount. |
| T012 | Four failures for reservation, future version, monotonic version and authorization checks. |
| T013 | Missing withdrawal registration. Child concealment passed. Writer counts unchanged because no writer moved. |
| T171 | Nine failures for the missing money export. |
| T172 | Six failures. Numeric compatibility passed. Exact document values are returned as numbers. |
| T167 | Eight settlement refusals failed. Four additional cases require restaurant_orders.discount_type before settlement. Two checks passed. |

T004 discovery listed 490 tests in 10 files including the eight new browser cases. No disposable browser target was verified. No browser acceptance result is claimed. T176 still requires the independent regression checkout, exact revision and executable original failures. This record cannot substitute for that prerequisite. The post-integration T090 rerun remains pending. No migration or journal entry was created.


## T176 red evidence (amended: PM 2026-12-14, owner-delegated)

Revision: production code is unchanged from `bd7c9774` (Merge #181). This worktree contains only tests, fixtures, test-support and spec files at the time of this evidence commit. The command was `npx jest --ci --maxWorkers=2 <changed test files>`, run by the lead. Results: 103 tests, 46 passed, 57 failed, 11 suites failing. Raw JSON is kept outside the repo in the run folder.

The Playwright baseline `e2e/tests/ui-workflows/11-order-to-kitchen-baseline.spec.ts` is deferred to a QA run. QA's walk on main `a963af9c` reproduced the B-class failures.

| Test file | Failing case | First failing assertion |
| --- | --- | --- |
| `src/lib/db/__tests__/order-to-kitchen-migration.pglite.test.ts` | links provable tables and preserves edited legacy quantities and duplicate history across tenants | Error: expect(received).toHaveLength(expected) |
| `src/lib/db/__tests__/order-to-kitchen-migration.pglite.test.ts` | retains daily withdrawal facts after opening removal and scopes them by tenant and branch | error: column "batch_no" of relation "kitchen_orders" does not exist |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | rejects contradictory POS evidence: one fils | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | rejects contradictory POS evidence: line substitution | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | rejects contradictory POS evidence: line tax | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | rejects contradictory POS evidence: line discount | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | refuses drawer override or stale review: cart | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | refuses drawer override or stale review: price | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | refuses drawer override or stale review: tax | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | refuses drawer override or stale review: discount | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | uses stable persisted lines for forward settlement | error: column "discount_type" of relation "restaurant_orders" does not exist |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | uses stable persisted lines for reverse settlement | error: column "discount_type" of relation "restaurant_orders" does not exist |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | uses stable persisted lines for mixed settlement | error: column "discount_type" of relation "restaurant_orders" does not exist |
| `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts` | uses stable persisted lines for exempt settlement | error: column "discount_type" of relation "restaurant_orders" does not exist |
| `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` | uses the minor unit of KWD for each tax line | Error: expect(received).toBe(expected) // Object.is equality |
| `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` | uses the minor unit of BHD for each tax line | Error: expect(received).toBe(expected) // Object.is equality |
| `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` | uses the minor unit of OMR for each tax line | Error: expect(received).toBe(expected) // Object.is equality |
| `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` | uses the minor unit of SAR for each tax line | Error: expect(received).toBe(expected) // Object.is equality |
| `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` | uses the minor unit of AED for each tax line | Error: expect(received).toBe(expected) // Object.is equality |
| `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` | uses the minor unit of QAR for each tax line | Error: expect(received).toBe(expected) // Object.is equality |
| `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` | includes VAT once and respects customer exemption, tip and fixed discounts | Error: expect(received).toMatchObject(expected) |
| `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` | preserves an authorized modifier-inclusive override exactly once | Error: expect(received).toMatchObject(expected) |
| `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` | refuses incomplete service shares and a one-fils mismatch | Error: expect(received).toEqual(expected) // deep equality |
| `src/lib/db/__tests__/order-to-kitchen-migration-rollback.pglite.test.ts` | rolls back ambiguous failure for both tenants | Error: expect(received).rejects.toThrow() |
| `src/lib/db/__tests__/order-to-kitchen-migration-rollback.pglite.test.ts` | rolls back empty failure for both tenants | Error: expect(received).rejects.toThrow() |
| `src/lib/db/__tests__/order-to-kitchen-migration-rollback.pglite.test.ts` | rolls back ancestry failure for both tenants | Error: expect(received).rejects.toThrow() |
| `src/lib/db/__tests__/order-to-kitchen-migration-rollback.pglite.test.ts` | rolls back sale failure for both tenants | Error: expect(received).rejects.toThrow() |
| `src/lib/db/__tests__/order-to-kitchen-migration-rollback.pglite.test.ts` | rolls back late failure for both tenants | Error: expect(received).rejects.toThrow() |
| `src/app/api/__tests__/order-to-kitchen-commands.pglite.test.ts` | binds the authenticated reservation to the bill, request, actor and branch before replay | Error: expect(received).toEqual(expected) // deep equality |
| `src/app/api/__tests__/order-to-kitchen-commands.pglite.test.ts` | rejects a version offset by 1 ms without retaining a key or publishing | Error: expect(received).toBe(expected) // Object.is equality |
| `src/app/api/__tests__/order-to-kitchen-commands.pglite.test.ts` | advances even if database time is earlier than the last accepted millisecond | Error: expect(received).toBeGreaterThan(expected) |
| `src/app/api/__tests__/order-to-kitchen-commands.pglite.test.ts` | rechecks authority on replay and conceals foreign orders | Error: expect(received).toContain(expected) // indexOf |
| `src/lib/billing/__tests__/delete-tenant-restaurant.pglite.test.ts` | protects linked bills and unsettled money, then erases only the eligible restaurant | error: column "restaurant_order_item_id" of relation "sale_items" does not exist |
| `src/__tests__/branch-scope-ratchet.test.ts` | registers restaurant withdrawal RLS and all three branch-aware kitchen commands and reads | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` | rejects a foreign menu item | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` | rejects a foreign opening | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` | rejects foreign staff | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` | rejects foreign tax template ancestry | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` | rejects foreign tax component ancestry | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` | rejects foreign tax account ancestry | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` | rejects foreign modifier group | Error: expect(received).toContain(expected) // indexOf |
| `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` | rejects foreign modifier association | Error: expect(received).toContain(expected) // indexOf |
| `src/lib/utils/__tests__/tax-exact.test.ts` | returns exact text for mixed line taxes and aggregates independently by inclusion | Error: expect(received).toMatchObject(expected) |
| `src/lib/utils/__tests__/tax-exact.test.ts` | rounds KWD 0.010 half-up and preserves exemption false | Error: expect(received).toMatchObject(expected) |
| `src/lib/utils/__tests__/tax-exact.test.ts` | rounds AED 0.10 half-up and preserves exemption false | Error: expect(received).toMatchObject(expected) |
| `src/lib/utils/__tests__/tax-exact.test.ts` | rounds KWD 0.000 half-up and preserves exemption false | Error: expect(received).toMatchObject(expected) |
| `src/lib/utils/__tests__/tax-exact.test.ts` | rounds KWD 1.000 half-up and preserves exemption true | Error: expect(received).toMatchObject(expected) |
| `src/lib/money/__tests__/allocate-discount.test.ts` | allocates KWD 0.001 in stable input order over ["1", "1", "1"] | Error: Missing allocateDiscount export from @/lib/money |
| `src/lib/money/__tests__/allocate-discount.test.ts` | allocates KWD 0.005 in stable input order over ["1", "3", "2"] | Error: Missing allocateDiscount export from @/lib/money |
| `src/lib/money/__tests__/allocate-discount.test.ts` | allocates KWD 0.000 in stable input order over ["0", "2", "1"] | Error: Missing allocateDiscount export from @/lib/money |
| `src/lib/money/__tests__/allocate-discount.test.ts` | allocates KWD 0 in stable input order over ["0", "0"] | Error: Missing allocateDiscount export from @/lib/money |
| `src/lib/money/__tests__/allocate-discount.test.ts` | allocates AED 1.45 in stable input order over ["1.12", "0", "0.33"] | Error: Missing allocateDiscount export from @/lib/money |
| `src/lib/money/__tests__/allocate-discount.test.ts` | allocates AED 0.03 in stable input order over ["2", "0", "2"] | Error: Missing allocateDiscount export from @/lib/money |
| `src/lib/money/__tests__/allocate-discount.test.ts` | rejects invalid discount on 0 | Error: expect(received).toHaveProperty(path, value) |
| `src/lib/money/__tests__/allocate-discount.test.ts` | rejects invalid discount on 1 | Error: expect(received).toHaveProperty(path, value) |
| `src/lib/money/__tests__/allocate-discount.test.ts` | rejects invalid discount on 1 | Error: expect(received).toHaveProperty(path, value) |
| `src/lib/utils/__tests__/tax-exact.pglite.test.ts` | sums rounded components as text under tenant RLS without changing numeric consumers | Error: expect(received).toMatchObject(expected) |

## T176 resolution

The lead recorded the red evidence in eeeb4116 under the PM amendment of 2026-12-14. Production edits began after that baseline.

## QA folds

QA walked a963af9c. Track each regression against its focused test.

1. Modifier names on ticket and order detail. Drawer red then green in restaurant-i18n.test.tsx for Arabic and English. Ticket red then green in kitchen-i18n.test.tsx.
2. Removing submitted work must withdraw its allocations. order-to-kitchen-corrections.pglite.test.ts failed on submitted removal and now verifies retained history, a single withdrawal, cancelled pending allocation and replay for DELETE and quantity-zero PUT.
3. Terminal orders must leave no pending items. Red then green in order-to-kitchen-settlement.pglite.test.ts for cancellation, previously submitted dine-in work and interrupted legacy linked completion. Legacy recovery freezes the carrier and retires pending dine-in allocations without a second send. FR-032 retains paid takeaway, delivery and automatic dine-in work until bump or final service.
4. Takeaway and delivery need real Send. Queue and cart tests failed before UI changes and passed after the first-save and Send changes. The submission route now passes the three service-type tests including the dine-in table restriction.

### Progress note 2026-12-14 04:33:58 Kuwait

Resumed from lead checkpoint with migration 0167 (journal 167). Shift, withdrawal and translation UI 29/29. T049, T050 and T052 withdrawal tests passed across the last focused runs. T050 now covers independent notices and refused access. T062 matrix confirmed POS ownership must persist until linked completion. Next verify completion and T063 deferred publications, then T065.

### Progress note 2026-12-14 04:37:41 Kuwait

T062, T063 and T065 matrix, rollback and content checks passed. T067 real PostgreSQL race harness added, not run: no local Postgres. T147 and T083 verified with focused snapshots and bilingual checks. Settlement and rollback 15/15, validation, snapshots and renumbered migration 22/22. T091 has the same K2 limitation. Next T123–T134.

### Progress note 2026-12-14 04:43:10 Kuwait

T123–T127, T132, T134. Fatal SQL rollback, contradictory result and departure checks went red. Focused API, validator and notice tests passed. Kitchen UI retry needed a wait for the refreshed enabled action, then 18/18 passed alone. Next T094–T098. T084–T088 remain lead, review and live checks.

### Progress note 2026-12-14 04:49:02 Kuwait

T094–T096, T104, T106–T109 and T117. Recovery test failed when rejected edits were lost after reload. After explicit reapplication 16/16 passed. Persisted detail and permission loss first failed, then passed with notices (20/20). Polling and cursor tests passed. T097 and T098 lack K2 and end-to-end timing. T113 and T116 need the live two-device fixture. Next T135–T140 reporting.

### Progress note 2026-12-14 04:53:30 Kuwait

T135–T137, T140, T145, T146 and T154. Reporting, shift preview and access checks 19/19 on rerun with a worker shutdown warning. Cash counting survives refresh. Closing cutoff now compares UTC instants in SQL. PGlite serialization passed. T138 PostgreSQL races are authored only. T139 is partial. Next verify interrupted legacy completion for QA fold 3 and finish T155–T157 discovery.

### Progress note 2026-12-14 05:05:25 Kuwait

T049 post-lock timing, T052 split-line distinct order counts and T156 SDK controls verified. Legacy settlement and sale linkage 39/39. Daily summaries, distinct counts and linkage 57/57 with a worker shutdown warning. Updated corrections test now requires conflict review before editing again. Focused UI 74/74. T155 playwright scenarios authored for bilingual long notes, loss of live alerts, receipt and reprint. Next T157 discovery. Full gates remain with lead.

### Progress note 2026-12-14 05:11:11 Kuwait

T108 and T139 verified. Role and opening audience 8/8. Scope change, realtime delivery, kitchen, validation and transition tests 44/44. Added T113 table reuse, release, interruption and reservation scenarios, and T155 mixed statuses. These require live fixtures including KITCHEN_RESERVED_TABLE with a current reservation. Next re-list the workflows and check targeted diagnostics.

### Progress note 2026-12-14 05:22:25 Kuwait

T098 verified. Recovery status on an empty board failed, then kitchen UI and polling passed 31/31. Simulated lost response and publication checked from commit time, including departure before first display. Cart review and same-total revision suite 41/41. Both Playwright list modes found 16 tests in two files. T113 and T155 still await a disposable live fixture. T019 verification caveat: a temporary PGlite diagnostic found only tenant_usage among storage-tracked rows at the final tenant DELETE. Its own track_storage trigger recreates the row, producing 23503. The isolated test verifies rollback, then disables only that self-trigger in PGlite and passes 1/1. No production billing change. Next repeat T091 focused money tests. K2 not run: no local Postgres.

### Progress note 2026-12-14 05:24:01 Kuwait

T091 focused repeat passed 172/172 across seven suites including linked sale, parity, exact money, split, idempotency and rollback. No K2 execution. Focused TypeScript diagnostics reported zero for 63 API and 49 UI roots and the final three edited files. ESLint on 139 selected files and a three-file follow-up reported no issues. Some earlier successful Jest groups emitted worker shutdown warnings. The full gates are reserved for the lead. The migration validator passed with gaps 0165 and 0166 before provisional 0167. Checklist has 149 checked entries. T019 is a previously checked implementation with incomplete platform verification as detailed above. Next prerequisites are the K2 target, a disposable live fixture, pilot hardware and independent lead review. QA fold 3 preserves the explicit FR-032 paid-work exception. No git operations by the implementer.

## Review round 1

- K2 — scenario-specific locks and UTC versions applied in the harness. Test: serializes duplicate sends and stale corrections against payment. Both K2 runs passed.
- B1 — fixed table reclamation, detached assignment and conflict responses. Tests: void reclaims only a free table, maps the running table constraint (6/6 including translations).
- B2 — SQL exclusion, array binds and grouped projections verified in the kitchen module. Test: excludes legacy parents before loading lines or allocations (450 parents).
- B3 — shared actor locks fixed. Test: takes only shared opening locks before the bill (both paths). K2 two-actor barrier verified.

- B4 — implemented deterministic tenant and record diagnostics and added preflight.sql. Test: identifies the tenant and first offending order or table for all three guards. Occupied empty assignments contradict occupancy and non-occupied running assignments prevent safe reuse. Existing predicates retained.
- NB5 — opening index uses voided_by. The duplicate notice counts only running parents. Test: indexes opening reports by actor and counts only running legacy duplicates.

### Progress note 2026-12-14 06:36:54 Kuwait

Round 1 K2 and B1–B4, NB5. Table and shared lock tests passed 14/14. Migration diagnostics passed 2/2.


- NB1 — recomputed aggregatePreparation after cancelling dine-in allocations. Test: updates the stored preparation aggregate when settlement cancels pending items.
- NB2 — fixed nextBillVersion for void and tip recovery. Test: advances future bill versions on void / recover.
- NB3 — implemented logged read isolation and strict write refusal. Test: logs and isolates ancestry, overdrawn and oversent on reads but refuses writes.

- NB4 — fixed translated action-specific fallbacks for kitchen and drawer failures. Test: translates server refusals without displaying raw text in ar / en (48/48 across both suites).

### Progress note 2026-12-14 06:41:15 Kuwait

Round 1 NB1–NB4. API and settlement 29/29, translation suites 48/48. Detached table selector regression was red. Next verify cart and focused diagnostics.

- K2 diagnosis — reproduced the pre-fix version mismatch without a database. Under Asia/Kuwait, pg OID 1114 converted 10:20:30.456 to 07:20:30.456Z. Drizzle reads the same wall time as 10:20:30.456Z, so lockBill rejected the first send as stale. bill() now inserts the requested state directly and returns UTC text. The reuse scenario releases its final table before the closing races.
- B1 follow-up — detached bills can select a free table while service stays locked. Two older queue tests failed because they retried an unrelated edit before reviewing the 409. Added explicit refusal, reload and draft discard assertions. Focused cart, send, queue and recovery tests 29/29.
- B2 follow-up — mixed paid and historical siblings failed the loaded-row check. The active projection now filters completed siblings too. Focused review, visibility and reconciliation 20/20. Full migration replay in the preflight suite 2/2 including actual duplicate counts and index columns.

### Progress note 2026-12-14 06:50:21 Kuwait

The lead applied the patch (54d1c76a) and fixed the harness body-read guard (db1407c2). The lead ran K2 twice on PostgreSQL 18 UTC. Both runs passed 11/11.

## Review round 2

- R2.1. The live invoice detail reads the void warning and localizes unknown errors. Invoice tests passed 12/12. The legacy list is behind a redirect-only layout.
- R2.2. The branch, order and table locks precede ledger planning. The SQL ordering check failed before the move and passed afterwards.
- R2.3. Savepoint recovery for ro_running_table leaves the table untouched. Other unique violations roll back. Both cases passed.
- R2.4. Close and settlement return TABLE_REQUIRED and show the POS assignment instruction in both languages. API and drawer tests passed 45/45.
- R2.5. Reconciled the first review record with the lead’s two commits and K2 results.


- R2.6. The orders list now localizes network failures and preserves the table conflict caption. Orders and invoice UI tests passed 19/19.

### Progress note 2026-12-14 07:24:28 Kuwait

Round 2 completed in the worktree. Six distinct focused Jest suites passed 121/121 with two workers. The final 57-test billing and table run emitted a forced worker exit warning after all tests passed. Focused TypeScript diagnostics and ESLint reported no issues across ten files. The lead’s PostgreSQL results above cover round 1. Round 2 lock ordering and constraint recovery were tested in PGlite. Full gates remain with the lead.
