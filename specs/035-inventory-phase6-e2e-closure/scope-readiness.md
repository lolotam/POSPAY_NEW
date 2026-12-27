# Scope & Readiness Reconciliation — Phase 6 Inventory & Customers closure

This record supports 035 `T009`. The decision review is complete. The three analysis refreshes in §2 remain open, so `T009` stays open.
**Baseline** 2026-12-27 at `8dde52a64671f4eac7c9d978f84dc5b654cc9e89` after PR #525 (035 T001/T003/T007).


**Authority boundary.** This document records status and readiness only. It authorizes no implementation, no migration, no migration-number reservation, no deployment, no model dispatch, and no owner or PM approval. It does not retry, bypass, or re-litigate any frozen or owner-deferred item. Upstream checkboxes remain unchanged; no task is marked here.

## 1. Delivery slot and verified baseline facts

| Fact | Verified value at `8dde52a64` | Source |
| --- | --- | --- |
| Repository tip | `8dde52a64`, merge of PR #525 | `git log` at the object |
| Migration journal tail | idx `192` `0192_restaurant_delivery_platforms` — 193 contiguous migrations `0000..0192`; next idx `193` **unassigned, PM-only** | [integration-evidence.md](integration-evidence.md) §1 |
| 035 task state | 40/238 closed, 198 open. The dated 38/238 header predates T001 and T007. | Count of task checkboxes in [tasks.md](tasks.md) |
| 035 T001 / T007 | Closed — verified at `e1abd3478` by PR #525 evidence | [integration-evidence.md](integration-evidence.md) §1, §3 |
| 035 T003 | Open (partial) — PM70 ownership resolved; `018 T051` observation caveat remains | [integration-evidence.md](integration-evidence.md) §2 |
| 018 task state | 63/159 closed, 96 open; `T067`/`T069` FROZEN at `G3` | `specs/018-units-of-measure/tasks.md` Status header |
| Three baselines | spec/research `3240a520d` (idx 184) · reconciliation `17d4ad85e` (0000..0189) · current head tree (0000..0192) — do not conflate | [integration-evidence.md](integration-evidence.md) §1.2 |
| Migration ledger | `docs/pospay/handoff/BRANCHES-AND-MIGRATIONS.md` stale at 2026-12-21/`073217eb`; update is 035 `T230` | [integration-evidence.md](integration-evidence.md) §1.4 |

**No migration reservation is made or implied.** Inventory `NNNN_*` stems stay placeholders; the conditional `019` then `032` priority is already consumed in the landed chain (`0185` service charge precedes `0186` payroll); the customer foundation landed as `0188` (PR #413).

## 2. Owner decisions (all eight cards closed 2026-12-26) and analyze chains

The [decision addendum](analysis.md) and [owner decision record](../../docs/pospay/handoff/DECISIONS.md) settle the following choices. Each affected station retains its own analysis prerequisites.

| Card | Choice | Pre-implementation action |
| --- | --- | --- |
| 031 D1 / D3 | Option 1 each | Verified within 031 `T001` intake |
| 031 D2 | **Option 2 (NON-DEFAULT)** — supersedes the PM's pre-PR #413 interim Option 1; `0188` immutable, online review objects inert | Round 3 `/speckit-analyze` before 031 `T011–T034` |
| 029 Q7 / Salon interruption | **Option 2 / Option 3 (both NON-DEFAULT)** | Refresh `/speckit-plan`, `/speckit-tasks`, then `/speckit-analyze` |
| 029 Q8 | Option 1 | Same refresh chain |
| 030 C12 / C14 | Option 1 each | Final `/speckit-analyze` pass; retain 006 alignment |

**Analyze chains — actually ran vs outstanding** (verified by artifact presence at `8dde52a64`):

| Chain | State | Evidence |
| --- | --- | --- |
| 035 Round 1 + Round 2 | Ran (2026-12-23, baseline `3240a520d`) | [analysis.md](analysis.md) — Round 2 report and its 12-finding Round 1 remediation matrix |
| 035 addendum | Ran as decision recording (2026-12-26), **not** a new analyze round | [analysis.md](analysis.md) addendum |
| 019 station analyze | Ran (historical; PM decision I01 recorded) | `specs/019-service-charge/analyze.md` |
| 031 Round 3 (D2 Option 2) | **Outstanding** | The [031 analysis](../031-customer-credit-tags-block/analysis.md) records D1–D3 and explicitly requires a new analysis. |
| 029 plan, tasks and analysis refresh | **Outstanding** | The [029 addendum](../029-production-service-materials/analysis.md) closes the owner questions and requires the refresh. |
| 030 final analysis | **Outstanding** | The [030 analysis](../030-variants-price-lists/analysis.md) records decisions and leaves final confirmation pending. |

## 3. Contradictory / obsolete status map

| Stale claim | Location | Controlling evidence | Disposition |
| --- | --- | --- | --- |
| "PM70 remains blocked" | [plan.md](plan.md) Constitution-check row | 035 `T047` closed: PR #435 (`17d4ad85e`) + QA `JOB #41` (6/6 suites 46/46 PASS, 0 unexpected deadlocks) | Obsolete; see [integration-evidence.md](integration-evidence.md) §2.2 |
| Risk row "018 T051 / PM70 — missing isolated proof" | [plan.md](plan.md) risk matrix | Only the `018 T051` isolation half remains (§4) | Half-obsolete; read as "T051 authorization pending" |
| "PM70 remains open" beside a PASS money row | [analysis.md](analysis.md) §6 | Same `T047`/`JOB #41` | Obsolete; tension recorded in integration-evidence §2.2 |
| Round 2 "HOLD for affected implementation", D1 CRITICAL open | [analysis.md](analysis.md) §1–2 | Addendum: all eight cards approved | Superseded for the decision hold only; analyze reruns remain outstanding |
| "All eight inherited product decisions remain open" | [checklists/requirements.md](checklists/requirements.md) Notes | 2026-12-26 update paragraph in the same file | Obsolete sentence |
| 031 `T001` text "Check 019 migration 0184" | `specs/031-customer-credit-tags-block/tasks.md` | `0184` is UOM; 019 landed `0185_restaurant_service_charge.sql`; PM decision I01 superseded the 0184 assignment ([integration-evidence.md](integration-evidence.md) §3.1) | Stale task text; applied history is never renamed |
| 031 `T004`/`T005` written as `NNNN_customer_credit_tags_block.sql` | same file Phase 2 | Landed as `0188` (PR #413, QA `JOB #36`) | Numbering consumed; follow-ups live in 035 `T100`/`T101` |
| Sequence contract "Retire provisional `0185_customer…`" | [merge-and-migration-sequence.md](contracts/merge-and-migration-sequence.md) | No provisional customer number remains on `main` | Historical; satisfied |
| 035 status header cites `17d4ad85e` and 190 migrations | [tasks.md](tasks.md) | The journal now ends at index 192. | Retain the historical baseline for the original evidence. |
| 035 `T008` "retire the provisional customer number" | [tasks.md](tasks.md) Phase 1 | Already consumed | Remaining live content: sequencing record only |
| research "zero new station implementation, 0 checked" | [research.md](research.md) | Baseline predates 6.1-B slices; 018 now 63/159 | Baseline-bound; correction row 01 guards the inference |
| Two `lineKind` vocabularies conflated | `src/lib/pos/cart-quantity.ts` vs `src/lib/db/schema.ts` | `goods`/`service_charge` (sale/GL lines) vs `standard`/`combo`/`item` (cart identity) | Keep apart ([integration-evidence.md](integration-evidence.md) §3.4) |
| `cogs_rounding_settlement` assumed for US6 | 028 planning | Check constraints still admit only `goods`/`service_charge` | Not landed; US6 must not assume it (see the original research) |
| Historical review routing | [plan.md](plan.md) | [Delivery pipeline](../../docs/delivery-pipeline.md) | Use the active review requirements in §8. |

## 4. External gates retained

| Gate | State | Rule |
| --- | --- | --- |
| **`G3` — `018 T067`/`T069`** (035 `T028`/`T030`) | FROZEN at `Rejected("approval request failed")` | Zero retry, bypass, alternate session, parser activation, structured hold rollout; `018 T063` and `src/lib/pos/hold-stock.ts` stay blocked; owner decision required |
| **`018 T051` isolated container** (035 `T003` caveat, `T025`) | Not granted | Explicit owner authorization before provisioning or evaluating its candidate ([verification-review-and-qa-gates.md](contracts/verification-review-and-qa-gates.md) K2); `JOB #38` is not deterministic proof |
| **Race harness thresholds** (035 `T017`) | Proposed | 5,000/30,000 ms await PM confirmation before testing |
| **Recovery access** (035 `T010–T013`) | Pending | Byte comparison runs only after release ([quickstart.md](quickstart.md) §2); patches `7F3898E7`/`408E5668` stay unapplied |
| **PM migration allocation** | Open | idx `193` assigned immediately before need; inventory stems stay placeholders; 024 `T005` QR allocation shares the tail |
| **`G8` hard gate** | Standing | Owner approval always required before production deployments, production migrations/cutovers (`PG 16 → 18`), Dokploy/settings/`autoDeploy`/env changes, secret rotation/disclosure, new spend, irreversible data destruction ([delivery-pipeline.md](../../docs/delivery-pipeline.md) §6) |

## 5. Historic evidence caveats retained

- **`JOB #38`**: `receipt-concurrency.pg.test.ts` `1/1`, `0` deadlocks, exact `24/144/240` pcs / `6.000/36.000/60.000 KWD`, but `Promise.all` with no deterministic barrier and no `pg_blocking_pids` — not deterministic contention evidence (035 `T003`/`T025`).
- **Patches `7F3898E7`/`408E5668`**: unapplied and absent from `main`; a digest prefix cannot establish identity.
- **Recovery worktree** `inv-6-1-uom-b` at `f5305fc0` (56 paths): "No external artifact is a delivery receipt" ([research.md](research.md)).
- **PM `G2` record at PR #413**: D1/D2/D3 Option 1 superseded for D2 by the owner's Option 2; `0188` immutable.
- **Final-head receipt gaps** (`T032–T034`, `T062`): quoted as recorded; nothing here re-proves them.

## 6. Evidence check — `originalPurchaseItemId` (serves 035 `T040` reframe)

The original purchase reference identifies the source of a return. Filling it on an ordinary invoice would misstate that relationship.

- **Model**: [data-model.md:31](data-model.md) — `PurchaseLine.originalPurchaseItemId` is a *conditional* same-tenant source UUID "by conversion or return". Ordinary invoice lines are conversion-sourced and are not in scope for this field.
- **Schema already landed**: `src/lib/db/schema.ts:5831` (nullable uuid), `:5846` tenant composite index, `:5850` composite tenant FK `(tenant_id, original_purchase_item_id) → purchase_items (tenant_id, id)`; migration `0183_units_of_measure.sql:128,456,866` plus an insert-time same-tenant guard (`:1584`) and an **immutability trigger** listing the column among non-updatable fields (`:2132`) — a backfill on ordinary invoices would violate that guard.
- **Return-path writes already exist**: [return/route.ts:732](../../src/app/api/purchases/%5Bid%5D/return/route.ts) assigns `originalPurchaseItemId: line.item.id` on legacy return lines; `:1152` carries the validated payload value into the V1/structured insert; serial paths require it (`:970`, `:1071`); duplicate-claim matching uses it (`:436–438`).
- **Conversion path uses the PO/receipt links instead**: `src/lib/uom/purchase-invoice.ts:235` bills against `purchaseOrderItemId` (+ receipt linkage) and intentionally writes no `originalPurchaseItemId` — consistent with the data model.
- **Tests already exist**: `src/lib/uom/__tests__/purchase-reversal.pglite.test.ts:770,834,1117`, `return-preview.pglite.test.ts:598+`, `src/components/uom/__tests__/DocumentReturnModal.test.tsx:347,568`, `ReturnUnitSelector.test.tsx:311,534`, `src/lib/pos/__tests__/return-cart-preview.test.ts:492–507`, `return-sources.test.ts:923` (refuses a missing reference with `UOM_ORIGINAL_LINE_REQUIRED`).

**Remaining 035 `T040` content is evidence reconciliation, not field addition**: keep the return/conversion distinction in citations, verify the recorded writes above against the data-model citation, and treat the field's absence from ordinary invoice paths as expected behavior. Do not recommend adding a return reference to ordinary invoices.

## 7. What can proceed now — readiness matrix

State words: **Proceed** = unblocked for its recorded action. **Conditional** = proceeds after the named internal action. **Blocked** = external gate. **Frozen** = `G3`. Merge eligibility follows the strict order **6.1-B → 6.2 → 6.3 → 6.4 → 6.5 → 6.6 → 6.7**, with 6.8 in its independent PM-assigned slot; early testing does not advance merge eligibility.

| Stream | Scope | Readiness | Conditions |
| --- | --- | --- | --- |
| Scope records | 035 `T009` (this document); `T008` sequencing record (customer-number portion consumed) | **Proceed** | — |
| Analysis refresh | 031 Round 3; 029 plan+tasks+analyze; 030 final pass | **Proceed** (lead actions, outstanding per §2) | — |
| Recovery preservation | 035 `T010–T013` | **Conditional** | Recovery-access release; private records outside PRs |
| Overlap reconciliation | 035 `T014` (seven 018/031 overlaps), `T015` (nine lay-cash intersections) | **Proceed** for read-only comparison | Writer recorded at dispatch (§8); never wholesale replacement ([shared-surface-coordination.md](contracts/shared-surface-coordination.md)) |
| Lock audit prep | 035 `T017` | **Conditional** | PM threshold confirmation before testing |
| Playwright discovery | 035 `T018` matcher check for the two `ui-workflows` files | **Proceed** (config check) | Nonzero listing required once authored, before `T106`/`T174` |
| US1 purchase side | `T026` remainder: `018 T053` verification (see §9), `018 T061` audit evidence (see §9), `018 T062` receipt/billing half; `T040` reconciliation (§6); final-head receipts `T032–T034` | **Proceed** (see per-item notes) | Zero-migration (reuses `0183`/`0184`); standard checks and review tier per [delivery-pipeline.md](../../docs/delivery-pipeline.md) still apply |
| US1 availability & serials | `T029` `src/lib/uom/availability.ts`, `T031` reservations route | **Proceed** except frozen portion | `hold-stock.ts` untouched while `G3` stands |
| US1 concurrency | `T025`, `018 T039`/`T113` and remaining PG suites | **Blocked** | `018 T051` authorization not granted |
| US1 hold persistence | `T028`/`T030` (`018 T067`/`T069`) | **Frozen** | `G3`; excluded from MVP |
| US1 checkout/returns/UI/reporting | `T045–T058` remainders | **Conditional / Proceed in part** | `T043` awaits `018 T107`; `T062` full closure needs post-`T106` cancellation cases; gates at `T058` |
| US2 / 6.8 | `T059` intake+analyze rerun; reproductions `T060–T064` (`T063` deferrals stand); implementation `T086–T094`, `T096`+`T102` joint Neon 5, `T093` verified bank settlement, `T100`/`T101` parity | **Conditional** | After the `T059` rerun; `T106` also needs `T018` |
| US3–US6 / 6.2–6.5 | `T107` F01 resolution + critique, red fixtures; later streams' entries | **Proceed** (documentation + red tests); **Conditional** for implementation | Migrations need PM numbering; merge order applies; US6 must not assume `cogs_rounding_settlement` |
| US7 / 6.6 | `T175` refresh chain | **Proceed** (refresh); **Conditional** (implementation) | After the refresh |
| US8 / 6.7 | `T195` final analyze pass | **Proceed** (analyze); **Conditional** (implementation) | Merge after 6.6; 006 alignment |
| US9 / Track 9 | `T216–T238` | **Blocked** | Consumes all eight integrated stations |

## 8. Routing reconciliation (G4/G8 vs historical) and writer assignment

- **Active policy**: [delivery-pipeline.md](../../docs/delivery-pipeline.md) — owner-ratified 2026-12-25. Manager classifies Light/Medium/Heavy (risk overrides size; stock/money paths are Heavy). Medium/Heavy require an independent test author from a different model family and dual independent cross-family `--read-only` review (default `GPT-6.2 Sol High` + `Gemini 4 Neon High`), owner approval for each shared round beyond three, P0/P1 block merge, optional `@codex review` when available, with all blocking findings resolved. `G4` lets managers merge routine PRs once CI, required reviews, and applicable real PostgreSQL `18.7` QA gates pass with no hold. Spec Kit is proportionate (Medium) / full (Heavy).
- **Assignment**. Check provider availability, effort and family separation before dispatch. Retain the cross-family plan debate for Heavy work and record the actual participants and outcomes.
- **Writer assignment happens at dispatch only.** No standing writer exists for any shared path. At dispatch the PM records writer, base, paths, intent and consumer tests per [shared-surface-coordination.md](contracts/shared-surface-coordination.md); this document pre-assigns no one. Migration numbering remains PM-only at allocation time.

## 9. Highest-priority unblocked implementation slice (for PM decision)

**Recommended slice — "6.1-B purchase-side evidence reconciliation"** (one scoped PR, zero migration, none of §4's owner gates touched; standard checks, review tier and QA gates per delivery-pipeline still apply):

| Item | Task | Verified-actual work |
| --- | --- | --- |
| 1 | 035 `T040` | Evidence-first reconciliation per §6: cite return writes ([return/route.ts:732](../../src/app/api/purchases/%5Bid%5D/return/route.ts), `:1152`) and conversion links (`purchase-invoice.ts:235`) separately; confirm the immutability guard and existing tests; record the ordinary-invoice absence as expected. No field addition. |
| 2 | 018 `T053` remainder | `src/lib/uom/cost.ts` already landed (PR #418). Remaining: verify scoped `purchaseOrderId` resolution and `cifCurrency` isolation in the three existing routes `src/app/api/vehicle-imports/route.ts`, `.../[id]/route.ts`, `.../[id]/calculate-tax/route.ts`. Verify first; change only what a failing test proves missing. |
| 3 | 018 `T061` remainder | `src/lib/audit/purchase-audit.ts:47` already links stock movements to sources (PR #418). Remaining: extend audit evidence with selected units, accepted conversion factors and original commercial values, per the recorded partial note. No separate inventory ledger. |
| 4 | 018 `T062` (partial) | Collect receipt and billing results. The combined final-head receipt remains open until 018 `T106` cancellation checks run. |

Keep the separate work-order, estimate, layaway and guard checks in 035 `T032–T034` outside the purchase evidence change.

## 10. Remaining decisions

| Decision | Owner |
| --- | --- |
| Confirm race harness thresholds at `T017` | PM |
| Release recovery access for `T010–T013` | PM/owner |
| Grant or withhold `018 T051` container authorization | Owner |
| `G3` release decision for `018 T067`/`T069` | Owner |
| Assign idx `193` (and 024 `T005` QR) at need | PM |
| Approve and slot the recommended slice; classify its tier per delivery-pipeline (stock/audit paths trend Heavy) | PM |
| Run the three outstanding analyze chains (§2) | Lead |

## 11. Evidence index

- Object `8dde52a64` (PR #525) for all spec/doc reads; working tree at the same commit for source reads.
- 035 package: [spec.md](spec.md), [tasks.md](tasks.md), [plan.md](plan.md), [analysis.md](analysis.md), [research.md](research.md), [quickstart.md](quickstart.md), [checklists/requirements.md](checklists/requirements.md), [contracts](contracts/merge-and-migration-sequence.md), [integration-evidence.md](integration-evidence.md), [data-model.md:31](data-model.md).
- 018: `specs/018-units-of-measure/tasks.md` rows `T053`, `T061`, `T062` and Status header.
- Owner decisions: `docs/pospay/handoff/DECISIONS.md`, `specs/029…/spec.md`, `specs/030…/spec.md`.
- Routing: `docs/delivery-pipeline.md` (G4/G8, 2026-12-25).
- Source evidence: `src/lib/db/schema.ts:5831,5846,5850`; `drizzle/0183_units_of_measure.sql:128,456,866,1584,2132`; `src/app/api/purchases/[id]/return/route.ts:436,732,970,1071,1152`; `src/lib/uom/purchase-invoice.ts:235`; `src/lib/audit/purchase-audit.ts:47`; test files listed in §6.
- `drizzle/meta/_journal.json` tail idx 192.
