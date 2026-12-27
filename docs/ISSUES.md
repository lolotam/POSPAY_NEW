# Issues, holds and decisions
[Project](PROJECT.md) · [Coordination](management/COORDINATION.md) · [Scope](ROADMAP.md)
Generated view. PM owns triage and exit evidence. Release dependency sets belong to the issue, regardless of package. A risk requires investigation before defect classification.

## Unresolved packages
- PROV-ASSESS · Obtain enabled-provider inventory and exact callback to refund ledger traces before classification
- PERF-ASSESS · Measure present navigation, memory and p95 against a reproducible fixture before deciding fixes
- AI-ASSESS · Obtain provider scope, retention and expected safe error output before deciding readiness

## Package holds
- STATION · Activation guard and original print proof
- PLAT · Foundation landed. Verify 023-S2 overlap, remaining scope and review history before any new edits.
- HOLD · G3 disposition
- RESTQA · Missing 023/024 integration and 022 activation
- STOREQA · Missing stock and UOM chains
- SALQA · External records and real device or substitute acceptance

## Release gates

### PM-B1
PLAT · Manual delivery intake
0192 foundation present. Complete configuration, intake, immutable snapshots, cancellation and refund behavior. Verify duplicate submission, commission clearing and journal totals. No live adapter. Confirm 023-S2 handoff and settle any remaining review holds.
Scope — PLAT

### PM-B2
QR · Guest ordering
Allocate a fresh slot. Prove revocable publication, table scope, stale quote rejection and single reviewed kitchen submission. Serialize shared order writers with B1. PM migration allocation and approved public test origin.
Scope — QR

### PM-B3
HOLD · G3
Keep 018 T067/T069 and corresponding 035 T028/T030 frozen. Reconcile historic readers and confirm the authorized MVP exclusion or obtain a separate signed change. Owner G3 disposition. No activation inferred.
Scope — HOLD

### PM-B4
STOREQA · Stock and costs
Reconcile stock and book from opening through receiving, sales, returns, lots, waste, FIFO, production and variants in 035. Prove replay and deterministic races. 018 T051 container permission, 035 T017 thresholds, T010–013 access and PM sequence.
Scope — CREDIT, CAT, UNIT, CHECK, REV, UOFF, STOCK, WH, LEDGER, BATCH, WASTE, FIFO, PROD, VAR, BUY, REPORT, STOREQA, LAY

### PM-B5
SEC · Tenant boundary
Two companies and branches, separate scoped and privileged identities, files and revoked grants. Prove denied access and unchanged foreign data, including rollback. Operator evidence of effective roles on approved isolated target.
Scope — ID, ACC, ORG, BR, ACL, ADMIN, SEC, CUS, SUP, MSG, FILE, DATA, AUDIT

### PM-B6
PAY · Money and provider proof
Reconcile amounts to the minor unit from link to callback, stale or duplicated message, failure, refund, dispute and journal across enabled providers. Provider inventory, sandbox access and scope approval. Simulation alone is insufficient.
Scope — BILL, SALE, RET, PAY, PROV, LOY, GL, MONEY

### PM-B7
SALQA · Salon
Reconcile 033 T033, T069, T100, T116–118 against this revision. Recover remaining receipts and validate payroll, deposit and real-device timings. Operator and device access. Owner disposition for missing original receipts.
Scope — SALON, BOOK, COMM, DEP, HR, ATT, LEAVE, PAYROLL, SALQA

### PM-B8
RESTQA · Restaurant
Prove integrated 021–024 from intake to settlement, customer display, outage, reconnect, printed original and correction. Include routing change during submit and rollback. Controlled display, printer, approved build with B10 resolved.
Scope — POS, REST, SPLIT, FEE, KDS, PRINT, DISPLAY, OFF, DEL, RESTQA, LANG

### PM-B9
OPS · Operational acceptance
Verify liveness and separate schema/role readiness, version, job lag, private asset denial, restore drill, rollback and new deployment smoke evidence. Authorized target, operator and explicit G8 before production actions.
Scope — WORK, OPS, PERF

### PM-B10
STATION · Activation
Preserve 409 until scoped original, timestamp, duplicate claim race, offline recovery, correction and settlement pass on approved hardware. GUARD_034 stays active. Authorized separate activation decision before B8 sign-off.
Scope — STATION, HAND

### PM-SPEC-001
HIGH · PLAT · source fact or deliberate limit · Developer 2 + Tester 4
PARTIALLY_RESOLVED · 0192 and validation/refusal helpers landed. Branch configuration, manual intake, settlement and the supervised end-to-end path remain incomplete.
Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector. Verify: Create platform-intake sale, duplicate and cancel it, process a return, and confirm GL postings and commission clearing on a disposable migrated PG database.
Release dependencies — B1

### PM-SPEC-002
HIGH · QR · source fact or deliberate limit · Developer 2 + Tester 4
CONFIRMED_OPEN · Upstream corrected QR integration boundaries only. Revocable guest publication and order admission remain missing.
Allocate the 024 migration number after reconfirming the journal head, then implement publication/revocation and guest boundaries per spec before any submission path. Verify: Attempt guest order with revoked publication (expect denial), replay a consumed token, and verify concurrent duplicate submission rejection.
Release dependencies — B2

### PM-SPEC-003
HIGH · HOLD · source fact or deliberate limit · Developer 1 + Tester 3
DECISION_REQUIRED · G3 is still frozen. Structured hold activation remains excluded pending disposition.
Owner issues authoritative disposition for existing merged hold paths; reconcile the 018/035 ledgers, then verify approved behavior, availability, legacy resume and double consumption. Verify: On disposable migrated PG: resume a held sale once (succeeds), resume again (rejects as double consumption), and confirm new activation still stops per the owner's disposition.
Release dependencies — B3

### PM-SPEC-004
HIGH · LEDGER · source fact or deliberate limit · Developer 2 + Tester 4
PARTIALLY_RESOLVED · Variance locking landed. Stock ledger, costing, material consumption and integrated 035 evidence are incomplete.
Reconcile minimum Release-1.0-Core inventory obligations with 035 and either schedule the ledger foundation or record an explicit owner-approved scope change. Verify: Demonstrate a physical and monetary reversal (production consumption then reversal) against the ledger with FIFO layer consumption on disposable migrated PG.
Release dependencies — B4

### PM-SPEC-005
HIGH · STATION · source fact or deliberate limit · Developer 1 + Tester 3
BLOCKED · Original print paths and hooks exist. Activation still intentionally returns 409. Scoped timestamp regression is open.
Preserve the gate through settlement/correction/offline/original-print acceptance (022 tasks 442-452), then plan enabling as one coordinated change with the owner. Verify: After enabling: verify exactly one General station per branch, rollback restores disabled state, branches stay independent, and mixed legacy tickets route correctly.
Release dependencies — B10, B8

### PM-DB-001
HIGH · PLAT · source fact or deliberate limit · Developer 2 + Tester 4
PARTIALLY_RESOLVED · 0192 committed for PLAT, no live application inferred. 0193 unassigned at pin. Preserve 0188/0189 and use NNNN until PM assignment for QR.
Keep 0192. Confirm journal immediately before allocating a fresh QR migration and snapshot. Verify: Apply all migrations to a fresh database and to a copy migrated at 0189; both must reach 0192+ with matching snapshots and no drift.
Release dependencies — B1, B2

### PM-DB-002
MEDIUM · CREDIT · source fact or deliberate limit · Developer 1 + Tester 3
CONFIRMED_OPEN · drizzle/0188_customer_credit_tags_block.sql:9 at 5db1a9a1 adds customer_limit_range CHECK (credit_limit >= 0 AND credit_limit < 'NaN') NOT VALID; no later validation migration exists and no legacy-row inventory is recorded.
Inventory legacy customer rows on an authorized copy, then validate via an approved NOT VALID->VALIDATE migration if data is clean. Verify: Run boundary tests (null, zero, negative, valid) against the constraint and confirm VALIDATE succeeds on cleaned legacy rows and fails loudly on dirty rows.
Release dependencies — None recorded

### PM-TEN-001
HIGH · SEC · runtime assurance required · Developer 1 + Tester 3
HISTORICAL_REVALIDATION_REQUIRED · Tenant/privileged split is hardened in code at 5db1a9a1: pool.ts documents a non-superuser tenant role, refuses production startup when DATABASE_PRIVILEGED_URL is missing or equals the tenant URL (pool.ts:3-16,35), and F8B_ROUTE_AUDIT.md exists. The registry's outstanding items (WSR-004 logins, forced-role behavior, candidate login and two-company evidence) remain unevidenced.
Run the 007-era verification matrix (logins, forced role, branch restrictions, owner paths, revoked sessions, pooled reuse) and record the evidence against F8B_ROUTE_AUDIT:1226-1268. Verify: As app_user, attempt cross-tenant reads (expect empty/403), verify revoked sessions fail, and confirm pooled connections never reuse a privileged context across tenants.
Release dependencies — B5

### PM-SEC-001
MEDIUM · ID · risk requiring investigation · Developer 1 + Tester 3
RISK_ONLY · Confirmed per-process design at 5db1a9a1: forgot-password-attempts.ts header states 'The counter lives in the memory of the process' with FORGOT_PASSWORD_LIMIT=3 per hour; a scaled deployment would get per-instance aggregate limits. Generic-response/no-disclosure behavior is preserved.
Establish the replica topology and intended allowance; only introduce shared state (with cross-instance tests) if multi-instance deployment is actually planned. Verify: If shared state is added: hit the limit on instance A and confirm enforcement on instance B, plus window expiry and cleanup behavior.
Release dependencies — None recorded

### PM-FIN-001
MEDIUM · SALE · source fact or deliberate limit · Developer 1 + Tester 3
CONFIRMED_OPEN · Boundary unchanged at 5db1a9a1: sales/route.ts derives idempotencyKey at :1027, reserves only when a key exists (:1303), and branches on !idempotencyKey at :1194; unkeyed ordinary sales have no reservation, so a client retry can create a new operation. Registry marks this an accepted compatibility boundary (station-1.10 C4).
Inventory real callers and verify key persistence across retries, late collections and differing payloads; keep C4 unless the owner changes the contract. Verify: Replay the same unkeyed sale payload twice from one station and document the second sale creation as accepted behavior in the contract test suite.
Release dependencies — None recorded

### PM-FIN-002
HIGH · PROV · runtime assurance required · Tester 2 + operator
HISTORICAL_REVALIDATION_REQUIRED · Payment sandbox journey record exists (docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md) and specs/033 exists at 5db1a9a1, but no link/callback/refund/dispute/payout reconciliation evidence or three-provider duplicate/mismatch/reversal matrix was found in this pass; enabled-vendor setup remains unverified.
Execute the 033 T032-T033 reconciliation matrix (duplicate, late, mismatched, reversal) for all three providers on the approved sandbox scope; confirm vendor enablement separately with Ops. Verify: Force a duplicate webhook and a late callback per provider; user-visible paid state and ledger must converge to exactly one settled record with a matching reversal path.
Release dependencies — B6

### PM-TEST-001
MEDIUM · CREDIT · source fact or deliberate limit · Developer 1 + Tester 3
HISTORICAL_REVALIDATION_REQUIRED · Recheck fixture ownership and dependency cleanup in isolated PostgreSQL. A missing direct cleanup string does not prove a foreign-key failure.
Reproduce in the authorized isolated fixture before changing cleanup order. Verify: Test teardown must leave zero orphan rows for the tenant and the original race outcomes must still reproduce across two interleaving runs.
Release dependencies — None recorded

### PM-TEST-002
HIGH · SALQA · historical limitation · Tester 2
PARTIALLY_RESOLVED · 033 upstream recorded 112/118 closed. Remaining T033, T069, T100, T116–118 require adoption evidence here.
Recover or formally reconcile the missing receipts; arm device timing, verify 032 payroll PG races and salary evidence; record tested head and fixture cleanup. Verify: Rerun the 032 payroll race suite (52 interleavings) green and attach device-timing evidence for 033 acceptance tasks with the tested commit recorded.
Release dependencies — B7

### PM-TEST-003
HIGH · RESTQA · runtime assurance required · Developer 1 + Tester 3
CONFIRMED_OPEN · AC-092/093 timestamp assertion failed twice. Also missing integrated device and channel evidence. Do not infer a production defect from failure alone.
Raw batch timestamp is three hours behind projection in the observed case. Check interpretation of timestamp vs timestamptz and retest AC-092/093 in Kuwait and UTC. Do not suppress the assertion. Verify: A dinner-service run must show identical numbers on display, station print and replay after forced disconnect, with zero duplicate ticket numbers across stations.
Release dependencies — B8, B10

### PM-OPS-001
HIGH · OPS · source fact or deliberate limit · Ops + Tester 3
CONFIRMED_OPEN · Unchanged at 5db1a9a1: health/route.ts returns constant status 'ok' with version fallback '1.0.0' while package.json is 1.0.7; railway.json sets healthcheckPath /api/health, so Railway liveness proves neither schema nor job readiness. No readiness probe or job-lag endpoint found.
Keep cheap liveness; add bounded schema/role readiness, real version reporting and separate job-lag monitoring; verify the missing-table, disconnected-DB, old-schema and healthy cases. Verify: With a dropped table, stopped DB and old schema, readiness must fail fast while liveness stays cheap; healthy case returns the real package version.
Release dependencies — B9

### PM-OPS-002
MEDIUM · WORK · risk requiring investigation · Ops + Tester 3
RISK_ONLY · Confirmed at 5db1a9a1: server.ts runs a serial 5s deposit sweep with generic '[Server] Deposit worker failed' logging (lines ~442-449); ordered bounded tenant scans and generic failure logging can obscure backlog or delay other tenants. No oldest-due/stuck-lease/failure-reason instrumentation found.
Instrument oldest due, stuck lease, failure reason and throughput without PII; test a persistent backlog and one failing tenant before changing scheduling. Verify: With one poison tenant, other tenants' deposits must still settle within SLA and logs must identify the failing tenant and reason without PII.
Release dependencies — None recorded

### PM-OPS-003
HIGH · OPS · runtime assurance required · Ops + Tester 3
HISTORICAL_REVALIDATION_REQUIRED · Docs exist at 5db1a9a1 (DEPLOY_DOKPLOY.md, PG18_UPGRADE_RUNBOOK.md and ATTACHMENTS_PRIVATE_ROLLOUT references), but the actual target, private delivery, restoration rehearsal and active-job evidence live outside Git and remain unconfirmed; G8 owner gate still applies to any production action.
Authorized Ops confirms target, update trigger, credential separation, CDN denial, monitoring, restore and rollback rehearsal; record findings before requesting G8. Verify: Perform one full restore rehearsal to a staging target from production backup and time it; document rollback trigger thresholds before any G8 request.
Release dependencies — B9

### PM-PERF-001
MEDIUM · PERF · historical failure · Tester 2 + operator
HISTORICAL_REVALIDATION_REQUIRED · PERFORMANCE_AUDIT.md exists at 5db1a9a1 recording repeated navigation delays (audit lines 12-22 per registry); current latency on the 5db1a9a1 tree is unknown and no reprofile results were found.
Reprofile the cited journeys under representative network latency on the current head; remove only confirmed duplicate sequential reads without weakening permission freshness. Verify: Re-measure the same journeys before/after; navigation must improve or stay flat and permission checks must remain enforced (negative test for unauthorized navigation).
Release dependencies — None recorded

### PM-PERF-002
MEDIUM · OPS · historical failure · Developer 1 + Tester 3
FIX_PRESENT_UNVERIFIED · Mitigation has evolved at 5db1a9a1: ci.yml documents the OOM history (default ~4GB OOMed 2026-12-13 PR #191 raised to 6144; 6144 OOMed at 191s on Draft PR #447) and now typechecks with NODE_OPTIONS --max-old-space-size=8192; nixpacks.toml keeps 6144 for build only. Cross-checked cold/warm comparison on a target-sized worker is still missing.
Compare cold/warm full checks and the production build on a target-sized worker; keep strictness and only isolate costly types after profiling. Verify: Full tsc and next build must pass under the documented budgets on a spec-representative runner, with peak heap recorded below the limit.
Release dependencies — None recorded

### PM-UI-001
MEDIUM · CAT · source fact or deliberate limit · Developer 1 + Tester 3
CONFIRMED_OPEN · Confirmed at 5db1a9a1: items/route.ts silently caps all=true at 1000 ('const limit = all ? 1000 : ...') with no pagination metadata, and src/app/c/[slug]/stock/departments/page.tsx fetches '/api/items?all=true' directly; large catalogs can silently lose entries.
Move affected consumers to paged retrieval with deterministic tie-breaks; test 1001 items, equal names and both languages while preserving array callers during transition. Verify: Seed 1001 items with duplicate names in both languages; every item must appear in the department stock view with stable ordering across page loads.
Release dependencies — None recorded

### PM-UX-001
LOW · KDS · historical limitation · Tester 2
HISTORICAL_REVALIDATION_REQUIRED · Design-history item: the cited 004-spec KDS image (T093, dense control stack above orders at 390px) corresponds to the specs/004-kitchen-ticket-printing and restaurant stations journey images that exist at 5db1a9a1; no recheck against the current layout was found.
Recheck the current KDS layout at 390px under live workload and with a keyboard attached; prioritize order visibility if density is confirmed. Verify: At 390px with 20+ live orders, the newest order card must remain visible without scrolling past controls, and ticket actions must be reachable one-handed.
Release dependencies — None recorded

### PM-ARCH-001
MEDIUM · SALE · source fact or deliberate limit · Developer 1 + Tester 3
RISK_ONLY · Sales, POS and returns share transaction ownership. Concentration does not establish a runtime failure.
Extract one pure calculation at a time under parity tests, preserving lock order and the single transaction boundary. Verify: Each extraction slice must show byte-identical sale/return outcomes on a parity fixture corpus and preserve deadlock-free lock order under the existing concurrency suites.
Release dependencies — None recorded

### PM-DOC-001
HIGH · ID · source fact or deliberate limit · PM + owner
FIX_PRESENT_UNVERIFIED · Old conflicting login paragraphs are absent from the protected short entry points. Verify current split login instructions against a disposable environment.
Fix both references to separate privileged vs tenant logins, confirm the actual recount function name against migrations, and document disabled-recount behavior; compare migration 0138 with production login checks. Verify: Start server.ts with a non-bypass tenant URL: startup must proceed for the tenant pool and refuse only the invalid privileged pairing, per the documented checks.
Release dependencies — None recorded

### PM-DOC-002
LOW · WEB · source fact or deliberate limit · PM + owner
FIX_PRESENT_UNVERIFIED · Protected README refers to the pinned .nvmrc and setup guide. Repeat clean onboarding and role preflight.
Align setup, default seed and two-role prerequisites with a single maintained example; validate on an isolated fresh checkout. Verify: On a fresh isolated checkout, follow only the README: Node 24, seeded default tenant, two roles, and the six business types render consistently.
Release dependencies — None recorded

### PM-AI-001
MEDIUM · OPS · source fact or deliberate limit · PM + owner
DECISION_REQUIRED · Routing precedence is clear in G4. Separate owner-ratified constitution wording alignment remains.
Open the authorized governance PR to align constitution Section VII and Development Workflow wording; verify no conflicting live routing and preserve reviewer independence. Verify: After the PR, no document may name superseded routing as binding; a routing-conflict grep across constitution/MODELS/AGENTS/CLAUDE must return only historical, clearly-marked references.
Release dependencies — None recorded

### PM-AI-002
LOW · OPS · source fact or deliberate limit · PM + owner
FIX_PRESENT_UNVERIFIED · The protected CLAUDE adapter imports AGENTS. The repeated binding table is absent in both. Documentation scope only.
Keep one binding table. Recheck after instruction edits. Verify: Confirm adapter import and absence of duplicate tier tables.
Release dependencies — None recorded

### PM-AI-003
MEDIUM · OPS · risk requiring investigation · PM + owner
DECISION_REQUIRED · Unified policy exists (docs/delivery-pipeline.md, G4/G8 ratified 2026-12-25, tiers at lines 15-23 and review rules at 35-52) but trigger definitions for when new-station/full Spec Kit requirements apply to routine changes, and accepted evidence reuse between tiers, remain undefined; registry warns repeated gates can delay work.
Define tier triggers and accepted evidence reuse; measure wait time versus review value by tier; any change to mandatory reviews needs explicit owner approval. Verify: After the decision, two sampled routine tasks and two new-station tasks must classify unambiguously under the documented triggers with recorded review wait times.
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
