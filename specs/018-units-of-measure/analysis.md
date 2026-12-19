# Specification Analysis Report — Station 6.1, units of measure

**2026-12-19 · /speckit-analyze · post-critique pass**

Reviewed the revised [specification](./spec.md), [plan](./plan.md) and [tasks](./tasks.md) against Constitution v1.1.1, `CLAUDE.md`, `docs/pospay/LOCK_ORDER.md` and the stage 3 critique. Source baseline `51fc437c3078e8750fc9409739e5cecf36cfe59b`. The prerequisite check resolved `specs/018-units-of-measure` with `tasks.md` available, using the resolver’s `--no-persist` option in memory. No extension hooks or standalone `data-model.md` were present. Field checks used plan §1. Separate data-model citation checks do not apply.

## Findings

| Scope | Blocker / Critical | High | Medium | Low |
|---|---:|---:|---:|---:|
| Revised 6.1 artifacts | 0 | 0 | 0 | 0 |
| External 6.2 handoff | 0 | 1 | 0 | 0 |

| ID | Category | Severity | Locations | Summary | Recommendation |
|---|---|---|---|---|---|
| I01 | Cross-station inconsistency | HIGH | 025 spec FR-081, plan L379–381, tasks T008 vs 018 spec L1929–1950, plan §3.7 and tasks L842–851 | At `pospay/inv/6.2-ledger-spec` revision `f4b5cf0560640849ce71cccf063b2d61bc187d65`, the draft uses `defaultStockRoundingAccountId` and allows number-based resolution when unset. Its refusal already uses 409. | Before implementing 6.2, align its three documents to the owner’s dedicated 5910 mapping, composite tenant FK and fail-closed handoff below. Only 018 was in edit scope. |

No unresolved owner questions, ambiguous 6.1 requirements, duplicate requirements, unmapped tasks or constitution conflicts found. The original Clarifications remain unchanged. The owner’s shared account contract supersedes the critique’s suggested general rounding fallback and HTTP 400 for this movement-specific failure.

## Critique disposition

All 14 high and four medium findings are addressed in the 6.1 design. Implementation and runtime verification remain future work.

| ID | Acceptance and plan | Resolution and required evidence |
|---|---|---|
| H01 | FR-037.AC-4, §§1.6, 3.8, 5.2 | T022–T023, T086, T095, T107–T110 and T144–T146 preserve original and actually returned COGS. T020, T078, T100–T101 verify the cost change, net margin, cancellation and void. |
| H02 | FR-040.AC-6/9, §1.7 | T125 allocates cost by owned base separately from commercial weights. T120 verifies 0.500 and 0.750 KWD, B’s 0.250 reversal and A’s reissue. |
| H03 | FR-081.AC-5, §§5.7, 6.3 | T124–T126 cover ordinary order completion and POS settlement before inserts. T120 injects deduction failure and checks full rollback. |
| H04 | FR-103.AC-4, §§6.3–6.4, 9.5 | T110 and T125 lock split ancestry before invoice and insert replacement before GL. T083 and T101 exercise reissue races and rollback. |
| H05 | FR-102.AC-4, §§6.1, 6.3, 9.5 | T029 and T090 prelock the full sorted item and warehouse set across competing writers. T082 races transfer, bulk adjustment and stock-take completion separately. |
| H06 | FR-107.AC-5, §§5.1, 8.2 | T058 and T135–T136 assign both page handlers, exact callback data and one atomic keyed combined command. T018 and T050 cover null projections, failure and retry. |
| H07 | FR-028.AC-6/7, §§1.6, 5.1 | T022–T023 and T058–T059 persist command identity on purchases and adapt same-owner mismatch to 400. T050 and T099 cover seven-day cleanup, cancellation and fresh-key rebilling. |
| H08 | FR-026.AC-4, §§1.6, 5.1 | T052–T059 preserve accepted tax, discount, subtotal and eligible cost by source. T047, T049–T050 and T099 verify inclusive tax, changed templates, residuals and cancellation. |
| H09 | FR-029.AC-6, §§5.1, 6.3 | T106 limits DELETE to eligible standalone drafts and preserves cancellation history and command evidence. T099 checks dependencies and exactly-once release. |
| H10 | FR-097.AC-4, §§1.11, 9 | T046, T057–T059 and T106 scope all affected aliases and mutations. T020 captures SQL and bound tenant values for two tenants and restricted branches. |
| H11 | FR-096.AC-5, §2.2 | T023 and T032 preflight populated relationships before validation. T006, T008 and T031 cover corruption, scoped reports and rollback without reassignment. |
| H12 | FR-096.AC-5, §7 Phase A | T024 orders movement, serial and cost children, returns, invoice and fulfilment lines before sources. T009 commits a populated tenant teardown and checks the surviving tenant. |
| H13 | FR-044.AC-4, §§5.4, 6.3 | T068 and T071 cover work-order creation and estimate conversion. T064 tests 30 physical, 24 held, six available, seven refused and own commitments counted once. |
| H14 | 025-AC-1–4, §3.7 | T153 checks the future 025 T008 contract. One system expense leaf 5910 Stock rounding differences, `defaultStockRoundingDifferencesAccountId`, composite tenant FK, additive collision-safe provisioning, no destructive setup, explicit Inventory, both accounts locked before GL, independent of auto-post flags. No fallback to 5900, 5500 or COGS. Required unavailable pairs abort with `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`. Account work and posting belong to 6.2. See I01. |
| M01 | FR-094.AC-5, §§2.2, 2.7 | T023–T024 register tracking before backfill. T006 and T031–T032 reconcile 250 base bytes to 300 tracked bytes per row with zero repeat delta. |
| M02 | FR-050.AC-1–5, §§5.3, 7 | Both preview handlers are new and owned by T104. T103 covers scoped permission, refusal and read-only parity. T104 registers both POST dispositions. |
| M03 | FR-041.AC-6, §1.7 | T125–T126 include the terminal caller and physical serial checks. T018 and T120 exercise protection, approval, loss, issue and retry for a 12-device carton. |
| M04 | FR-097.AC-4, §1.11 | T044 and T147 restrict changes to UOM-dependent queries and necessary shared helpers. T020 and T036 cover explicit tenant predicates. Unrelated cleanup stays separate. |

## Coverage summary

| Requirement key | Has task? | Task IDs or detailed mapping | Coverage |
|---|---|---|---:|
| FR-001–FR-112 | Yes | [Per-criterion test matrix](./tasks.md#acceptance-criterion-traceability) | 112/112 requirements, 434/434 criteria |
| SC-001–SC-018 | Yes | [Success criteria matrix](./tasks.md#success-criteria-traceability) | 18/18 |
| US1–US8 | Yes | [Story matrix](./tasks.md#user-story-acceptance-scenario-traceability) | 65/65 scenarios |
| 6.1 HTTP refusals | Yes | T014, T016 and [workflow tests](./tasks.md#refusal-contract-coverage) | 62/62 unique pairs identical across all three artifacts |
| Real concurrency | Yes | T039 (3), T051 (2), T082 (5), T083 (2), T102 (1), T113 (2), T155 execution | 15/15 in six planned files |

**Metrics.** All 130 FR and SC identifiers have coverage (100%). All 159 checklist IDs are sequential and unique. All cited task IDs resolve. No missing matrix cells or unresolved placeholders found. Deferred 025 cases are excluded from 6.1 totals.

**Constitution alignment.** The revised contracts preserve tenant and actor isolation, exact minor-unit arithmetic, test-first delivery, transactional migrations, bilingual responsive UI, production safety and independent review. T029 and T152 trace implicit FK locks, tracked writes and GL ordering. Real concurrency is limited to disposable local PostgreSQL. All other persistence evidence requires two-tenant PGlite.

**Verification boundary.** Arithmetic checks reproduced 750 fils reversed and 5,250 remaining, split costs of 500 and 750 fils, a 250-fils split reversal, component shares of 317/633, 10/20 and 7/13 fils, and movement differences of +8, −8 and 0 fils. These are design and traceability checks. No runtime tests, database migrations or postings were executed.

## Next actions

Use T001–T004 to confirm the integrated revision, PM migration assignment and shared-file ownership before `/speckit-implement`. Resolve I01 in the 6.2 workspace before implementing that station’s rounding accounts or journals.


> Lead note 2026-12-19: the cross-station rounding-contract finding is resolved — both 018 and 025 now use `defaultStockRoundingDifferencesAccountId`, dedicated 5910, no fallback, `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` (the analyzer read the older pushed branch of the other station).
