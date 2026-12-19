# Specification Analysis Report

Station 6.4 · `027-waste-stock` · 2026-12-19 · `inv/6.4-waste-spec`

## Result

All 15 [critique findings](critique.md) have concrete design and verification assignments. The draft uses the recommended options in [Open questions for owner](spec.md#open-questions-for-owner). **OQ-01 through OQ-04 remain undecided.** T001 blocks final planning and implementation pending those answers. Q1–Q3 are fixed for this revision with the requested session label preserved.

The read-only `/speckit-analyze` pass compared the specification, plan, tasks, model, contract, research and quickstart against constitution 1.1.1, the lock order, pipeline, runtime code and 018/025/026 on `pospay/main` at `dd8db729c79f393e3382f94ef127fa62810d3ee7`. Main includes 026 and the last-line authorisation change. Its target inventory contracts still require integration checks before coding.

Git Bash ran the repository prerequisite checks with `--json --require-spec --require-tasks --include-tasks`. Used `get_feature_paths --no-persist` in memory to keep shared Spec Kit metadata untouched. Resolved this feature and all required files plus research, data model, contracts and quickstart. No extension hooks configured. This report records the analysis separately from the read-only checks.

## Findings

No remaining consistency defects identified under the documented assumptions. The following table records the dispositions of the original review. Proposed business rules remain subject to the decision gate.

| ID | Category | Reviewed severity | Location | Resolution and verification |
|---|---|---|---|---|
| F01 | Representation | Blocker | FR-042, model 52–58 | Disjoint child intervals cover one parent void exactly. AC-FR-042.5 verifies one 6.000 KWD value and one 0.600 KWD loss. T009, T011, T043–T044. |
| F02 | Replay | Blocker | FR-048, model 33–44 | Mandatory waste-return UUID, durable scoped outcome and original allowances even after cache removal. T005–T006, T016, T030, T033–T035. |
| F03 | Accounting | Blocker | FR-043, GL lifecycle, model 66–81 | OQ-01 defines retained, reversed, restored and suppressed cost shares. T042, T045–T046 exercise both settlement paths and reissue. |
| F04 | Client coverage | High | Kitchen input, T047 | Waitstaff sent PUT and DELETE collect decisions, preserve retry identity and translate refusals. T008, T043. |
| F05 | Authorisation | High | FR-046, command replay | Persist cancellation and made predicates. Recheck parent and disposal grants on both replay paths. T005, T016, T043, T046. |
| F06 | Ordering | High | Lock Order, plan §2 | Sorted dining tables at stage 4, deferred account references and complete stage 13 union. T006, T012, T015, T022, T056. |
| F07 | Location | High | FR-003, plan §5 | OQ-02 selects one validated shift or branch location for new demand, preserving the original for consumed shares. T042, T045. |
| F08 | Batch ownership | High | FR-025–026, FR-047 | Destination positions and serials link to scoped source allocations. OQ-03 keeps draw releases at origin. T030–T033. |
| F09 | Validation | High | FR-031, FR-033, plan §1 | Explicit null reaches PUT. Raw supplier keys fail before stripping, including nested fields. T004, T014, T030, T034. |
| F10 | Migration | High | FR-050, plan 50–55 | Preserve disputed IDs, validate operational references, replace cumulative grants and policies, drain writers and lock before enumeration. T004, T006, T009–T013. |
| F11 | Projection | High | FR-046, contract 36 onward | OQ-04 separates measured cost from action, batch, statement and export permissions. T005, T016–T017, T034, T048–T052. |
| F12 | Statements | High | FR-053, plan §5 | Classify signed expense entries in `getProfitAndLoss` before grouping. Reconcile both periods, centers and residual 5240. T048, T050, T054. |
| F13 | Reason | Medium | FR-002, FR-042, model 18 | Exact configured kitchen reasons through 500 characters. Other new reasons retain 100. T010, T018, T043–T044. |
| F14 | Allocation | Medium | FR-037 | Cumulative absolute difference and smaller side, original accounts, mixed disposition, version and pre-Q7 cases. T019, T022, T031, T033, T038. |
| F15 | Regressions | Medium | Binding dependencies, tasks 39, 83–84, 104–107 | Assign 018 T119/T120, 026 T059 and main's last-line suite to T018, T042 and T043. Rerun explicitly and through T058. |

## Coverage summary

Each functional row includes the primary tests from [task traceability](tasks.md#ac-to-test-traceability) and the relevant implementation work. The 20 success criteria all have buildable verification work, including the two timed acceptance trials.

| Requirement key | Has task? | Task IDs | Notes |
|---|---|---|---|
| FR-001 | Yes | T018, T020–T024 | Physical waste posting |
| FR-002 | Yes | T018, T020–T024 | Required entry information |
| FR-003 | Yes | T018, T042, T020–T023, T045 | Authoritative warehouse and branch |
| FR-004 | Yes | T018, T020–T023 | Stock eligibility |
| FR-005 | Yes | T018, T020–T023 | Exact positive quantity |
| FR-006 | Yes | T018, T020–T023 | Available stock and negative-stock authority |
| FR-007 | Yes | T018, T020–T023 | Shared posting helper |
| FR-008 | Yes | T018, T020–T023 | Movement identity |
| FR-009 | Yes | T018, T020–T023 | Structured consumption units |
| FR-010 | Yes | T018, T020–T023 | Conversion and physical precision |
| FR-011 | Yes | T018, T020–T023 | Authoritative conversion evidence |
| FR-012 | Yes | T042, T044–T046 | Recipe ingredient waste |
| FR-013 | Yes | T042, T044–T046 | Ingredient aggregation |
| FR-014 | Yes | T025, T027–T029 | Batch allocation conservation |
| FR-015 | Yes | T025, T027–T029 | Expired and quarantined disposal |
| FR-016 | Yes | T025, T027–T029 | Batch selection and unknown stock |
| FR-017 | Yes | T025, T027–T029 | Batch consistency and reservations |
| FR-018 | Yes | T026, T027–T029 | Serial-controlled disposal |
| FR-019 | Yes | T030, T032–T036 | Per-line return disposition |
| FR-020 | Yes | T030, T032–T036 | Return preview |
| FR-021 | Yes | T030, T032–T036 | Combined entitlement |
| FR-022 | Yes | T006, T031, T032–T036 | Atomic return receipt and disposal |
| FR-023 | Yes | T031, T032–T036 | Original valuation and commercial amounts |
| FR-024 | Yes | T030, T032–T036 | Returns in alternative units |
| FR-025 | Yes | T031, T032–T036 | Original batch allocation on returns |
| FR-026 | Yes | T031, T032–T036 | Deficit-origin customer returns |
| FR-027 | Yes | T031, T032–T036 | Serial-controlled customer returns |
| FR-028 | Yes | T030, T032–T036 | Financial return protections |
| FR-029 | Yes | T030, T032–T036 | Split bills and original ownership |
| FR-030 | Yes | T030, T032–T036 | Return eligibility and void controls |
| FR-031 | Yes | T030, T034 | Supplier returns and gateway refunds |
| FR-032 | Yes | T019, T010–T014, T021–T022 | Waste valuation |
| FR-033 | Yes | T004, T019, T010–T014, T021–T022 | Waste expense account |
| FR-034 | Yes | T019, T010–T014, T021–T022 | Ordinary waste GL posting |
| FR-035 | Yes | T031, T022, T033, T039 | Return-to-waste accounting |
| FR-036 | Yes | T019, T031, T022, T033, T039 | Dedicated stock rounding differences |
| FR-037 | Yes | T031, T038, T022, T033, T039 | Rounding on paired returns and corrections |
| FR-038 | Yes | T019, T014, T022 | Financial integrity |
| FR-039 | Yes | T037, T039–T041 | Append-only waste correction |
| FR-040 | Yes | T038, T039–T041 | Historical compensation |
| FR-041 | Yes | T037, T039–T041 | Source-controlled corrections |
| FR-042 | Yes | T043, T044–T047 | Kitchen withdrawal classification |
| FR-043 | Yes | T042, T044–T047 | Exactly-once restaurant consumption |
| FR-044 | Yes | T043, T044–T047 | Kitchen withdrawal evidence and failure |
| FR-045 | Yes | T005, T012, T016, T034, T046, T050–T052 | Tenant isolation and reference validation |
| FR-046 | Yes | T005, T043, T012, T016, T034, T046, T050–T052 | Permissions and branch access |
| FR-047 | Yes | T030, T032–T034 | Cross-branch customer returns |
| FR-048 | Yes | T005, T030, T016, T023, T033–T035, T040, T046 | Idempotency and replay |
| FR-049 | Yes | T005, T017, T021–T023 | Transactional rollback and publication |
| FR-050 | Yes | T004, T010–T013, T018, T023, T050 | Historical compatibility and cutover |
| FR-051 | Yes | T048, T050, T054 | Waste history and summary |
| FR-052 | Yes | T048, T050, T054 | Waste Analysis classification |
| FR-053 | Yes | T048, T050–T051, T054 | Financial and operational reader consistency |
| FR-054 | Yes | T048, T052 | Export and import boundaries |
| FR-055 | Yes | T049, T053 | Reconciliation and audit |
| FR-056 | Yes | T004, T010–T013 | Historical protection and tenant erasure |
| FR-057 | Yes | T008, T014, T024, T029, T036, T041, T047, T054, T057 | Arabic-first responsive experience |
| FR-058 | Yes | T006, T015, T056 | Concurrency and stale-state protection |
| FR-059 | Yes | T009, T015, T056 | Lock failure contract |
| FR-060 | Yes | T007, T001–T003, T055–T058 | Complete integration coverage |
| SC-001–003 | Yes | T018, T021–T023, T025–T028 | Stock, movement sequence and batch conservation |
| SC-004–006 | Yes | T030–T036 | Refund equivalence and discarded quantity |
| SC-007 | Yes | T018–T023 | Flour conversion and cost |
| SC-008–009 | Yes | T019, T022, T031, T033, T038 | Balanced ordinary GL and dedicated 5910 only |
| SC-010–012 | Yes | T004–T006, T009–T018, T030, T037, T043 | Replay, rollback and cutover |
| SC-013–014 | Yes | T048–T054 | Classification, reports and export |
| SC-015 | Yes | T042–T047 | Surviving ingredient consumption |
| SC-016–017 | Yes | T003, T005–T007, T015–T016, T056 | Scope and serial execution |
| SC-018–020 | Yes | T008, T057 | Eight layouts and timed user trials |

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
| `AccountingSettings.defaultWasteAccountId` | data-model.md:50 | T011, T012 | Exact citation, aligned |
| `SaleItem.disposition` | data-model.md:51 | T011, T012 | Exact citation, aligned |
| `WithdrawalShare.withdrawalId` | data-model.md:52 | T011, T012 | Exact citation, aligned |
| `WithdrawalShare.offset` | data-model.md:53 | T011, T012 | Exact citation, aligned |
| `WithdrawalShare.quantity` | data-model.md:54 | T011, T012 | Exact citation, aligned |
| `WithdrawalShare.decision` | data-model.md:55 | T011, T012 | Exact citation, aligned |
| `WasteContribution.withdrawalShareId` | data-model.md:56 | T011, T012 | Exact citation, aligned |
| `WasteContribution.consumptionId` | data-model.md:57 | T011, T012 | Exact citation, aligned |
| `WasteContribution.share` | data-model.md:58 | T011, T012 | Exact citation, aligned |
| `IngredientCost.source` | data-model.md:72 | T011, T012 | Exact citation, aligned |
| `IngredientCost.warehouseId` | data-model.md:73 | T011, T012 | Exact citation, aligned |
| `IngredientCost.quantity` | data-model.md:74 | T011, T012 | Exact citation, aligned |
| `IngredientCost.amount` | data-model.md:75 | T011, T012 | Exact citation, aligned |
| `IngredientCost.policy` | data-model.md:76 | T011, T012 | Exact citation, aligned |
| `IngredientCostLeg.allocationId` | data-model.md:77 | T011, T012 | Exact citation, aligned |
| `IngredientCostLeg.kind` | data-model.md:78 | T011, T012 | Exact citation, aligned |
| `IngredientCostLeg.voucher` | data-model.md:79 | T011, T012 | Exact citation, aligned |

No unresolved field citations or contradictory constraints found. T009 owns database invariants. T010 and T011 define fields, T012 applies the journalled DDL. T004 covers cumulative migrations and erasure.

## Constitution and task alignment

- I and VI require scoped transactions, effective grants, two-tenant tests and isolated verification. No production operation is part of this analysis.
- II requires integer minor units, currency-specific half-up rounding and an independent 025 pair for each nonzero difference. No fallback from dedicated 5910.
- III and IV retain failing tests first, disposable PostgreSQL only for genuine races, all four gates, journal order and the migration disclosure.
- V retains ui-sdk, translation and all eight viewport/direction checks.
- VII requires owner resolution before plan finalisation. T001 is still open. The recommended options do not constitute approval. No exception requested.
- T001–T017 cover setup and common safeguards. T018–T054 implement and verify the six stories. T055–T058 close integration, concurrency, UI and release evidence. Parallel test files are distinct. Shared implementation files are sequenced. No unmapped tasks.

## Metrics and checks

| Metric | Result |
|---|---:|
| Functional requirements | 60 |
| Buildable success criteria | 20 |
| Total requirements covered | 80/80 (100%) |
| Tasks | 58 |
| Stories | 6 |
| Unique acceptance IDs mapped to named test tasks and paths | 229/229 |
| Constrained fields cited by implementation tasks | 38/38 |
| Ambiguities / duplicates | 0 / 0 |
| Remaining Critical or Blocker / High / Medium / Low | 0 / 0 / 0 / 0 |
| Owner decisions pending | 4 |

Checked exact IDs, test path ownership and model citations mechanically. Independent integer arithmetic checked all 23 two-part splits for each of 10,000, 9,992 and 9,996 fils across 24 pieces. The 9,996 case requires first-share A = 417 and V = 418 fils. The second exhausts 9,579 and 9,590 fils. These checks do not execute application code, migrations, races or UI tests.

## Next actions

Record the four dated answers in `spec.md`, reconcile the plan, tasks and examples, then repeat `/speckit-analyze` before `/speckit-implement`. Verify the integrated dependency writers and PM migration assignment under T001. T058 owns the full implementation gates.
