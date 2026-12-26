# Implementation Plan: Phase 6 Inventory & Customers closure

**Branch**: `docs/inventory-phase6-e2e-specs` | **Date**: 2026-12-23 | **Spec**: [035](spec.md)  
**Input**: `specs/035-inventory-phase6-e2e-closure/spec.md` and the eight upstream station packages  
**Status: Owner decisions recorded (2026-12-26); analysis refresh and external execution gates remain open.**

Walid approved all eight Phase 6 cards on 2026-12-26. The non-default choices are 031 D2 Option 2, 029 Q7 Shortage Option 2, and 029 Salon Interruption Option 3. Rerun `/speckit-analyze` before 031 T011–T034 for D2 Option 2. Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` before implementing 029’s two non-default choices. 018 T067 remains frozen at owner gate G3; dependency, review and QA gates still apply.

## Summary

Recover 018 and 031 from preserved evidence, reconcile shared writers with the current base and qualify each station through its original acceptance matrix. Use one physical posting order, trace accepted units through lot and cost ownership, and replace customer commitments with debt exactly once. Preserve a separate customer slot and verify the combined flows in Track 9. [Research](research.md) fixes the baseline, [data model](data-model.md) defines the constrained fields, and [tasks](tasks.md) assigns the 545 obligations without changing upstream checkboxes.

## Technical Context

| Dimension | Selected approach |
| --- | --- |
| Language/version | TypeScript 5, Next.js 16.4.6 package range, React 19.2.3. Read the installed Next.js guides for the affected paths before coding. |
| Primary dependencies | Drizzle ORM 0.45.4 range, Zod 4, next-intl 4, @ui-sdk/react and existing authentication, accounting, POS and offline services. Use the repository lockfile. |
| Storage | PostgreSQL 18, journaled Drizzle SQL, forced tenant RLS, exact decimal storage and bigint minor-unit arithmetic. Existing offline queue and signed receipts. |
| Testing | Jest 30, PGlite persistence, local disposable PostgreSQL 18 only for K2 races, Playwright 1.58.2 range, four orchestrator gates and manual bilingual checks. |
| Target platform and project type | Existing multi-tenant web POS/ERP with browser clients and server routes, six business types. No new service. |
| Performance goals | Enforce the [workload and contention checks](#workload-and-contention-checks), including the 018 T154 limit of 120 seconds per migration or replay. Preserve separate query-count, user-trial and race evidence. |
| Constraints | All seven principles, current authority and owner cards. Private evidence stays separate. No implementation, infrastructure or deployment action follows from this draft. |
| Scale/scope | Eight station specs, 545 open source tasks, two recovery heads, two adjacent overlap reviews and one cross-station release track. All affected screens require eight locale/width combinations. |
## Workload and contention checks

Record fixture size, elapsed time excluding setup, query counts, indexed plans and final balances per run. The following checks retain the upstream tasks and their full acceptance matrices.

| Station and source | Measured checks |
| --- | --- |
| 018 T154, 018 T155 | PGlite, 10 tenants × 1,000 items, 20 legacy labels per tenant, 20,000 balances and 50,000 historical lines. Each migration and replay ≤120 seconds, 10,000 stable mappings, zero drift. At most three catalogue reads per pass for 1, 50 and 500 lines. Record all 15 races in six suites, including separately authorized 018 T051. |
| 025 T094, 026 SC-013 | Compare 501 keys × 10 legacy movements with a no-history control. Verify 501 openings, indexed latest movement, complete audit counts and no history replay on posting. Time a carton split across two batches in under 60 seconds. |
| 027 T006, 027 T055, 027 T056 | Two competing requests for 2 pcs each with one key against 4 pcs, then replay after cache expiry. One issue leaves 2 pcs. At least 9 of 10 users record waste unaided in under 60 seconds. An accountant traces the movement, batch, accounting and applicable correction within 120 seconds. |
| 028 T002, 028 T003, 028 T005, 028 T015, 028 T032 | Rehearse activation twice with unchanged balances and history. Fixture F issues 12 of 20 pcs for 14.000 KWD cost, leaving 16.000 KWD. Fixture C issues 24 pcs in one sale, 1 + 23, 12 + 12 and 24 singles on separate copies, each totaling 10.000 KWD cost. Race activation, settings, settlement and closes in both orders per the QA contract. |
| 029 T015, 029 T003, 029 T017, 029 T024, 029 T035, 029 T040 | Use 100 repeated input rows, one aggregate availability decision per key and no query per unit. Race opposing writers for lock order, last input, reservation, reversal and service disposition. |
| 030 T024, 030 T044 | Compare 1 and 100 basket rows per context. Require one candidate query and one batched general-price read in both, excluding scope and stock checks. Race last-unit and return claims, publication and checkout in both orders. |
| 031 T007, 031 T008, 031 T009 | Compare 1 and 100 invoices. Require one batch allocation read per buyer, no invoice query per list row and one selected-customer quote per settled cart revision. Force both orders of competing HTTP handlers and verify committed exposure. |

For each pairwise K2 race use two independent writer sessions and one observer, one run per acquisition order with a barrier and verified overlap. Retain all additional upstream permutations. Require zero deadlocks, duplicate effects or timeouts in normal runs. For deliberate stock lock expiry require `503 STOCK_LOCK_TIMEOUT` and zero partial effects (027 AC-FR-059.1 and 028 AC-FR-057.4). The cited races set no common millisecond limit. **Proposed test thresholds pending PM confirmation in Phase 2 (035 T017)** are 5,000 ms to observe blocking and 30,000 ms total per race including cleanup. Record actual lock settings separately. These limits govern the harness only and do not change application timeouts or authorize a run.

## Constitution Check

[Constitution v1.1.1](../../.specify/memory/constitution.md). Pre-design checks govern Phase 0 admission. Post-design checks govern the proposed controls after Phase 1. A design pass is not runtime evidence.

| Principle | Before research | After design |
| --- | --- | --- |
| I Tenant isolation | Require authenticated scope and tenant predicates under withTenant/withTenantTransaction or withAuthTenant wrappers. No privileged bare-ID reads. | Composite references, forced RLS, fresh scope before use and replay, two-tenant PGlite tests and both erasure paths specified. |
| II Money correctness | Require exact scale 3 storage, bigint computation, half-up per line, server totals and mismatch refusal. K1 precision and K4 dealership import-only exception preserved. | KWD/BHD/OMR three and SAR/AED/QAR two decimals. Open shift, cash kept per method, at most one GL posting and exactly one when enabled, tender refund caps and excess to advances. 5910 independent, 5500 and COGS separated. PM70 remains blocked. |
| III Test-backed delivery | Reproduce failure first. No weakened tests. PGlite default, K2 only for genuine races. | [QA contract](contracts/verification-review-and-qa-gates.md) requires scoped before/after proofs, isolated races, four gates and renewed evidence after fixes. 018 T051 requires approval. |
| IV Migration discipline | Last verified tail 0184. PM numbers only, no edits to applied history. | [Sequence](contracts/merge-and-migration-sequence.md) retires provisional 0185, requires contiguous chain, single transaction compatibility, idempotent data work and explicit Data change disclosure. |
| V Arabic-first responsive UI | Arabic RTL and English LTR, tenant formatting, eight cases per screen. | 018 T156, contained phone tables, 44 px thresholds, translation keys, Gregorian dates and ui-sdk transition checks included. |
| VI Production and secret safety | No production writes, secrets or private notes in deliverables. | Only pospay remote for authorized later delivery. Exclude .env files and graphify-out. Ops checks are read-only. Separate owner approval for production changes. |
| VII Spec-driven delivery | Eight Phase 6 decisions approved by Walid on 2026-12-26. | Refresh analysis for the three non-default decisions; downstream prerequisites, independent K3 review and PM merge still apply. No waiver or execution approval is inferred. |

## Project Structure

### Documentation (this feature)

```text
specs/035-inventory-phase6-e2e-closure/
  spec.md
  checklists/requirements.md
  research.md
  data-model.md
  contracts/merge-and-migration-sequence.md
  contracts/shared-surface-coordination.md
  contracts/verification-review-and-qa-gates.md
  quickstart.md
  plan.md
  tasks.md
```

### Source Code (repository root, subsequent implementation only)

```text
drizzle/                         PM-numbered SQL and meta chain
src/lib/db/schema.ts             existing tenant schema
src/lib/uom/                     accepted units and source lineage
src/lib/inventory/               posting, batches, waste, FIFO, materials
src/lib/customers/               policy, capacity and commitments
src/lib/pos/offline/             queue, notice and replay
src/lib/pricing/                 scope, publication and exchanges
src/lib/accounting/              posting, settings and payment entries
src/app/api/                     scoped handlers and integration tests
src/app/c/[slug]/                company screens
src/components/                  touched controls and wrapper tests
src/__tests__/                   cross-module ratchets
messages/                        translations
e2e/tests/                       critical and workflow journeys
docs/pospay/                     lock order, handoff and journey evidence
```

**Structure decision**. Retain the single application and its existing mutation owners. Add only evidence used by a current station. Keep policy, physical, valuation and payment facts linked by scoped source identities. A combined receipt is a verification artifact, not a new database or service.

## Station-by-Station Execution & Merge Architecture

Phase 0 reconciles evidence. Phase 1 supplies the model, three contracts and [quickstart](quickstart.md). Phase 2 assigns work. Execute later in scoped PRs following [the queue](contracts/merge-and-migration-sequence.md) and [writer handoff](contracts/shared-surface-coordination.md). Re-read actual integrated dependencies and rerun analysis after material changes.

| Delivery | Boundary and acceptance |
| --- | --- |
| US1 / 6.1-B | Verify landed A. Preserve six commits and the 56-path inventory separately. Restore approved B1/B2 behavior, resolve 018 T051, 018 T071 and PM70 and prove remaining 018 paths. Exclude frozen 018 T067 from MVP. Keep full closure open for unresolved required proofs. |
| US2 / 6.8 | Resolve 031 T001 owner cards. Before allocation, check Neon 1 draft ORM/SQL parity, Neon 2–4 and Neon 6–9 (035 T100). After PM assignment of the number and predecessor, recheck final snapshot, journal chain and catalog parity for Neon 1 (035 T101). Close Neon 5 only on joint delivery of generic restrictions and dedicated policy controls (035 T102). Require all nine and independent review for standalone acceptance. Retest orders, invoices, settlement and offline use after 018, 025–028 and actual 019. |
| US3 / 6.2 | Introduce prepareStockPosting/postStockMovement after verifying 018. Protect all 20 named writers and integrate lock ordering, audit, exact source allocation and 5910 in one transaction. |
| US4 / 6.3 | Activate lot positions with fallback and trace every signed share through receipts, serials, transfers, returns and counts. |
| US5 / 6.4 | Add durable commands, kitchen portion evidence and 5500 classifications. Verify prior consumption and report visibility. |
| US6 / 6.5 | Deliver audit preflight first. Fence incompatible writers, validate and create boundaries without retroactive movement. Reconcile cost adjustments, original shares and close races. |
| US7 / 6.6 | Bind production and service occurrences only after actual 019 and the required plan, tasks and analysis refresh. Share stock, cost, waste and reservation evidence. |
| US8 / 6.7 | Design independently of 029. Merge after 6.6. Verify 019 and 006, exact pricing, publication and linked exchange funding. |
| US9 / Track 9 | Run integrated journey, permission and reversal probes at final head. Compare reports, handoffs, every changed screen and all 11 Arabic walkthroughs under `docs/pospay/user-journeys/<activity>/stations/<number>-<name>.md` and their links in `docs/pospay/user-journeys/README.md` before final status. |

## Pipeline and review ownership

The lead prepares briefs and owns gates, diff acceptance, commits and PRs. The PM owns technical decisions, migration queue, bot request and merge. Implementers never commit. Product, money and behavior questions require Arabic owner cards with recommendation first, date and provenance. Verify model availability before any future dispatch.

**Recorded pipeline.** [PIPELINE.md](../../docs/pospay/PIPELINE.md), including its 2026-12-04 and 2026-12-06 revisions, assigns exploration (read-only), implementation and fixes to mcode `minimax/MiniMax-M3.1-Flash --effort high`. Design and heavy plan critique use Codex `gpt-6.3-astra` high. The separate test writer for MiniMax code and fallback for failed MiniMax runs is `gemini-4-hydrogen-high`. Stage 6 is scripted. Stage 7 uses read-only Codex `gpt-6.2-sol` medium. Stage 7b uses `gemini-pro-orchestrator-argon` after every review.

**Later owner override.** Waleed’s global AGENTS.md, “Delegated model preference” (2026-12-20), sets OpenCode GLM-5.3-Flash, `zai-coding-plan/glm-5.3-flash` with `target.options.variant` set to `high`, for delegated work and supersedes prior implementer and fallback choices. Never launch M4. Preserve separate test authorship, independent K3 review from a different model family and debate. Hold for PM/owner routing if no authorized independent route is available. This draft authorizes no dispatch.

## Risk and blocker mitigation matrix

| Risk | Stop condition | Release owner and evidence |
| --- | --- | --- |
| Recovery loss or duplicate financial logic | Dirty manifest, hashes or overlap intent differs | Lead compares evidence and both consumers against current main. No wholesale port. |
| 018 T067 | Frozen denial | Owner decision only. No retry or bypass. |
| 018 T051 / PM70 | Missing isolated proof or original posting | Owner approves isolated scope. Accounting/payments prove both receivables states. |
| 025 F01 | Historical analysis conflicts with amended contract | Lead documents textual resolution and independent integrated review before 025 T002. |
| 031 T001 | Walid, 2026-12-26. **031 — D1 (Vehicle deposits): Option 1.** Accept verified cash/bank down payment inside the same vehicle sale invoice and leave the remaining balance on the buyer’s credit account; require verified cash with an open shift or confirmed bank collection. Financing terms alone never settle debt. **031 — D2 (Interrupted online commitments after full block lift): Option 2 (NON-DEFAULT).** Resume interrupted online commitments automatically after fresh credit/eligibility checks without separate manual review. Offline `6.8-Q7` review remains mandatory. **031 — D3 (Public/display block reasons on cashier screen): Option 1.** Allow only `contact_management` and `payment_review`. Never reveal private notes or overdue amounts. | Rerun `/speckit-analyze` before 031 T011–T034 for D2 Option 2. |
| 029 C1 CRITICAL / U1 HIGH | Walid, 2026-12-26. **029 — Q7 Shortage (Material shortage at appointment confirmation): Option 2 (NON-DEFAULT).** Confirm the appointment, reserve only available stock, and record a pending shortage deficit alert for manager replenishment before execution (e.g., reserve 40 ml and alert for 60 ml missing). **029 — Q8 Partial Refund (Unrecovered cost reclassification 5100 to 5500): Option 1.** Resolve the whole service occurrence’s material disposition once at the first accepted linked quantity refund; do not duplicate reclassification on subsequent refunds. **029 — Salon Interruption (Service stopped after `arrived`): Option 3 (NON-DEFAULT).** Allow direct cancellation after `arrived`, returning 100% of reserved materials to stock by default; log any wasted or consumed portion manually later via 027. | Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` before implementing 029’s two non-default choices. |
| 030 C12 / C14 CRITICAL | Walid, 2026-12-26. **030 — Finding C12 (Mapping edit while price list published): Option 1.** Allow unit/factor edits, automatically invalidate affected published price-list rows, and fall back to Q5 pricing for new sales until republication. Preserve already accepted invoices and offline snapshots. **030 — Finding C14 (Exchange correction): Option 1.** Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal. | Confirm with a final `/speckit-analyze` pass before implementation and retain 006 alignment. |
| 019 and numbering | Assumed discriminator, provisional number or stale snapshot | PM verifies actual service_charge/lineKind, 006 alignment, queue and predecessor. |
| False closure | Overlapping runs, missing reviews, stale checks or draft journeys | Lead ties every claim to revision, reviewer and proof. Ops verifies deployment read-only. |

## Complexity Tracking

| Scoped exception or constraint | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| K2 local disposable PostgreSQL 18 for 018 T051, 018 T155 and genuine cross-session races only | Prove real blocking and ordering for competing handlers, settings and closes. | PGlite cannot establish independent backend lock waits. Promise scheduling alone gives no blocking evidence. |
| Separate 031 standalone and combined checkpoints | Protect independent remediation while stock and service contracts land. | A single early pass cannot test future dependencies. |
| Manual template resolution for this documentation package | Explicit brief directs use of repository templates on Windows without WSL setup. No presets or extension hooks exist. | Script-driven setup could cross the assigned write boundary. |

No constitutional exception is requested. The required analysis refresh and remaining external gates block affected execution under VII.
