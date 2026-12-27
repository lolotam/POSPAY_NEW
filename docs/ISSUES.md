# Issues, holds and decisions
[Project](PROJECT.md) · [Coordination](management/COORDINATION.md) · [Scope](ROADMAP.md)
Generated view. PM owns triage and exit evidence. Release dependency sets belong to the issue, regardless of package. A risk requires investigation before defect classification.

## Unresolved packages
- PROV-ASSESS · Obtain enabled-provider inventory and exact callback to refund ledger traces before classification
- PERF-ASSESS · Measure present navigation, memory and p95 against a reproducible fixture before deciding fixes
- AI-ASSESS · Obtain provider scope, retention and expected safe error output before deciding readiness

## Package holds
- STATION · Activation guard and original print proof
- PLAT · Owner disposition after three review rounds
- HOLD · G3 disposition
- RESTQA · Missing 023/024 integration and 022 activation
- STOREQA · Missing stock and UOM chains
- SALQA · External records and real device or substitute acceptance

## Release gates

### PM-B1
SPEC-001, DB-001 · 023 intake missing
Engineering + PM can proceed independently of an external platform API. Manual scope, assign a unique slot.
Scope — PLAT

### PM-B2
SPEC-002, DB-001 · 024 publication missing
Engineering + PM, can design independently of B1. Sequence shared order writes and SQL with B1.
Scope — QR

### PM-B3
SPEC-003 · conflicting source and G3 hold
Owner/PM evidence or explicit disposition required. Preserve frozen operations. No guessed authorization.
Scope — HOLD

### PM-B4
SPEC-004 · Core stock acceptance
Engineering + PM follow 035 and reconcile adopted scope, linked holds depend on B3. Reducing approved scope requires owner action.
Scope — CREDIT, CAT, UNIT, CHECK, REV, UOFF, STOCK, WH, LEDGER, BATCH, WASTE, FIFO, PROD, VAR, BUY, REPORT, STOREQA, LAY

### PM-B5
TEN-001 · isolation assurance
QA can run synthetic isolation later. Operator must separately verify actual target role split.
Scope — ID, ACC, ORG, BR, ACL, ADMIN, SEC, CUS, SUP, MSG, FILE, DATA, AUDIT

### PM-B6
FIN-002 · provider and money assurance
QA can prepare simulated cases locally. Enabled provider readiness needs authorized sandbox/operational access.
Scope — BILL, SALE, RET, PAY, PROV, LOY, GL, MONEY

### PM-B7
TEST-002 · salon closure
Original operators, QA and physical device access. PM/owner disposition if original receipts cannot be recovered.
Scope — SALON, BOOK, COMM, DEP, HR, ATT, LEAVE, PAYROLL, SALQA

### PM-B8
TEST-003 · restaurant closure
QA requires integrated build, controlled devices, display and printer. Prepare fixtures independently.
Scope — POS, REST, SPLIT, FEE, KDS, PRINT, DISPLAY, OFF, DEL, RESTQA, LANG

### PM-B9
OPS-001, OPS-003 · release acceptance
Engineering readiness check plus Ops infrastructure evidence and explicit G8 authorization for reserved actions.
Scope — WORK, OPS, PERF

### PM-B10
SPEC-005 · configuration cannot enable station routing
Engineering + QA. Supply station settlement and print proof before changing the guard. B8 integrated sign-off follows enablement on an approved candidate.
Scope — STATION, HAND

### PM-SPEC-001
HIGH · PLAT · source fact or deliberate limit · Developer 2 + Tester 4
**Platform intake absent.** 023 T008–013,T020–022. No corresponding platform catalog, settings or permanent external identity in schema or pos libraries. A direct delivery cannot carry the approved settlement terms. Applies only to pinned main. Uncommitted 023 work is reported separately.
After slot coordination, implement manual platform intake, branch pricing, permanent uniqueness and commission clearing. Test duplicate/cancel, returns and GL in 034.
Release dependencies — B1

### PM-SPEC-002
HIGH · QR · source fact or deliberate limit · Developer 2 + Tester 4
**Guest QR ordering absent.** 024 T014–018, plan:52+. No restaurant-qr context, publication entities or guest admission path. Guest table ordering remains missing.
Build publication/revocation and guest boundaries before submission, then authorized review and single kitchen handoff. Verify concurrent denial and replay.
Release dependencies — B2

### PM-SPEC-003
HIGH · HOLD · source fact or deliberate limit · Developer 1 + Tester 3
**Hold disposition conflict.** 018 tasks:14,27,203 and 035 spec:8,240 retain G3. Commit 8471f8d3 added parsing, snapshots and tests. src/lib/uom/holds.ts:338,458,505 defines parsers and snapshot creation. src/app/api/held-sales/route.ts:287 and [id]/route.ts:71,440 call them. Conflicting release instructions risk unsafe progression or duplicate work. The new sale writer consumes resumed holds at lines 2181,4576,4773. It does not release G3.
Preserve stop on new activation. Obtain authoritative disposition for existing merged paths, reconcile the two ledgers and verify approved behavior, availability, legacy resume and double consumption.
Release dependencies — B3

### PM-SPEC-004
HIGH · LEDGER · source fact or deliberate limit · Developer 2 + Tester 4
**Stock closure gaps.** 025 FR-002, 028 FR-001/002, 029 FR-001, 030 FR-002 and 035 T238. Missing requested running-balance, FIFO, production and variant foundation. Existing batch and waste tables cover only part of 026–027.
Reconcile minimum Core inventory obligations with 035. Complete required ledger and dependent flows or record an explicit scope change. Demonstrate physical and monetary reversals.
Release dependencies — B4

### PM-SPEC-005
HIGH · STATION · source fact or deliberate limit · Developer 1 + Tester 3
**Station activation disabled.** 022 AC-002, T020,T025–028. `src/app/api/branches/[id]/kitchen-stations/route.ts:56–58` returns 409 KITCHEN_STATION_ACTIVATION_DISABLED for enabled=true. kitchen-stations.ts:191–194 repeats the guard. KitchenStationSettings.tsx:214–218 disables the control. New branches cannot enable routing through this flow.
Intentional safety gate. Preserve it through settlement, correction, offline and original print acceptance (022 tasks:442–452). Then review enabling the transition as a coordinated change and verify exactly one General per branch, rollback, independent branches and mixed legacy tickets.
Release dependencies — B10

### PM-DB-001
HIGH · PLAT · source fact or deliberate limit · Developer 2 + Tester 4
**Migration slot collisions.** 023 T009 and 024 T015 name 0188 and 0189. The journal assigns them to customer credit and GL usage locking. Reusing numbers would collide with history.
PM assigns unique successors after current head. Rebase both metadata chains in sequence. Verify fresh and upgrade paths. Never renumber applied files. 0192 is reserved for 023 per session. Reconfirm 024 separately before allocation.
Release dependencies — B1, B2

### PM-DB-002
MEDIUM · CREDIT · source fact or deliberate limit · Developer 1 + Tester 3
**Legacy credit limits.** 0188:9 adds customer_limit_range NOT VALID. No later validation identified. Legacy rows are not established valid by that statement.
Inventory older rows on an authorized copy before relying on historical limits. Validate via an approved migration if appropriate. Test null, zero, negative and valid boundaries.
Release dependencies — None recorded

### PM-TEN-001
HIGH · SEC · runtime assurance required · Developer 1 + Tester 3
**Tenant assurance outstanding.** F8B_ROUTE_AUDIT:1226–1268 and db/pool:3–16. Privileged helpers need explicit scope. Candidate login and two-company evidence remains missing.
Confirm WSR-004 logins, forced-role behavior, branch restrictions, owner paths, files, revoked sessions and pooled reuse under 007. No leak inferred.
Release dependencies — B5

### PM-SEC-001
MEDIUM · ID · risk requiring investigation · Developer 1 + Tester 3
**Recovery limit scope.** auth/forgot-password-attempts.ts:8–19 explicitly uses per-process allowance. A scaled deployment could have different aggregate limits.
Establish replica topology and intended allowance. Test across instances before introducing shared state. Keep deferred generic response and no recipient disclosure.
Release dependencies — None recorded

### PM-FIN-001
MEDIUM · SALE · source fact or deliberate limit · Developer 1 + Tester 3
**Ordinary retry boundary.** src/app/api/sales/route.ts:980,1027,1194–1199 and station-1.10 C4. Eligible unkeyed ordinary sales have no reservation. A client retry may create a new operation. This is an accepted compatibility boundary.
Inventory real callers, verify key persistence across retries, late collections and different payloads. Preserve C4 unless owner changes contract.
Release dependencies — None recorded

### PM-FIN-002
HIGH · PROV · runtime assurance required · Tester 2 + operator
**Provider reconciliation.** 033 T032–033 and payment sandbox record:7. New link, callback, refund, dispute and payout proof incomplete. User-visible paid state and ledger need reconciliation.
Confirm approved simulation scope, verify three providers with duplicate, late, mismatched and reversal cases. Confirm enabled vendor setup separately.
Release dependencies — B6

### PM-TEST-001
MEDIUM · CREDIT · source fact or deliberate limit · Developer 1 + Tester 3
**Credit race fixture cleanup.** `src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts:152–177,287` inserts an item then deletes a tenant without listing units_of_measure. 0183:432,2038–2042 adds a no-action FK and item base triggers. Cleanup dependency is omitted.
Check owned fixture rows, remove dependents in order, retain production constraints. Run on disposable migrated PG twice, asserting clean teardown and the original race outcomes.
Release dependencies — None recorded

### PM-TEST-002
HIGH · SALQA · historical limitation · Tester 2
**Salon acceptance evidence.** 033 owner-questions:140–151, T006,T009,T013–014,T068–069,T100,T118. Prior receipts do not satisfy every payroll, recovery or real-device obligation.
Recover or formally reconcile missing receipts, arm device timing, verify 032 races and salary evidence. Record head and cleanup.
Release dependencies — B7

### PM-TEST-003
HIGH · RESTQA · runtime assurance required · Developer 1 + Tester 3
**Restaurant acceptance evidence.** 021 QA:11–19 and disposition, 022 T091–103, 034 T164. No integrated candidate receipt for display, station print, replay and full dinner service established.
Run authorized multi-station and customer-display matrix, real prints, disconnect and close after B1/B2. Include a control company.
Release dependencies — B8

### PM-OPS-001
HIGH · OPS · source fact or deliberate limit · Ops + Tester 3
**Liveness and readiness.** health/route.ts:3–8 returns constant status and fallback 1.0.0 while package is 1.0.7. Railway:10 selects this path. A healthy response cannot establish schema or job readiness.
Keep cheap liveness. Add bounded schema/role readiness, real version and separate job lag monitoring. Verify missing table, disconnected DB, old schema and healthy case.
Release dependencies — B9

### PM-OPS-002
MEDIUM · WORK · risk requiring investigation · Ops + Tester 3
**Worker backlog visibility.** server.ts:442–447 and deposits/work.ts:228–245. Ordered bounded tenant scans, serial tenant loop and generic failure logging may obscure backlog or delay other tenants.
Instrument oldest due, stuck lease, failure reason and throughput without PII. Test persistent backlog and one failing tenant before changing scheduling.
Release dependencies — None recorded

### PM-OPS-003
HIGH · OPS · runtime assurance required · Ops + Tester 3
**Target and restoration proof.** DEPLOY_DOKPLOY:9–16,182–245, PG18 runbook:3, ATTACHMENTS_PRIVATE_ROLLOUT:3–10. Actual target, private delivery, restoration and active jobs outside Git.
Authorized Ops confirms target, update trigger, credential separation, CDN denial, monitoring, restore and rollback rehearsal before G8.
Release dependencies — B9

### PM-PERF-001
MEDIUM · PERF · historical failure · Tester 2 + operator
**Navigation latency history.** PERFORMANCE_AUDIT:12–22 records repeated navigation delays. Current latency unknown.
Reprofile matching journeys under representative network latency. Remove confirmed duplicate sequential reads without weakening permission freshness.
Release dependencies — None recorded

### PM-PERF-002
MEDIUM · OPS · historical failure · Developer 1 + Tester 3
**Typecheck memory history.** CI:70–75 records historical typecheck OOM. Nixpacks:21–26 and tsconfig.build.json use different budgets and scope.
Compare cold/warm full checks with production build on target-sized worker. Preserve strictness, isolate costly types only after profiling.
Release dependencies — None recorded

### PM-UI-001
MEDIUM · CAT · source fact or deliberate limit · Developer 1 + Tester 3
**Truncated item lookup.** items/route.ts:147–159,383–398 silently caps all=true at 1,000 and omits pagination. `src/app/c/[slug]/stock/departments/page.tsx:45` consumes this mode. Large catalog entries can be absent.
Move affected consumers to paged retrieval with deterministic tie-breaks. Test 1,001 items, equal names and both languages. Preserve existing array callers during transition.
Release dependencies — None recorded

### PM-UX-001
LOW · KDS · historical limitation · Tester 2
**Phone kitchen density.** 004 T093 KDS image in §22 shows a dense control stack above orders at 390 px.
Recheck current layout with live workload and keyboard. Prioritize order visibility if confirmed.
Release dependencies — None recorded

### PM-ARCH-001
MEDIUM · SALE · source fact or deliberate limit · Developer 1 + Tester 3
**Concentrated writers.** sales/route.ts:980–end, company POS page and uom/returns.ts combine many branches of sensitive workflows. Multiple stations require the same writer.
Extract one pure calculation at a time under parity tests. Preserve lock order and a single transaction boundary.
Release dependencies — None recorded

### PM-DOC-001
HIGH · ID · source fact or deliberate limit · PM + owner
**Login guidance conflict.** CLAUDE:106–108 requires bypass capability on the login. README:143–146 and login-checks:79–167 require restricted tenant access. README also names a different recount function and says startup stops.
Fix both references to split logins and update_tenant_storage(uuid), including disabled-recount behavior. Compare 0138 and the production login checks.
Release dependencies — None recorded

### PM-DOC-002
LOW · WEB · source fact or deliberate limit · PM + owner
**Onboarding drift.** README:3,80–91 lists five types and older Node minimum. CONTRIBUTING:39–66 includes manual role setup. schema.ts:23 and .nvmrc show six types and Node 24 target.
Align setup, default seed and two-role prerequisites with a single maintained example. Validate on an isolated fresh checkout later.
Release dependencies — None recorded

### PM-AI-001
MEDIUM · OPS · source fact or deliberate limit · PM + owner
**Historical routing conflict.** Constitution:102–116,126–132 and MODELS:3–15 contain older routing and bot duties. Current policy supersedes them.
Align references through authorized governance edit. Verify no conflicting live routing and preserve reviewer independence.
Release dependencies — None recorded

### PM-AI-002
LOW · OPS · source fact or deliberate limit · PM + owner
**Repeated policy tables.** AGENTS:14–20 and CLAUDE:15–21 repeat the binding table. Divergence risk grows with each update.
Keep compact role-specific entries with one canonical policy link. Check cross-links and scope.
Release dependencies — None recorded

### PM-AI-003
MEDIUM · OPS · risk requiring investigation · PM + owner
**Review scope ambiguity.** Unified policy:17–38,50–53, constitution:58–69. New-station requirements may be applied to routine changes. Repeated gates and staffing can delay work.
Define triggers and accepted evidence reuse. Measure wait versus review value by tier. Owner approval required for changes to mandatory reviews.
Release dependencies — None recorded

## Decisions
Read the original source with each decision. Preserve applicability and unresolved choices.

**Returns** · Owner decision 2026-12-20 · `docs/pospay/handoff/DECISIONS.md` L11  
Returns · Require an idempotency key immediately for every return through `POST /api/sales`, linked or manual, across business types · Repeating the same request must not repeat stock or financial effects. Ordinary sales are separate. Verify all callers

**Existing customer credit** · Owner decision 2026-12-20 · `docs/pospay/handoff/DECISIONS.md` L12  
Existing customer credit · Use at most the amount still payable after cash and applicable deposit handling · On 10.000 due with 15.000 credit, requesting 12.000 uses 10.000, or 9.000 with 1.000 cash. Do not create negative receivables or recycle existing credit as a new advance

**032:D1** · Owner decision 2026-12-20 · `docs/pospay/handoff/DECISIONS.md` L13  
Payroll D1 · Calendar days; count a date once. Separate confirmed absence and approved unpaid leave, including eligible rest days · Never prorate twice or infer absence from an empty period

**032:D2** · Owner decision 2026-12-20 · `docs/pospay/handoff/DECISIONS.md` L14  
Payroll D2 · Effective approved minutes only, 1× on a 480-minute day, half-up once per shift · Do not round a combined period in place of each shift

**032:D3** · Owner decision 2026-12-20 · `docs/pospay/handoff/DECISIONS.md` L15  
Payroll D3 · Preview in draft, reserve commission on submission · Reject a stale draft when bank payment wins and require refresh; never pay twice

**032:D4** · Owner decision 2026-12-20 · `docs/pospay/handoff/DECISIONS.md` L16  
Payroll D4 · Follow explicit company auto-post configuration · ON requires successful balanced posting when due. Explicit OFF records a skip. Missing, null or invalid configuration aborts

**032:D5** · Owner decision 2026-12-20 · `docs/pospay/handoff/DECISIONS.md` L17  
Payroll D5 · Freeze monthly Basic at the first qualifying calculation, even with zero commission · Distinguish zero Basic from missing Basic; do not reprice earlier activity

**031:D1** · Owner decision 2026-12-26 · `docs/pospay/handoff/DECISIONS.md` L35  
031 — D1 (Vehicle deposits) · **Option 1** · Accept verified cash/bank down payment inside the same vehicle sale invoice and leave the remaining balance on the buyer’s credit account; require verified cash with an open shift or confirmed bank collection. Financing terms alone never settle debt.

**031:D2** · Owner decision 2026-12-26 · `docs/pospay/handoff/DECISIONS.md` L36  
031 — D2 (Interrupted online commitments after full block lift) · **Option 2 (NON-DEFAULT)** · Resume interrupted online commitments automatically after fresh credit/eligibility checks without separate manual review. Offline `6.8-Q7` review remains mandatory.

**031:D3** · Owner decision 2026-12-26 · `docs/pospay/handoff/DECISIONS.md` L37  
031 — D3 (Public/display block reasons on cashier screen) · **Option 1** · Allow only `contact_management` and `payment_review`. Never reveal private notes or overdue amounts.

**029:Q7** · Owner decision 2026-12-26 · `docs/pospay/handoff/DECISIONS.md` L38  
029 — Q7 Shortage (Material shortage at appointment confirmation) · **Option 2 (NON-DEFAULT)** · Confirm the appointment, reserve only available stock, and record a pending shortage deficit alert for manager replenishment before execution (e.g., reserve 40 ml and alert for 60 ml missing).

**029:Q8** · Owner decision 2026-12-26 · `docs/pospay/handoff/DECISIONS.md` L39  
029 — Q8 Partial Refund (Unrecovered cost reclassification 5100 to 5500) · **Option 1** · Resolve the whole service occurrence’s material disposition once at the first accepted linked quantity refund; do not duplicate reclassification on subsequent refunds.

**029:Salon Interruption** · Owner decision 2026-12-26 · `docs/pospay/handoff/DECISIONS.md` L40  
029 — Salon Interruption (Service stopped after `arrived`) · **Option 3 (NON-DEFAULT)** · Allow direct cancellation after `arrived`, returning 100% of reserved materials to stock by default; log any wasted or consumed portion manually later via 027.

**030:C12** · Owner decision 2026-12-26 · `docs/pospay/handoff/DECISIONS.md` L41  
030 — Finding C12 (Mapping edit while price list published) · **Option 1** · Allow unit/factor edits, automatically invalidate affected published price-list rows, and fall back to Q5 pricing for new sales until republication. Preserve already accepted invoices and offline snapshots.

**030:C14** · Owner decision 2026-12-26 · `docs/pospay/handoff/DECISIONS.md` L42  
030 — Finding C14 (Exchange correction) · **Option 1** · Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal.

**G4** · Binding delivery policy · `docs/delivery-pipeline.md` L12  
Salon, restaurant through 024, core store and inventory, operations and go-live. Include shared prerequisites where consumed.

**G8** · Binding delivery policy · `docs/delivery-pipeline.md` L46  
Explicit owner authorization for production and irreversible operations. No action follows from a status transition.

**Constitution I** · Binding engineering principle · `.specify/memory/constitution.md` L30  
Enforce tenant isolation, including background and cross-branch operations.

**Constitution II** · Binding engineering principle · `.specify/memory/constitution.md` L41  
Preserve exact money, currency precision, reversal and posting invariants.

**Constitution IV** · Binding engineering principle · `.specify/memory/constitution.md` L70  
Preserve migration history, validate fresh and upgrade paths and maintain snapshot lineage.

**Constitution V** · Binding engineering principle · `.specify/memory/constitution.md` L80  
Preserve Arabic-first UI and responsive obligations.

**Constitution VI** · Binding engineering principle · `.specify/memory/constitution.md` L91  
Protect secrets, target identity and production boundaries.

**G3** · Frozen pending explicit reconciliation · `specs/018-units-of-measure/tasks.md` L27  
018:T067 and T069 remain subject to the existing hold. Reader code or a later writer is not activation authority. See 035:T030.

**GUARD_034** · Source guard, acceptance outstanding · `src/app/api/branches/[id]/kitchen-stations/route.ts` L57  
Preserve the activation refusal until authorized disposition of settlement, correction, offline and print acceptance.

**Lock order** · Engineering contract · `docs/pospay/LOCK_ORDER.md` L11  
Use applicable positions in the full contract. Preserve deterministic order and distinguish planned keys from deployed lock sites.

**Provider acceptance** · Evidence outstanding · `docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md` L7  
Sandbox history excludes part of the provider and callback scope. Reconcile enabled providers before B6 closure.

**035:refresh** · Owner record and outstanding analysis · `specs/035-inventory-phase6-e2e-closure/spec.md` L8  
Preserve all eight choices and their recorded analysis prerequisites. D2 supersedes interim online review. Keep migration 0188 immutable.

**Pickup access** · Manager coordination 2026-12-20/21 · `docs/pospay/handoff/DECISIONS.md` L23  
Restaurant: show pickup to authorized order-taking cashiers, including derived roles, as well as eligible managers and owners. Keep kitchen handoff distinct. Show actual due and preserve authorized credit terms. A final pickup removes the public number and records the actor without forcing a different kitchen state. Reconcile with [021](../specs/021-customer-display/spec.md) and the local edits before relying on a checkbox.

**Review receipt** · Manager coordination 2026-12-20/21 · `docs/pospay/handoff/DECISIONS.md` L24  
Payroll: retain a minimal, immutable review receipt with the run ID, review version and necessary per-slip change flags, not wages, names or source details. Replay it only after fresh authorization and resource checks. The local helper still accepted only ID and version. Test the extension before T015. Register new scope entries with their real handlers, never as placeholders.

**Payroll cleanup** · Manager coordination 2026-12-20/21 · `docs/pospay/handoff/DECISIONS.md` L25  
Payroll cleanup: delete dependent allocations and recoveries before their parents, commission entries before periods and periods before employee profiles. Delete runs before branches. Preserve the other tenant. Do not widen any isolation exception to make tests pass.

**Physical demand** · Manager coordination 2026-12-20/21 · `docs/pospay/handoff/DECISIONS.md` L26  
Inventory: creation records physical demand without deducting or reserving it. Reconcile later completion with shared availability. Preserve the separate layaway payment changes. Resolve missing original accounting independently of quantity fixes.

**Migration sequence** · Manager coordination 2026-12-20/21 · `docs/pospay/handoff/DECISIONS.md` L27  
Release: migration numbers are provisional until assigned in actual merge order. The PM coordinates shared files and makes a separate merge decision per candidate. Local-only experiments do not authorize deployment, production changes, deletion or a retry of a denied action.

**Phase 6 prerequisites** · 2026-12-26 recorded prerequisites · `docs/pospay/handoff/DECISIONS.md` L44  
Rerun `/speckit-analyze` before 031 T011–T034 for D2 Option 2. Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` before implementing 029’s two non-default choices. Confirm 030 with a final `/speckit-analyze` pass before implementation and retain 006 alignment.

**Request identity** · Station contract · `docs/pospay/specs/station-1.10-idempotency.md` L1  
Preserve request identity, replay outcomes, conflict handling and rollback semantics at each covered writer. Apply the later return decision for both return paths.
