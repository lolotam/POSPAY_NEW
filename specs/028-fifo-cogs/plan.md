# Implementation plan — 028 FIFO COGS (6.5)

**Conditional draft · 2026-12-19 · Heavy · No implementation clearance**

[Specification](spec.md) §§1–3 and 8–13 govern behaviour. [Tasks](tasks.md) name the failing tests, writers and gates. The PM supplied choices for drafting while the owner was unavailable. Under Constitution VII the lead must record confirmation, settle the 025 extension and reconcile 027 before accepting this plan. No owner approval is implied.

## Phase 0 — Integration baseline

Use `pospay/main` at `dd8db729c79f393e3382f94ef127fa62810d3ee7` for the design. All three binding directories exist there. At integration compare actual schemas, handlers, account setup, ledger constraints and tests with these contracts. Resolve any missing prerequisite in its owning station before wiring the dependent path. Keep 6.5 prospective.

| Contract | Reuse | Change at FIFO activation |
| --- | --- | --- |
| `specs/018-units-of-measure/` §§ on conversion, allocation and FR-029 | Exact accepted quantity and acquisition, per-source invoice and split ownership, previews, return caps and tender rules | Replace weighted issue valuation only. Preserve conversion evidence, revenue and historical recognised cost. |
| `specs/025-stock-ledger/` W01–W20, FR-027–034, FR-061, FR-077, FR-080–082 | Single posting transaction, authoritative positions and balances, locks, linked compensation, account identity and independent GL | Replace issue cursor with per-layer intervals. Extend 025 for the distinct monetary correction in spec §3.8. Keep physical D and unique voucher invariant unchanged. |
| `specs/026-batches-expiry/` FR-015, FR-021, FR-024, FR-027 and plan “Deficit settlement” | Eligibility, original allocations, settlement and release order, quarantine, lot and serial scope | Financial allocations follow warehouse FIFO. No cost disclosure through batch APIs. |
| `F:/Dev/Worktrees/POSPAY_NEW/inv-6-4-waste/specs/027-waste-stock/` draft FR-026, FR-032–038, FR-047 and contracts/waste.md | Disposal, linked return, protected supply, correction, made decisions, location and expense ownership | Replace weighted issue cost only. Recheck owner-confirmed behaviour first. |

Use Next.js 16 App Router, React 19, TypeScript, Drizzle and PostgreSQL 18. No new service, valuation switch, client-side pricing authority or runtime dependency. Before coding read the relevant installed Next.js guide. For UI follow AGENTS.md, the ui-sdk and responsive-design skills and installed SDK guides. Recheck spec §1.3 paths, import and alternate writers on the integration head. Pin actual symbols and graph evidence in the lead's brief.

## Constitution Check

| Principle | Before approval and again at handoff |
| --- | --- |
| I | Tenant context, explicit tenant and branch predicates, composite references, RLS and two-tenant PGlite cases throughout. Validate every supplied ID. |
| II | Bigint minor units, exact ratios, half-up per line, scale-three storage, GCC precision from `src/lib/money/currencies.ts`. Existing import exception only. Reproduce the old wrong amount first. Preserve server totals, open shifts, one drawer effect, posting mode, tender caps and Customer Advances. |
| III | Red tests before implementation, real persistence, throwaway PostgreSQL only for genuine races. Four gates before review. |
| IV | PM-numbered contiguous journal entry, newer timestamp, transaction-compatible additive SQL, idempotent data change disclosed in PR. |
| V | Localised Arabic and English, RTL and LTR, Latin digits, Gregorian tenant-local time, responsive ui-sdk migration only on touched screens. |
| VI | Local isolated fixtures only. No secrets or production changes. Only the lead may publish to `pospay`. Ops owns read-only post-merge verification. |
| VII | Pending decisions prevent approval. Lead owns Spec Kit sequence, single plan critique, briefs, gates and commit. Independent test writer, different-family read-only heavy review and debate, three local rounds maximum absent owner approval, then GitHub Codex bot. |

## Phase 1 — Failing examples and design boundaries

Write T002–T015 before schema or behaviour changes. Capture a red regression with F where a current 1.500 rate charges 18.000 for twelve instead of 14.000 KWD. Show the historical margin changes after repricing on the old reader. Exercise C across 24 individual calls, one call, 1 + 23 and 12 + 12. Use an independent integer oracle and persisted row assertions rather than computing expectations with the production helper. Add controls for 9.996 and 9.992 partial releases, sub-minor costs, exact zero, three-decimal quantities, all GCC precisions, rollback and integration-head writers. Keep earlier weighted examples for pre-cutover data.

## Phase 2 — Persistence and activation

Extend `src/lib/db/schema.ts` and one PM-numbered `drizzle/NNNN_fifo_cogs.sql` plus `drizzle/meta/_journal.json`. NNNN denotes the next assigned number. No manual SQL, wrapper transaction, applied migration edits or destructive setup. In this plan a key means tenant, item and warehouse. Use UUID identities, exact base thousandths (`numeric(12,3)` within inherited bounds), `numeric(16,3)` amounts, company currency, bigint positions and integer ordinals. Check nonnegative magnitudes, positive segment quantities, signed deltas, permitted source kinds and paired nullable references. Keep raw numerators and denominators exact. Validate totals and bounds at commit under the protected key.

| Persisted evidence | Ownership, constraint and reader |
| --- | --- |
| `fifo_boundaries` | Unique key, last legacy position, timestamp, quantity, valuation evidence/version, A and V. Absence on a new empty key is resolved under the 025 absent-key lock. Used by activation and audit. |
| `fifo_layers` | Immutable opening, acquisition, restock or destination segments. Unique key plus source event and ordinal. Save effective order, parent interval, quantity, cost ratio and A/V. Index by key, position, ordinal and ID. |
| `fifo_allocations` | Movement plus ordinal unique per tenant, source interval and quantities, A/V, sale line, split, ingredient or part owner, transfer leg and inverse links. Distinguish consumed, restored, transit, lost and compensated shares. Reconstruct available intervals and effective entitlements from origin plus signed events, never edit history. Index source, movement and transfer links. |
| `fifo_deficits` and `fifo_settlements` | Unique opening or issue draw, provisional snapshot, posting order. Match draw to incoming interval with ordered quantity, both basis shares, 026 event where applicable and release link. Unique per accepted match/release ordinal. Check live totals cannot exceed either source. |
| `fifo_cost_adjustments` | Immutable settlement or Q3 basis bridge with spec §3.8 identity, sale or supplier line snapshot, commercial credit where relevant, matched values, signed differences, policy, period, original account IDs, ordinary expense-leg link, monetary voucher and inverse. Unique posting per economic share, separate from the physical voucher FK. Allow measured zero or suppressed entries without zero vouchers. Index both source and voucher. |

Prefer existing source and event identities over duplicate copies. Store tenant-scoped durable IDs and numbers for deletable sources via 025 evidence. Use composite tenant/key FKs to immutable parents, never a live FK that prevents eligible document deletion. Validate both ends for permitted cross-key transfers or returns. Reject cross-tenant relationships with SQLSTATE `23503`. Deny operational update/delete, enforce forced RLS with USING and WITH CHECK, scoped app grants and existing storage tracking. Enable only the established scoped erasure mechanism. No privileged lookup by bare ID. Defer account FKs to avoid implicit early GL locks. Uniqueness, deferred checks and reconciliation must cover movement quantity, effective allocation sums, zero remaining money at exhaustion and exactly one required voucher.

**Cutover.** Serialize writers and migration before reading balances. In the single startup migration transaction protect the affected tables in consistent order against legacy writers, identify all keys including zero, verify 025 positions, physical balances, 026 state and authoritative valuation. Snapshot outstanding transfer intervals, active claims and historical return sources without reissuing them. Use remaining exact A/V first, otherwise only a proven stored rate with equal A/V. Write one boundary and at most one opening layer or deficit per key. No new movement, counter, COGS, voucher or historical reprice. Retain verified inherited discrepancies in the opening bridge. If a required basis conflicts or is absent, abort atomically before activation. Surface the key only through scoped readiness diagnostics (`409 FIFO_OPENING_VALUATION_UNRESOLVED`). Do not serve mixed legacy and FIFO writers. On retry compare existing boundary identities and original snapshots, never reseed from today's remaining stock. Rollback on failure leaves the old consistent state. After commit use reviewed forward corrections only.

## Phase 3 — Transaction and accounting

1. Extend 025 `src/lib/inventory/stock-posting.ts` and `stock-locks.ts`. Resolve tenant, actor, membership, branch, warehouse and parent operation permission inside `withAuthTenantTransaction`. Use `withTenantTransaction` for scoped non-route work. Validate strict bodies via `validateBody()`. Reject protected fields before stripping. Reauthorise supported replay and project it anew. Keep W13, generic stock and HTTP key precedence (§11). Discover all sources, competing commitments, draws, historical accounts and keys before locking.
2. Follow spec §9 and `docs/pospay/LOCK_ORDER.md`. Preserve shift, branch and appointment locks, 018 source order, work orders, sales then purchases, 027 waste evidence at 6a, users, customers and suppliers, gift cards, counters and inventory namespace. Lock all items, UOM, all sorted stock advisory keys including absent rows, then all stock rows and 026 evidence. At **11c.2** protect boundary, supplies, draws, transfers, issue entitlements and settlements in that global sub-order across sorted keys. Then serials and cost history at 11d. Rediscover on drift in a fresh transaction. Never lock the original sale late when receipt discovery finds a deficit.
3. Validate reservations and physical eligibility before valuation. Apply lines in accepted posting order with one evolving queue per key. Compute a complete in-memory posting plan. No tracked writes until stage 12. Insert evidence and document rows under `tenant_usage` discipline. At 13 protect settings, fiscal years FOR KEY SHARE, then the sorted union of accounts and parents FOR NO KEY UPDATE, including historical reversals, WIP, waste, PPV and 5910. Revalidate then write GL. Any failure rolls back the parent operation, including cash and idempotency result. Publish only after commit.
4. Reuse 025 contention handling, bounded whole-operation restart, lock timeout and error mapping. Return `503 STOCK_LOCK_TIMEOUT` for exhausted lock waits, `409 STOCK_CONCURRENCY_CONFLICT` for unresolved retryable conflicts. No partial recovery or successful result from an aborted attempt.

### Allocation and compensation

Implement pure interval arithmetic in `src/lib/inventory/fifo-allocation.ts` and persistence in `fifo-posting.ts` beside it. Apply spec §§3.2–3.7 before aggregating to one 025 movement. Keep the actual interval boundaries for partial releases and transit. For a true void reopen only owned intervals at their original order. Restocks create a bounded segment at return position. Keep split and recipe entitlements separate. Rebase only remaining A/V and quantity on an out-of-order release. Distinguish zero, pre-Q7 evidence and missing post-cutover history. Do not reset an unrelated issue cursor.

Use `fifo-settlement.ts` for oldest-first matches, live-link release before unmatched cancellation, rematch and provisional/actual cost differences. Preserve 026 event order and eligibility, including same-key release and reserved 027 disposal. For each release enforce the live draw bound in FR-043 and a disjoint interval against its source under the stock lock. A retry resolves to that accepted release, never a new ordinal. Split both saved bases first and derive the released residual from the shares. No artificial movements. Use `fifo-compensation.ts` for source caps, Q2, Q3 and exact inverses. Read both return previews in one consistent scoped snapshot through the same resolver as posting. Recheck under lock on commit. Expose financial detail only with separate cost access.

### GL boundary and PPV setup

- Extend `src/lib/inventory/stock-rounding.ts` and `src/lib/accounting/stock-rounding.ts` under the approved 025 change. Enforce independent unique references for physical movement D and monetary correction −ΔR. The latter accepts only a persisted actual-versus-historical share or its linked inverse. It cannot take a movement as its posting key. Zero creates no voucher. Post signed legs exactly as spec §§3.4, 3.8–3.9 even if ordinary posting is suppressed. Require dedicated mapped 5910 and Inventory, no fallback. Validate those first.
- Pass exact A into `src/lib/accounting/auto-post.ts` and plan the complete union in `gl.ts`. Q1 appends ΔA to the same sale's COGS and preserves its posting status. On Q3 use the historical purchase reversal plus signed P against Inventory only for eligible substitution. Preserve commercial components, never expense P twice. Keep one explicit link per ordinary component and verify account, period, currency and balanced totals before posting. Persist suppression and show it separately. Reverse on saved accounts once, excluding independent rounding vouchers from blanket document reversal.
- Extend `default-coa.ts`, `src/lib/setup/create-seed-data.ts`, `src/app/api/accounting/setup/route.ts`, `settings/route.ts` under the same API directory and `src/lib/validation/schemas/accounting.ts`. Create the §3.9 system leaf (proposed 5920, expense/expense_account), setting and composite FK. On initial introduction only, backfill eligible charts under the 025 setup lock. Report skipped tenant-local collisions without changing settings. Validate effective merged settings including edits to other purposes, honour omission and `preserveNullFields`. Reject missing required PPV with `409 PPV_ACCOUNT_UNAVAILABLE`. Never require it for Q1, zero P or unposted ordinary entries.

## Phase 4 — Writer integration

The path inventory in spec §§1.3 and 6 and the writer tasks are cumulative. Every writer shares the same transaction and typed result, including alternate callers.

| Writers | Integration proof |
| --- | --- |
| W01–04, W19–20 | Creation and imports open once. Adjust actual signed changes only. Lock count positions. Protect history from ordinary deletion. Both authorised erasure paths delete dependent evidence in FK order for one tenant. |
| W12–16 | Track posted receipt line versus invoice ownership, including accepted unposted goods. Keep original allowance, batch/serial eligibility, active matches, cancellation and negative return deletion chains intact. |
| W06–07, W09–11 | Resolve POS, sync, layaway and sales-order issue at fulfilment. Establish the sales-order financial owner before adding a GL call. Preserve held commitments, original return previews, void and active-return rules. |
| W08, restaurant and W17–18 | Bind issued split quantities and actual recipe movements once. Preserve commercial reissue and 027 kitchen decisions. Parts use direct COGS or WIP release, never two Inventory credits. |
| W05 and 027 | Reserve without pricing. Carry each shipped interval, receive fully before named loss, restore exact shipment on cancellation. Waste uses FIFO except paired return disposal which uses the protected effective return. |

## Phase 5 — Reads, reconciliation and UI

Extend existing APIs only. Authorise the operation and filter tenant and allowed branch keys before joins, totals, pagination and export. Apply spec FR-066's explicit grant matrix, including `viewReports` for operational valuation and `viewAccounting` for profit and loss. Require source access for linked detail. Keep company-wide audits within 025 scope. Use protected projections for reports, workspace, AI tools, histories, cached replays and realtime. Never add cost fields to a cashier, generic stock or batch DTO. Return decimal strings and durable scoped source IDs only to eligible readers.

Use `src/lib/reports/inventory.ts` for remaining A/V, exposure and effective sale profit. Aggregate each monetary owner once before joining physical children. In `src/lib/accounting/reports.ts` group actual GL legs by posting date, cost centre and classification, retain signed inverse entries, and reconcile to the unpartitioned statement. Separate PPV, waste, 5910 and current-period sale adjustments. Show operational effective cost without rewriting closed financial periods. Do not count open transit twice.

Add a read-only `src/lib/audit/fifo.ts` module to 025 audit. Replay original ratios, positions, signed intervals, claims and matches independently of cached totals. Compare physical, batch and financial quantities, A/V, supplier credit, PPV, physical pair counts, residual counts and GL with the §8 bridge. Report signed differences and scoped origins before pagination, including absent or duplicate links. Never repair. Check 0.001 quantities and the company minor unit.

Update touched report, detail and account-setting screens and exports. Use existing `messages/ar/` and `messages/en/` dictionaries, ui-sdk with preserved props and exports, and tenant currency and time formatting. Verify 390, 820, 1024 and 1440 px in both directions. Keep every column in its own horizontally scrollable table container on phones, smaller type, no page overflow, and touch targets at least 44 px on phones and tablets.

## Phase 6 — Verification and release

Follow T031–T033. Require all earlier regression suites, 025 lock ordering, 026 settlement races, pending 027 integration and spec §13 combinations. Check actual response envelopes, stored evidence and scoped UI. Use local isolated resources only. Report “Data change” for boundary, layers, deficits and PPV setup. No production SQL, cleanup, deploy or secret access. The lead runs the gates and review under `docs/pospay/PIPELINE.md`.

## Complexity Tracking

No exception requested. Separate signed cost evidence is needed because 025 binds each physical pair to one movement and 026 matches have zero net quantity. Q3 needs a distinct expense identity to keep supplier price differences out of rounding and sale profit. A conditional planning draft does not waive Constitution VII. Keep implementation blocked until the recorded confirmations and dependency changes are in place.
