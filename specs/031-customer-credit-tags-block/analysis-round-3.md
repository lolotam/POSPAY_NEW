# Specification Analysis Report — Round 3 (D2 Option 2 re-check)

Station 6.8 · Customer credit limits, tags and blocks · 2026-12-27 · `/speckit-analyze` · read-only source mode
**Analysis object:** `d72d1afc14bd7812dc096b88255ebc02a01043af` (merge of PR #529, "docs(035): reconcile T009 decision records and purchase source requirements", parent `799b7fd99`, 2026-12-27 09:25 +0300). All paths below are commit-qualified against this object.

**Verdict: PASS for decision consistency.** No new blocking specification conflict was identified. D1–D3, including D2 Option 2, are consistent across the controlling artifacts. The planned behavior preserves P1–P4 and leaves the online review objects from 0188 inert. The analysis covers specification readiness only. Runtime verification, task closure, implementation reviews and release gates remain separate.

---

## 1. Method (exact)

**Source.** The initial analysis read the immutable object above because the initial checkout predated the 031 package. The coordinator then verified the report against the same revision in the task checkout.

- `git cat-file -t/-p/-s`, `git ls-tree -r`, `git show <object>:<path>`, `git grep -n <pattern> <object> -- <path>`, `git merge-base`, `git branch --contains`.
- The coordinator ran `.specify/scripts/bash/check-prerequisites.sh --json --require-spec --require-tasks --include-tasks --paths-only` and checked the required files separately. The paths-only flag suppresses feature pointer writes and skips built-in file checks.

**Prerequisites.** The feature directory contains `spec.md`, `plan.md`, `tasks.md`, `data-model.md`, `contracts/api.md` and `contracts/transactions.md`. There were no extension hooks. The companion `research.md` and `quickstart.md` are optional and absent.

**Detection passes.** The six `/speckit-analyze` passes (duplication, ambiguity, underspecification, constitution alignment, coverage, inconsistency) were applied manually against: the 031 package, the 035 package (plan, tasks, data-model, contracts, scope-readiness from PR #529, analysis addendum), the `0188_customer_credit_tags_block.sql` migration and its `drizzle/meta/0188_snapshot.json` + `_journal.json` entry (idx 188, between `0187` and `0189`; journal tail idx `192`, next idx `193` unassigned, PM-only), and the following source/test files at the object:
**Coverage.** All 25 functional requirements and four buildable success criteria map to at least one of the 34 tasks (29/29). This measures plan coverage only. T001–T003 prepare the verification baseline. The 33 explicit constrained field identifiers in the data model match those cited across T004 (customer and history), T005 (orders, tags and notices) and T026 (offline notices and completions). Two ambiguities remain in §5. No duplicate requirements or critical constitutional conflicts were identified.


| Evidence | State at `d72d1afc` |
|---|---|
| `src/lib/customers/policy.ts` | Exists (PR #413): decision/status maps, `CustomerError`, `customerRefusal` (private, no-store), `checkBuyer` buyer matrix, `protectedPolicyFields`, `refuseProfilePolicy`, `requireCustomerAuthority` (fresh permissions), `policyView` |
| `src/lib/customers/credit-limit.ts` | Exists (R3 + PR #413): `customerUnpaidBalance`, `breaksCreditLimit` (strict `>`; equality passes), `creditCapacity` (one bounded `withScopeElevated` read computing D/O/H; null-limit grant refusal; hold-transition parsing), `guardReservedInvoice` (full → `CUSTOMER_FULLY_BLOCKED` before credit-only → `CUSTOMER_CREDIT_BLOCKED` when deferred/hold-increasing), `lockInvoiceExposure` / `lockJournalExposure` / `lockReconciliationJournals` |
| `src/lib/db/schema.ts` | Policy columns landed: `customers.block_status/display_reason/policy_version` (:1429–1431), order `policy_cursor/credit_revision/credit_held/credit_currency` (:1377–1386), `customer_policy_events` with immutability checks (:11298), `pos_offline_policy_receipts` (:11392–11395), tags/links, `customer_source_reviews`, `customer_order_operations` |
| `drizzle/0188_customer_credit_tags_block.sql` | Additive only; policy columns + constraints, `customer_policy_valid()`, 4 new tables + `customer_tag_links`, 9-source `policy_cursor`/revision columns, generated source FKs, `check_customer_source()` triggers, offline receipt table, `customer_alert_once` unique alert, RLS + restrictive branch policies, `DELETE` grant only on tag links |
| Wired adapters | `guardReservedInvoice`/`checkBuyer` in `sales-orders/[id]/create-invoice` (paid `'0'`, `release`/`nextHold` hold replacement, writes `creditHeld`), `work-orders/[id]/invoice` (real tenders), `vehicle-sales` (D1 partial) |
| Generic-write rejection | `refuseProfilePolicy` before `validateBody` in `customers/route.ts:101` and `customers/[id]/route.ts:76`; `protectedPolicyFields` in `import/preview:171` and `import/execute:158` (whole-import abort) |
| Offline admission | `src/lib/pos/offline/credit-server.ts`: buyer status full/credit_only refused at allocation admission; `creditCapacity` mode `'allocation'` |
| Absent (expected, tracked) | `src/lib/customers/order-holds.ts`, `tags.ts`, `credit-policy`/`credit-summary` routes, `customer-tags` route, `src/app/api/__tests__/customer-policy.pglite.test.ts`, all seven remaining 031 story test suites, `e2e/tests/ui-workflows/customer-credit.spec.ts`, `src/components/pos/__tests__/CustomerCredit.test.tsx`, any writer of `customer_policy_events` or `CUSTOMER_BLOCK_REVIEW`, any offline notice/receipt integration in `sync`/`replay`/`settlement` |
| Inert verification | `customer_source_reviews` / `policy_cursor` referenced only by schema, deletion-order registries (`delete-tenant.ts`, `account/companies/route.ts`), RLS test lists, and db tests. No application reader or writer exists — the D2 inertness invariant holds |

**Not done (constraints honored):** no test or build execution, no database operations, no external recovery access, no agent/network dispatch, no git writes, no PR activity, no task approvals or checkbox edits, no migration/code modification. G3 (`018 T067`/`T069`) and the `018 T051` isolated container were not approached. QA `JOB #36` and PR #413 outcomes are cited from recorded task annotations; they were **not** re-executed or independently re-verified from CI systems (external to this object).

---

## 2. Decision state — D1–D3 and P1–P4

| Card | Choice | Verified propagation | Code-relevant state at `d72d1afc` |
|---|---|---|---|
| **D1** (2026-12-26, Option 1) | Verified cash (open shift) or confirmed bank down payment inside the same vehicle invoice; remainder stays buyer debt; financing alone never settles | `spec.md` decision record + AC-04c–e; `plan.md` Phase 1 "Dealership" invariant; `contracts/api.md` "Existing writers"; `contracts/transactions.md` "Vehicle settlement"; 035 plan decision row; 035 T093 | Partial: `vehicle-sales/route.ts` separates received/applied/excess, enforces UUID idempotency, `409 CUSTOMER_REQUEST_CONFLICT`, pre-lock branch authority, and **fails closed** on `bank_transfer` (`VEHICLE_PAYMENT_UNVERIFIED`) because no verified bank-settlement writer exists — exactly the contract's fail-closed rule; completion is 035 T093 (Neon 2) |
| **D2** (2026-12-26, Option 2 — NON-DEFAULT) | Automatic online resume after fresh credit/eligibility checks once full lifts; no separate manual review; offline Q7 stays mandatory | Consistently present in all ten controlling artifacts (see §4). The interim online review endpoint is superseded everywhere; `0188` online review objects declared inert in data-model, both contracts, and 035 data-model/tasks | Consistent: no `customer-credit-reviews` endpoint exists; no writer throws `CUSTOMER_BLOCK_REVIEW` anywhere yet; `customer_source_reviews`/`policy_cursor` have zero application readers/writers (inert ✓). Resume behavior is implementation work in 031 T019/T028 ↔ 035 T088/T104 |
| **D3** (2026-12-26, Option 1) | Cashier screen limited to `contact_management` / `payment_review`; never private notes or overdue amounts | `spec.md` decision record + FR-013; `data-model.md` policy section; schema type union + `customers_block_status_shape` DB check (exact two codes, null exactly for active); `policy.ts` `displayReason` type | Satisfied at persistence layer; display surface is 031 T020/T102 (open) |
| **P1** | `manageSettings` vocabulary create, `manageCustomers` link/filter; either permits reads | `api.md` Tags table; `data-model.md` Tags | Implemented: `requireCustomerAuthority('createTag'→manageSettings, 'linkTag'→manageCustomers, 'readTags'→either)` in `policy.ts:95–105` |
| **P2** | Receipt boundaries outside action numbering; authenticated chain; reconciliation counts; Q7 receipt timing | `data-model.md` Notice fields; `transactions.md` "Evidence and recovery"/"Closure" | Design + schema (`pos_offline_policy_receipts`, `customer_alert_once`, `high_water`) landed; runtime integration open (T024/T026/T027 ↔ T089/T104) |
| **P3** | No payment allocation at confirmation; reserve entire remaining; 018 cumulative shares at billing; null-limit ordinary debt allowed with reservations | `data-model.md` "Neither header has a prepaid allocation… 0.000 paid"; AC-05a `INVALID_ORDER_COVERAGE`; `transactions.md` "Projection and preview" | `creditCapacity` line 191: `limit === null` rejects `mode:'allocation'` and permits ordinary/reserved — matches FR-002/P3; confirmation writers open (T011/T013) |
| **P4** | Q4 applies directly to online credit-only trade incl. fully paid; only disconnected unfinished work gets Q7 review | `api.md` review matrix ("Online credit-only alone does not prevent eligible fully paid fulfillment"); `transactions.md` review lifecycle | `guardReservedInvoice`: fully-paid, hold-neutral invoices return **before** the credit-only check but **after** the full-block check — code-level P4 ✓ (031 T016/T019 extend to remaining writers) |

No owner decision is open. The 031 Round 3 chain entry in 035 `scope-readiness.md` §2 ("Outstanding") is satisfied by this document.

---

## 3. Requirements-to-implementation/test matrix

Design status: every FR has a complete, D2-updated normative statement, acceptance rows and contract coverage (verified against spec, data-model, both contracts and tasks; no unmapped requirement, no duplicate requirement, no dangling AC). Implementation/test state is at `d72d1afc`. "Open tasks" are 031 IDs with their 035 wrapper IDs.

| Req | Contract anchor | Implementation state | Test state | Open tasks (031 ↔ 035) | Gap class |
|---|---|---|---|---|---|
| FR-001 | transactions "Authority and arithmetic" (E = D+O+H, equality passes) | **Done**: `creditCapacity` computes D (`readSalePaymentAllocationsBatch`/`saleOutstanding`), O (unreconciled allocations), H (`credit_held` sums) in one bounded elevated read | Partial: `customer-capacity.pglite.test.ts` (PR #413) + `capacity.pg.test.ts` (races, partially deferred) | T007/T009/T010 ↔ T092 | Perf budgets (1 vs 100 invoices) still to measure (T007) |
| FR-002 | AC-02a/b; null preserves O, bars new grants | **Done** at helper level (`creditCapacity` null branch) | Covered in capacity suites (per T062/T063 notes) | T003/T009/T027 ↔ T101 reruns | None beyond tracked reruns |
| FR-003 | transactions "Ordered write protocol" step 3 | **Done** for lock helpers; writers partially serialized (invoice-first on financial paths) | `capacity.pg.test.ts` defers AC-03d/07c/09c by header | T008/T009/T013/T014/T019/T027 ↔ T063/T092 | Handler-contention evidence pending |
| FR-004 | api "Buyer matrix", "Existing writers"; D1 evidence | Partial: `guardReservedInvoice`+`checkBuyer` wired on sales-order invoice, work invoice, vehicle; **POS `sales/route.ts` uses bare `creditCapacity` — no block checks, no work-hold substitution**; bank evidence fails closed | Buyer-matrix bodies asserted in capacity suite (T062 note) | T010/T014 ↔ T092/T093 | POS integration (restaurant lead), D1 bank writer |
| FR-005 | transactions "Order transitions — Confirmation" | **Absent**: no confirmation hold writer; columns exist | Absent | T011/T013 ↔ T086/T101 | Full gap (planned) |
| FR-006 | AC-06a–c | **Absent** (`order-holds.ts` missing) | Absent | T011/T013 ↔ T086 | Full gap (planned) |
| FR-007 | transactions "Billing"/"Void"; AC-07a–e | Partial: dedicated sales-order invoice replaces hold and persists `credit_held`; work invoice guards tenders; **POS substitution, void restoration, operation receipts absent** | Absent | T012/T014/T023 ↔ T087/T092/T103 | Partial gap |
| FR-008 | AC-08b–e codes | Codes defined in `policy.ts` map; rollback paths unimplemented | Absent | T012/T014/T023 ↔ T103 | Full gap (planned) |
| FR-009 | api "Customer maintenance and quote"; AC-09a–c | **Done**: fresh `manageCustomerCredit`, raw-field rejection pre-normalization on generic POST/PUT/profile/import paths | Raw-field cases asserted (capacity suite :101–102); HTTP policy suite absent | T006/T015/T018 ↔ T091(done)/T096(partial)/T102 | Dedicated endpoint absent |
| FR-010 | `PolicyEvent.*`; AC-10a–c | Schema + DB constraints complete (0188); **no application event writer / replay** | DB-level only (`customer-policy.pglite.test.ts` db suite) | T004/T015/T018 ↔ T084/T085/T102 | Writer gap (Neon 5) |
| FR-011 | AC-11a/b; `CREDIT_EXPOSURE_ABOVE_LIMIT` | Warning path unimplemented (no policy writer); balances derived correctly | Absent | T009/T015/T018/T021/T023 ↔ T102/T103 | Writer gap |
| FR-012 | api "Review matrix"; AC-12a/b | Partial: full/credit_only enforced on 3 invoice adapters + offline allocation admission; **absent on POS sale, layaways, held-sales, restaurant-orders, appointments, service-appointments, reservations, waitlist** (grep-verified: no `blockStatus` reference in those routes) | `CUSTOMER_FULLY_BLOCKED`/`CUSTOMER_CREDIT_BLOCKED` asserted in capacity suite; story suite absent | T010/T016/T019/T021 ↔ T092/T102 | Writer-matrix gap (the core of AC-12a) |
| FR-013 | api "POS projection"; AC-13a–d | **Absent**: no `credit-summary` endpoint, no POS quote, no UI fields | Absent | T009/T017/T018/T020/T033 ↔ T102 | Full gap (planned) |
| FR-014 | AC-14a/b; D2 semantics | Block transitions unimplemented (no writer); D2 resume = absence of online review gate + fresh checks at writers — specified everywhere, implemented nowhere yet | Absent | T015/T019/T025/T028/T033 ↔ T088/T102/T104 | Writer gap |
| FR-015 | transactions "Bounded company read"; AC-15a/b | **Done** at helper level (elevated aggregate, restoration); RLS + restrictive branch policies on all six tables (0188) | RLS/erasure-order asserted in db suite | T003/T005/T009/T016/T017/T018 ↔ T064 | Ratchet re-verification at T009 |
| FR-016 | AC-16a/b | Settlement routes unchanged (preserve-by-design); block persistence asserted via adapters | Absent | T021/T023 ↔ T103 | Story gap (planned) |
| FR-017/018/019 | transactions "Inventory and accounting"; AC-17–19, AC-26 | Contract complete; depends on landed 025/026/027/028 helpers | Absent | T001/T014/T022/T023 ↔ T103 | Story gap (planned) |
| FR-020/021/022 | transactions "Offline completion and review"; AC-20–22 | Schema landed (receipts, alert uniqueness, allocation grant key); **no notice/receipt writer in `sync`/`replay`/`settlement`/`credit-server`** (grep-verified); no `CUSTOMER_BLOCK_REVIEW` writer; offline admission checks present | `offline-credit-review.ts` fixtures + `offline-credit*.pglite` suites exist (pre-031 006/R3 scope) | T024–T028 ↔ T089/T104 | Runtime integration gap |
| FR-023/024/025 | api "Tags"; AC-23–25 | Schema + NFC/casefold constraints + permission helper done; **routes, filtering, UI absent** | Absent | T006/T029–T032 ↔ T090/T105 | Full gap (planned) |
| SC-001–004 | spec "Measurable Outcomes" | — | Partial (PR #413 suites only) | T002/T007/T008/T033/T034 ↔ T106 | Verification gap |

Coverage metrics at this round: 25 FRs + 4 SCs, all mapped to tasks (031 T001–T034 ↔ 035 wrappers; 035 Round 2 independently counted 34/34 for the 031 stream). 72 Given/When/Then scenarios unchanged. D2's added test obligations are mapped (T016 "automatic online resume…without separate review", T025 "AC-14b for every online source…second full block", T028 "do not add online endpoint").

---

## 4. D2 Option 2 cross-artifact consistency check (the core obligation of this round)

The rerun was demanded because D2 Option 2 is **non-default** and reverses the interim design that PR #413 already shipped in `0188`. Verified:

1. **Every controlling artifact states Option 2, not the interim Option 1**: `spec.md` (status line, decision record, FR-014, AC-07d, AC-12b, AC-14b, Edge Cases, Constitution Check), `plan.md` (status, Principle VII, "Lifecycle" invariant, Complexity Tracking), `tasks.md` (T001, T016, T019, T028), `data-model.md` ("Source decisions and archival"), `contracts/api.md` ("Review matrix" — interim endpoint superseded), `contracts/transactions.md` ("Review lifecycle", "Void"), 035 `plan.md` (§6.8 rows, decision row), 035 `data-model.md` (inert markers on `policy_cursor`/review fields), 035 `tasks.md` (T059, T088, T104, T106), 035 `scope-readiness.md` §2/§7. Zero residual Option-1-for-online language outside clearly-labeled historical bodies (§5 finding 5).
2. **Immutability invariant**: `0188` contains no destructive statement (additive columns/tables/constraints/indexes/policies only). D2 Option 2 requires no schema change — the inert objects stay untouched, and any hypothetical follow-up must be a new PM-allocated migration through 035 T100/T101 (next idx 193, PM-only).
3. **Inertness invariant**: no application code reads or writes `customer_source_reviews` or `policy_cursor` (§1 table). Nothing for D2 to un-use; nothing to migrate back.
4. **Endpoint invariant**: `POST /customer-credit-reviews/[kind]/[id]` does not exist; `/pos/offline/reviews/*` (006 surface) exists for offline Q7 and is the only review surface named by the contracts.
5. **Refusal-code invariant**: `CUSTOMER_BLOCK_REVIEW` is defined in `policy.ts` (map + message) but thrown by no writer — correct for D2 (online must never return it; offline Q7 writers are open tasks and must throw it only for disconnected chains per `transactions.md` "Admission and application" step 5).
6. **Semantics completeness**: fresh credit/eligibility checks on resume happen at each writer under the buyer/source locks (protocol step 3–4); a later block or failed check denies progression under current policy (AC-14b insufficient-capacity → `CREDIT_LIMIT_EXCEEDED`, second full block → `CUSTOMER_FULLY_BLOCKED`); offline Q7 stays mandatory even after unblock. All mapped to T016/T019/T025/T028 ↔ T088/T104. **No requirement gap found.**

---

## 5. Contradictions and stale claims (severity · exact paths)

| # | Severity | Claim vs evidence | Paths |
|---|---|---|---|
| 1 | **Medium (task text)** | 031 T001 still instructs "Check 019 migration **0184**" — `0184` is UOM; 019 landed `0185_restaurant_service_charge.sql` (PM decision I01). An implementer executing T001 verbatim would chase the wrong migration. | `specs/031-customer-credit-tags-block/tasks.md` T001; controlling evidence: 035 `scope-readiness.md` §3 row, 035 `integration-evidence.md` §3.1 |
| 2 | **Medium (evidence)** | `capacity.pg.test.ts:2–4` header says the suite "has not yet been executed", while 035 tasks.md T063 records "passed 11/11 in QA JOB #36". One of the two is stale; QA evidence is external to this object and was not re-verified. Reconcile before treating T063 as handler-contention evidence. | `src/lib/customers/__tests__/capacity.pg.test.ts:2–4` ↔ 035 `tasks.md` T063 note |
| 3 | **Low (bookkeeping)** | Parts of 031 T004–T009 have evidence in 035 T065–T099 (PR #413, QA JOB #36) but 031 boxes remain unchecked; no rule maps 035 wrapper verification onto 031 checkbox closure. This document intentionally checks off nothing. | `specs/031-customer-credit-tags-block/tasks.md` T004–T009 ↔ 035 `tasks.md` T065–T099 |
| 4 | **Low (code comment/logic)** | `credit-limit.ts:193–200` comment says a zero-increase reserved probe should "never renew above the limit", but the code skips `breaksCreditLimit` exactly for that probe shape (`mode==='reserved' && !createsDebt && !increasesHold`), so this check alone cannot rule out renewal above a cut limit. No AC pins renewal-after-cut (AC-22b covers fresh-device allocation only). Needs one normative test fixture in the T007/T008 family. | `src/lib/customers/credit-limit.ts:193–200`; `specs/031-customer-credit-tags-block/contracts/transactions.md` "Projection and preview" |
| 5 | **Informational** | 035 analysis Round 2 body's decision-inventory row for 031 D2 describes the *pre-decision question* in Option-1 wording ("Required review before resuming online commitments…"). The Post-Round-2 Addendum (2026-12-26) records Option 2 and explicitly supersedes the historical body, which is preserved verbatim by design. Do not cite the Round 2 body as controlling. | 035 `analysis.md` Round 2 "D1 — Decision inventory" ↔ Addendum |

**Expected-open implementation gaps (not contradictions — owned, tracked work):** AC-12a fails today at POS (`sales/route.ts` has no block check); AC-04c bank settlement fails closed (Neon 2/T093); HTTP policy suite absent (T060/T064); cashier summary/quote absent (SC-002/T102); tags absent (T090/T105); offline receipt/review runtime absent (T089/T104); confirmation/holds absent (T086/T101). Each has an owning task and appears in the matrix above; none is a specification defect.

**Missing-requirement honesty.** Only two items could not be resolved from the artifacts: (a) finding 4 above (renewal-after-cut semantics unpinned); (b) D1 excess-to-advances says "with authorization" / "authorized advance disposition" without naming the permission — it inherits the existing advances-disposition authorization; name it in the T010 implementation note or a test fixture. Everything else the Round 3 scope set out to check resolved cleanly.

---

## 6. Readiness and gate disposition

- **Constitution VII (031):** Round 3 rechecks the D2 Option 2 decision before T011–T034. This report proposes that the analysis requirement is met upon acceptance. It does not authorize starting all dependent tasks together.
- **T059 disposition:** §§2–5 reconcile D1–D3, R3/Q1–Q8, P1–P4 and the 0188 boundary. No task is checked off here.
- **External gates that still bind, and their scope:** `G3` frozen (018 T067/T069 — outside 031); `018 T051` isolated container not granted (blocks 018 concurrency stream only, not 031); a fresh PM migration allocation is needed **only if** a follow-on additive migration becomes necessary (035 T100/T101 route); recovery access (035 T010–T013) unrelated to 031.
- **Internal ordering still enforced:** US1 → US2; T008 reruns after T014/T019/T023/T027; T106 needs 035 T018; Neon 5 closes only jointly (T096 + T102); combined acceptance stays open until 018, 025–028 and actual 019 verify (T106/T218).

## 7. Recommended order for T060 and later tasks

1. **PM:** reconcile the 035 readiness row after acceptance. Keep unmatched 031 tasks open until evidence is checked. Correct the stale migration reference separately, without changing SQL.
2. **T060 (↔ T002–T003 remainder):** author the absent `src/app/api/__tests__/customer-policy.pglite.test.ts` (HTTP policy family AC-09/10/14/15) red-first, on the existing `src/lib/db/test-support/customer-credit.ts` fixtures.
3. **T061:** locate the original Neon 1 receipt for the schema suites. If unavailable, record any later reproduction under its actual date and revision and leave the original timing unverified.
4. **T064:** extend `src/lib/db/__tests__/customer-policy.pglite.test.ts` with the vehicle-conflict, full/credit_only invoice, NFC/casefold, currency/status, block/display-reason, offline RLS and tenant-deletion cases; pair with handler suites.
5. **T062 remainder + T093:** implement the verified bank-transfer settlement writer (`vehicle-sales/route.ts`, `src/lib/validation/schemas/vehicles.ts`; unique `settlementId`/`posOpeningEntryId` matching) to close Neon 2 under D1; then AC-04c–e evidence.
6. **T063:** replace synthetic races with HTTP handler contention (AC-03c/d, AC-04d/e, AC-07c, AC-09c); keep the deferral note until T014/T019/T023/T027 land; reconcile the stale execution header (finding 2).
7. **T083–T085 with 031 T018 (joint Neon 5: 035 T096 + T102):** `/api/customers/[id]/credit-policy` (+history) and `credit-summary`; policy-event writer, versioned replay with original warning; Q5/D3 projection; `POSPaymentModal` total/additional/wallet fields; translations `messages/{ar,en}`.
8. **T086–T088 with 031 T013/T014:** `src/lib/customers/order-holds.ts`; confirmation reservation, resize/transfer, POS work substitution (restaurant lead owns `sales/route.ts`; wire it through `guardReservedInvoice`/`checkBuyer` incl. full-block-when-no-receivable and return exemption), void hold restoration, operation receipts; **D2 Option 2 resume writers — fresh checks under lock, no online review endpoint, `0188` objects untouched**.
9. **T089 + T024–T027 (↔ T104):** offline notice/receipt integration in `src/lib/pos/offline/{queue,snapshot,settlement,credit-server,replay}.ts` and `sync`; sealed-chain staging, atomic materialization, one alert, single release; mandatory offline Q7 review via the existing `/pos/offline/reviews` surface with fresh `manageCustomerCredit`.
10. **T090 + T029–T032 (↔ T105):** `src/lib/customers/tags.ts`, `/api/customer-tags`, `/api/customers/[id]/tags/[tagId]`, list filtering, UI, i18n.
11. **T033/T106 after 035 T018:** `e2e/tests/ui-workflows/customer-credit.spec.ts`, T008 rerun schedule, then final gates (`tsc --noEmit`, `eslint`, `validate:migrations`, `jest --ci`) and the delivery-pipeline review tier (stock/money paths trend Heavy).
12. **Migration rule for the whole stream:** `0188` stays immutable; any discovered schema need is an additive follow-up through 035 T100/T101 with a PM-assigned index.

---

*Read-only review completed against `d72d1afc14bd7812dc096b88255ebc02a01043af`. Only this file was created. No runtime verification, database operation, external CI re-execution, git write, task approval or migration/code change was performed. QA `JOB #36`, PR #413 and all task-annotation evidence are cited as recorded, not re-proven.*
