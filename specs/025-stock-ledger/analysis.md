# Specification Analysis Report — 025 Stock Ledger

**2026-12-19 · Station 6.2 · /speckit-analyze after critique**

**Result: hold T001 open.** The three revised 025 artifacts agree on the owner decisions. One external handoff still conflicts with the owner’s account contract. No new business decision is required.

## Remaining findings

| ID | Category | Severity | Location | Finding | Next action |
|---|---|---|---|---|---|
| F01 | Cross-station consistency | Blocker | 018 spec lines 1920, 1937 and plan §3.7 lines 1011–1013 at `51fc437c` vs 025 FR-081 | The separate 018 branch still allows `5900` and `400 GL_ACCOUNTS_MISSING`. The owner superseded this case. The 025 contract is corrected. | Confirm the amended 018 handoff before T002. Require the mapped system `5910`, `defaultStockRoundingDifferencesAccountId`, composite tenant FK, additive backfill, `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` and GL posting only in 025. |

Open in 025 alone: **0 critical, 0 blocker, 0 high, 0 medium, 0 low**. Including the external dependency: **1 blocker (F01)**. The severity follows the original critique. Pending integration and execution are prerequisites, not completed tests.

## Critique disposition

| ID | Corrected contract and evidence to verify | Tasks |
|---|---|---|
| F01 | FR-081 replaces deferred 018 AC-4. Missing mapping fails even with valid general rounding. External alignment remains open. | T001–T002, T008, T016–T017, T037 |
| F02 | FR-080.7–8, plan valuation. The exact current weighted basis supplies ordinary COGS. Add only the signed residual. Full sale, 1+23 and returns reconcile without FIFO. | T008, T016, T037–T038, T045 |
| F03 | FR-011.5–6, plan §2 and W13. Require the actual 018 line FKs, scoped accepted shares, billing-only and invoice-owned evidence. Baseline `purchase_items` lacks W13's constructed PO link. | T002, T013, T016–T018, T043, T053–T058 |
| F04 | FR-061.12. Compensate an outbound supplier return with an incoming movement. Restore signed supplier, original allowance and GL shares before later original deletion. | T043–T044, T056–T058 |
| F05 | FR-081.1. Tenant-scoped, currency-aware setup with validated overrides and non-destructive retries. Exercise the actual cumulative journal, collisions and prior GL. | T008, T011, T016–T017 |
| F06 | FR-081.2–3. Clear explicit null, merge effective mappings, reject both conflict directions and recheck full typed identities under lock. | T008, T016, T037 |
| F07 | FR-033.4. Prepare all ordinary and rounding vouchers on one handle, lock the union and race both fiscal close paths. | T031, T037, T042, T048, T059 |
| F08 | FR-027, plan stages 4–13. PO write lock before receipt, supplier before counter, all stock before storage. Race shared PO and supplier. | T035, T048, T053–T058, T090 |
| F09 | W05/W08. Claim approved shipment under lock, cover all reservation sets, terminal and checkout. Exercise duplicate ship, cancellation and opposing order. | T003, T035, T042, T045, T048, T050, T059 |
| F10 | FR-077.8. Refresh distinct materialised and application reservations, exclude proven own shares once and honour verified register scope at both checks. | T026, T036, T038 |
| F11 | W10. Validate the effective edited draft and all lines before reserving. Last-line failure leaves no writes. | T046, T052 |
| F12 | FR-058.5. Guard committed rounding legs and reclassification in either direction. Check effective cumulative privileges. | T011–T013, T018–T019 |
| F13 | FR-063 and W20. Both privileged paths preserve dependency order, isolation and ordinary denials. | T015, T022 |
| F14 | FR-026.4. Check independent raw parsers, preserve decimal text, preallocate IDs and roll back failed import rows before continuing. | T034, T046, T051, T062, T070–T071 |
| F15 | FR-056.6. Replace accounting check 16 with exact tenant/movement pair checks and run the complete module on migrated fixtures. | T079, T084 |
| F16 | FR-057.5 and FR-067.6. Company-authorised polling, generic alert exclusion and durable counts independent of displayed rows. | T016–T017, T022, T080, T083, T085–T086 |
| F17 | FR-012 and FR-019. 018 conversion errors take precedence. Only eligible ingredient contributions aggregate before precision checks. | T024, T032, T045, T050 |
| F18 | FR-074.4. Exclude openings, scope movement existence and safely project bigint positions in every stock response. | T003, T064, T068, T074 |

## Coverage summary

Exact per-ID test assignments are in [tasks.md](tasks.md) lines 327–660. The groups below identify implementation and verification work. All 97 checklist tasks remain unchecked.

| Requirement key | Has task? | Task IDs | Scope |
|---|---|---|---|
| FR-001–012 | Yes | T006–T008, T013, T016–T018, T023–T024, T032–T037, T043–T045 | Identity, exact quantities, lineage |
| FR-013–026 | Yes | T003, T006–T009, T023–T028, T034–T038, T042–T071, T089 | Atomicity, replay, writers, import |
| FR-027–035 | Yes | T028–T031, T035–T038, T048–T060, T090, T092 | Lock order, failure handling |
| FR-036–047 | Yes | T004–T005, T011–T020, T094–T095, T097 | Migration and preservation |
| FR-048–057 | Yes | T016–T017, T078–T086, T091, T094 | Reconciliation, counts and evidence |
| FR-058–068 | Yes | T012–T022, T025, T044, T056–T058, T065, T080, T085 | Integrity, deletion and scope |
| FR-069–076 | Yes | T010, T064–T066, T072–T077, T087, T093 | Readers, export and bilingual UI |
| FR-077–079 | Yes | T008, T026, T029–T030, T036–T041, T044 | Shortages, stale counts and source amounts |
| FR-080–082 | Yes | T008, T011–T019, T031, T037–T038, T042–T045, T079, T084 | Valuation, GL and compensation |
| SC-001–008 | Yes | T006–T009, T012–T013, T023–T031, T048, T065, T080, T089 | Completeness, races and isolation |
| SC-009–016 | Yes | T008, T011–T014, T026, T042–T048, T061–T066, T078–T080 | Migration, audit, readers and financial equivalence |
| SC-017–021 | Yes | T007–T010, T013, T028–T031, T042–T045, T064, T079, T089, T093 | Reversals, refusal codes, UI and pairs |

## Verification and metrics

- Reviewed `spec.md`, `plan.md` and `tasks.md` against Constitution 1.1.1, `CLAUDE.md`, `LOCK_ORDER.md`, the critique, cited source at `f4b5cf0560640849ce71cccf063b2d61bc187d65` and the 018 dependency at `51fc437c3078e8750fc9409739e5cecf36cfe59b`.
- Spec Kit prerequisites resolved `specs/025-stock-ledger` and returned `tasks.md` in `AVAILABLE_DOCS`. Used the script's read-only path resolution in memory to avoid writing `.specify/feature.json`. No extension hooks or optional `data-model.md` were present. The separate constrained-field citation check is inapplicable.
- **103/103 requirements mapped (100%)** across 82 FRs and 21 SCs. **97** unique sequential tasks. No unmapped tasks or missing task IDs. T001–T005 and T087–T097 also carry setup and delivery obligations.
- Compared identifiers against the matrices. All **38/38** story scenarios, **20/20** named writers, **45/45** HTTP status/code pairs and **17/17** Q7 checks have assignments. No unresolved placeholders, material duplication or local ambiguity found. Ambiguity count 0, duplication count 0, critical count 0.
- Recomputed in fils. Full issue A/V = 10000/10008. Separate issues give 417/417 and 9583/9591. The half-carton supplier return gives 5000/5004. The 8-fils residual is counted once across the two issues.
- No design conflict found with principles I–VII. Forced RLS, exact arithmetic, isolated tests, migration discipline, bilingual responsive checks, production restrictions and cross-family review remain required. No implementation, application tests, migrations or delivery gates ran in this documentation pass.

## Next actions

Keep T001 unchecked for independent re-review and external F01 alignment. After that, T002 must verify the actual integrated 018 schema, exact basis and source adapters. Refresh T003, obtain T004's PM migration number and repeat `/speckit-analyze` on any material change before `/speckit-implement`.


> Lead note 2026-12-19: the cross-station rounding-contract finding is resolved — both 018 and 025 now use `defaultStockRoundingDifferencesAccountId`, dedicated 5910, no fallback, `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` (the analyzer read the older pushed branch of the other station).
