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
