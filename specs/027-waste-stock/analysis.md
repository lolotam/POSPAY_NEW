# Specification analysis — Waste Reduces Stock

Station 6.4 · `027-waste-stock` · 2026-12-19 · `inv/6.4-waste-spec`

## Result and scope

**0 open findings.** All seven [owner answers](spec.md#clarifications) are reflected in the design. All 226 acceptance criteria have a primary test task and a matching test file in the [traceability table](tasks.md#ac-to-test-traceability). The 15 [critique findings](critique.md) have design resolutions and assigned verification.

**Q1 change — 2026-12-19.** The owner replaced the earlier account choice with the existing Stock Adjustment account `5500` for every business type. `src/lib/accounting/default-coa.ts` maps `defaultStockAdjustmentAccountId` to `5500`. Chart setup and settings stay unchanged. A required but unavailable mapping causes `409 STOCK_ADJUSTMENT_ACCOUNT_UNAVAILABLE` and full rollback. The independent 025 rounding rules still use `5910`.

AC-FR-052.1 checks that two negative adjustments on `5500` yield only 0.750 KWD of spoilage in Waste Analysis when grouped by stock movement type and reason. AC-FR-052.4 reconciles that amount and the other 1.000 KWD to 1.750 KWD on the statement. Signed entry links preserve reversals and kitchen reclassifications without double counting.

## Decision coverage

| Decision | Acceptance evidence | Primary tests |
|---|---|---|
| Q1 · Shared posting and reporting | AC-FR-033.1, AC-FR-033.2, AC-FR-052.1, AC-FR-052.4 | T018, T047 |
| Q2 · Full reversal and separate replacement | AC-FR-039.2, AC-FR-039.4, AC-FR-039.5 | T036 |
| Q3 · Explicit choice for sent portions | AC-FR-042.1, AC-FR-042.2, AC-FR-042.3 | T042 |
| Q4 · Retain ingredient expense and reclassify on disposal | AC-FR-043.2, AC-FR-043.4 | T041 |
| Q5 · Shift warehouse, otherwise branch default | AC-FR-003.4 | T041 |
| Q6 · Deficit return at origin, including settled draws | AC-FR-026.1, AC-FR-047.5 | T030, T029 |
| Q7 · Measured cost requires `viewReports` | AC-FR-046.8 | T005 |

## Critique dispositions

The severity column records the original review. These dispositions concern the specification and planned tests. Runtime verification belongs to implementation.

| ID | Category | Reviewed severity | Location | Resolution and verification |
|---|---|---|---|---|
| F01 | Representation | Blocker | FR-042, WithdrawalShare | Disjoint child intervals cover one parent void exactly. AC-FR-042.5 verifies one 6.000 KWD value and one 0.600 KWD loss. T009, T011, T042–T043. |
| F02 | Replay | Blocker | FR-048, WasteCommand | Mandatory waste-return UUID, durable scoped outcome and original allowances even after cache removal. T005–T006, T015, T029, T032–T034. |
| F03 | Accounting | Blocker | FR-043, GL lifecycle, IngredientCost | Q4 defines retained, reversed, restored and suppressed cost shares. T041, T044–T045 exercise both settlement paths and reissue. |
| F04 | Client coverage | High | Kitchen input, T046 | Waitstaff sent PUT and DELETE collect decisions, preserve retry identity and translate refusals. T008, T042. |
| F05 | Authorisation | High | FR-046, command replay | Persist cancellation and made predicates. Recheck parent and disposal grants on both replay paths. T005, T015, T042, T045. |
| F06 | Ordering | High | Lock Order, plan §2 | Sorted dining tables at stage 4, deferred account references and complete stage 13 union. T006, T012, T014, T021, T055. |
| F07 | Location | High | FR-003, plan §5 | Q5 selects the shift warehouse or the branch default for new demand, preserving the original for consumed shares. T041, T044. |
| F08 | Batch ownership | High | FR-025–026, FR-047 | Destination positions and serials link to scoped source allocations. Q6 keeps draw releases at origin. T029–T032. |
| F09 | Validation | High | FR-031, plan §1 | Supplier preview and submission reject forbidden keys before parsing strips them, including nested and null values. T029, T033. |
| F10 | Migration | High | FR-050, plan §1 | Preserve disputed IDs, validate operational references, replace cumulative grants and policies, drain writers and lock before enumeration. T004, T006, T009–T013. |
| F11 | Projection | High | FR-046, contract projections | Q7 separates measured cost from action, batch, statement and export permissions. T005, T015–T016, T033, T047–T051. |
| F12 | Statements | High | FR-052, FR-053, plan §5 | Classify signed expense entries in `getProfitAndLoss` before grouping. Reconcile both periods, centers and other `5500` activity. T047, T049, T053. |
| F13 | Reason | Medium | FR-002, FR-042, model 18 | Exact configured kitchen reasons through 500 characters. Other new reasons retain 100. T010, T017, T042–T043. |
| F14 | Allocation | Medium | FR-037 | Cumulative absolute difference and smaller side, original accounts, mixed disposition, version and issues before 025 rounding. T018, T021, T030, T032, T037. |
| F15 | Regressions | Medium | Binding dependencies, integration and release | Assign 018 T119/T120, 026 T059 and main's last-line suite to T017, T041 and T042. Rerun explicitly and through T057. |

## Coverage summary

Each functional row includes the primary tests from [task traceability](tasks.md#ac-to-test-traceability) and the relevant implementation work. The 20 success criteria all have buildable verification work, including the two timed acceptance trials.

| Requirement key | Has task? | Task IDs | Notes |
|---|---|---|---|
| FR-001 | Yes | T017, T019–T023 | Physical waste posting |
| FR-002 | Yes | T017, T019–T023 | Required entry information |
| FR-003 | Yes | T017, T041, T019–T022, T044 | Authoritative warehouse and branch |
| FR-004 | Yes | T017, T019–T022 | Stock eligibility |
| FR-005 | Yes | T017, T019–T022 | Exact positive quantity |
| FR-006 | Yes | T017, T019–T022 | Available stock and negative-stock authority |
| FR-007 | Yes | T017, T019–T022 | Shared posting helper |
| FR-008 | Yes | T017, T019–T022 | Movement identity |
| FR-009 | Yes | T017, T019–T022 | Structured consumption units |
| FR-010 | Yes | T017, T019–T022 | Conversion and physical precision |
| FR-011 | Yes | T017, T019–T022 | Authoritative conversion evidence |
| FR-012 | Yes | T041, T043–T045 | Recipe ingredient waste |
| FR-013 | Yes | T041, T043–T045 | Ingredient aggregation |
| FR-014 | Yes | T024, T026–T028 | Batch allocation conservation |
| FR-015 | Yes | T024, T026–T028 | Expired and quarantined disposal |
| FR-016 | Yes | T024, T026–T028 | Batch selection and unknown stock |
| FR-017 | Yes | T024, T026–T028 | Batch consistency and reservations |
| FR-018 | Yes | T025, T026–T028 | Serial-controlled disposal |
| FR-019 | Yes | T029, T031–T035 | Per-line return disposition |
| FR-020 | Yes | T029, T031–T035 | Return preview |
| FR-021 | Yes | T029, T031–T035 | Combined entitlement |
| FR-022 | Yes | T006, T030, T031–T035 | Atomic return receipt and disposal |
| FR-023 | Yes | T030, T031–T035 | Original valuation and commercial amounts |
| FR-024 | Yes | T029, T031–T035 | Returns in alternative units |
| FR-025 | Yes | T030, T031–T035 | Original batch allocation on returns |
| FR-026 | Yes | T030, T031–T035 | Deficit-origin customer returns |
| FR-027 | Yes | T030, T031–T035 | Serial-controlled customer returns |
| FR-028 | Yes | T029, T031–T035 | Financial return protections |
| FR-029 | Yes | T029, T031–T035 | Split bills and original ownership |
| FR-030 | Yes | T029, T031–T035 | Return eligibility and void controls |
| FR-031 | Yes | T029, T033 | Supplier returns and gateway refunds |
| FR-032 | Yes | T018, T010–T013, T020–T021 | Waste valuation |
| FR-033 | Yes | T018, T021, T030, T041 | Shared Stock Adjustment posting and refusal |
| FR-034 | Yes | T018, T010–T013, T020–T021 | Ordinary waste GL posting |
| FR-035 | Yes | T030, T021, T032, T038 | Return-to-waste accounting |
| FR-036 | Yes | T018, T030, T021, T032, T038 | Dedicated stock rounding differences |
| FR-037 | Yes | T030, T037, T021, T032, T038 | Rounding on paired returns and corrections |
| FR-038 | Yes | T018, T021 | Financial integrity |
| FR-039 | Yes | T036, T038–T040 | Append-only waste correction |
| FR-040 | Yes | T037, T038–T040 | Historical compensation |
| FR-041 | Yes | T036, T038–T040 | Source-controlled corrections |
| FR-042 | Yes | T042, T043–T046 | Kitchen withdrawal classification |
| FR-043 | Yes | T041, T043–T046 | Exactly-once restaurant consumption |
| FR-044 | Yes | T042, T043–T046 | Kitchen withdrawal evidence and failure |
| FR-045 | Yes | T005, T012, T015, T033, T045, T049–T051 | Tenant isolation and reference validation |
| FR-046 | Yes | T005, T042, T012, T015, T033, T045, T049–T051 | Permissions and branch access |
| FR-047 | Yes | T029, T031–T033 | Cross-branch customer returns |
| FR-048 | Yes | T005, T029, T015, T022, T032–T034, T039, T045 | Idempotency and replay |
| FR-049 | Yes | T005, T016, T020–T022 | Transactional rollback and publication |
| FR-050 | Yes | T004, T010–T013, T017, T022, T049 | Historical compatibility and cutover |
| FR-051 | Yes | T047, T049, T053 | Waste history and summary |
| FR-052 | Yes | T047, T049, T053 | Waste Analysis classification |
| FR-053 | Yes | T047, T049–T050, T053 | Financial and operational reader consistency |
| FR-054 | Yes | T047, T051 | Export and import boundaries |
| FR-055 | Yes | T048, T052 | Reconciliation and audit |
| FR-056 | Yes | T004, T010–T013 | Historical protection and tenant erasure |
| FR-057 | Yes | T008, T023, T028, T035, T040, T046, T053, T056 | Arabic-first responsive experience |
| FR-058 | Yes | T006, T014, T055 | Concurrency and stale-state protection |
| FR-059 | Yes | T009, T014, T055 | Lock failure contract |
| FR-060 | Yes | T007, T001–T003, T054–T057 | Complete integration coverage |
| SC-001–003 | Yes | T017, T020–T022, T024–T027 | Stock, movement sequence and batch conservation |
| SC-004–006 | Yes | T029–T035 | Refund equivalence and discarded quantity |
| SC-007 | Yes | T017–T022 | Flour conversion and cost |
| SC-008–009 | Yes | T018, T021, T030, T032, T037 | Balanced ordinary GL and dedicated 5910 only |
| SC-010–012 | Yes | T004–T006, T009–T017, T029, T036, T042 | Replay, rollback and cutover |
| SC-013–014 | Yes | T047–T053 | Classification, reports and export |
| SC-015 | Yes | T041–T046 | Surviving ingredient consumption |
| SC-016–017 | Yes | T003, T005–T007, T014–T015, T055 | Scope and serial execution |
| SC-018–020 | Yes | T008, T056 | Eight layouts and timed user trials |

## Constrained-field coverage

| Field | Canonical location | Implementing tasks | Consistency |
|---|---|---|---|
| `WasteLog.kind` | data-model.md:11 | T010, T012 | Exact citation, aligned |
| `WasteLog.operationKey` | data-model.md:12 | T010, T012 | Exact citation, aligned |
| `WasteLog.ordinal` | data-model.md:13 | T010, T012 | Exact citation, aligned |
| `WasteLog.warehouseId` | data-model.md:14 | T010, T012 | Exact citation, aligned |
| `WasteLog.branchId` | data-model.md:15 | T010, T012 | Exact citation, aligned |
| `WasteLog.quantity` | data-model.md:16 | T010, T012 | Exact citation, aligned |
| `WasteLog.physicalQuantity` | data-model.md:17 | T010, T012 | Exact citation, aligned |
| `WasteLog.reason` | data-model.md:18 | T010, T012 | Exact citation, aligned |
| `WasteLog.notes` | data-model.md:19 | T010, T012 | Exact citation, aligned |
| `WasteLog.costAmount` | data-model.md:20 | T010, T012 | Exact citation, aligned |
| `WasteLog.movementId` | data-model.md:21 | T010, T012 | Exact citation, aligned |
| `WasteLog.reversesId` | data-model.md:22 | T010, T012 | Exact citation, aligned |
| `WasteLog.replacementForId` | data-model.md:23 | T010, T012 | Exact citation, aligned |
| `WasteLog.accountingState` | data-model.md:24 | T010, T012 | Exact citation, aligned |
| `WasteLog.operationalTenantId` | data-model.md:25 | T010, T012 | Exact citation, aligned |
| `WasteLog.legacyReferenceIssue` | data-model.md:26 | T010, T012 | Exact citation, aligned |
| `WasteLog.expenseEntryId` | data-model.md:27 | T010, T012 | Exact citation, aligned |
| `WasteCommand.key` | data-model.md:39 | T011, T012 | Exact citation, aligned |
| `WasteCommand.fingerprint` | data-model.md:40 | T011, T012 | Exact citation, aligned |
| `WasteCommand.action` | data-model.md:41 | T011, T012 | Exact citation, aligned |
| `WasteCommand.outcome` | data-model.md:42 | T011, T012 | Exact citation, aligned |
| `SaleItem.disposition` | data-model.md:50 | T011, T012 | Exact citation, aligned |
| `WithdrawalShare.withdrawalId` | data-model.md:51 | T011, T012 | Exact citation, aligned |
| `WithdrawalShare.offset` | data-model.md:52 | T011, T012 | Exact citation, aligned |
| `WithdrawalShare.quantity` | data-model.md:53 | T011, T012 | Exact citation, aligned |
| `WithdrawalShare.decision` | data-model.md:54 | T011, T012 | Exact citation, aligned |
| `WasteContribution.withdrawalShareId` | data-model.md:55 | T011, T012 | Exact citation, aligned |
| `WasteContribution.consumptionId` | data-model.md:56 | T011, T012 | Exact citation, aligned |
| `WasteContribution.share` | data-model.md:57 | T011, T012 | Exact citation, aligned |
| `IngredientCost.source` | data-model.md:71 | T011, T012 | Exact citation, aligned |
| `IngredientCost.warehouseId` | data-model.md:72 | T011, T012 | Exact citation, aligned |
| `IngredientCost.quantity` | data-model.md:73 | T011, T012 | Exact citation, aligned |
| `IngredientCost.amount` | data-model.md:74 | T011, T012 | Exact citation, aligned |
| `IngredientCost.policy` | data-model.md:75 | T011, T012 | Exact citation, aligned |
| `IngredientCostLeg.allocationId` | data-model.md:76 | T011, T012 | Exact citation, aligned |
| `IngredientCostLeg.kind` | data-model.md:77 | T011, T012 | Exact citation, aligned |
| `IngredientCostLeg.voucher` | data-model.md:78 | T011, T012 | Exact citation, aligned |

No unresolved field citations or contradictory constraints found. T009 owns database invariants. T010 and T011 define fields, T012 applies the journalled DDL. T004 covers cumulative migrations and erasure.

## Constitution and task alignment

- I and VI require scoped transactions, effective grants, two-tenant tests and isolated verification. No production operation is part of this analysis.
- II requires integer minor units, currency-specific half-up rounding and an independent 025 pair for each nonzero difference. No fallback from dedicated 5910.
- III and IV retain failing tests first, disposable PostgreSQL only for genuine races, all four gates, journal order and the migration disclosure.
- V retains ui-sdk, translation and all eight viewport/direction checks.
- VII has seven dated owner answers. The plan retains separate responsibilities for implementation, independent testing, review, migration numbering and merge.
- T001–T016 cover setup and common safeguards. T017–T053 implement and verify the six stories. T054–T057 cover integration, concurrency, UI and release evidence. No unmapped tasks or constitution exceptions identified.

## Verification and metrics

The Spec Kit prerequisite check resolved `specs/027-waste-stock/` with `--json --require-spec --require-tasks --include-tasks` using non-persistent path resolution. No extension hooks were configured. The consistency pass covers the specification, plan, tasks, data model, interface contract, research, quickstart, critique and this report against constitution 1.1.1.

| Metric | Result |
|---|---:|
| Functional requirements | 60 |
| Buildable success criteria | 20 |
| Total requirements covered | 80/80 (100%) |
| Contiguous tasks | 57 |
| Stories | 6 |
| Unique acceptance criteria with test tasks and paths | 226/226 |
| Constrained fields cited by implementation tasks | 37/37 |
| Ambiguities / duplicates | 0 / 0 |
| Remaining Critical or Blocker / High / Medium / Low | 0 / 0 / 0 / 0 |
| Owner answers recorded | 7/7 |

Checked numbering within every story and requirement, compared acceptance IDs with trace rows in both directions and matched each path against its test task. Checked model field names, local links, account references, refusal codes and superseded decision text. These checks establish documentation coverage. No application tests, migrations or deployment were run.

## Implementation handoff

T001 verifies the integrated 018, 025 and 026 handoffs and records the PM-assigned migration number. T057 retains the full delivery gates and independent review.

**Open findings: 0.**
