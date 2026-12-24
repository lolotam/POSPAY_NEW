# Specification Analysis Report

**Feature**: Restaurant service charge, station 5.2  
**Date**: 2026-12-19  
**Artifacts**: Revised `spec.md`, `plan.md` and `tasks.md`  
**Constitution**: 1.1.1  
**Tier**: Heavy  
**Assessment**: Owner and PM clarification findings resolved. Implementation design covers the revised lifecycle, offline reconciliation, generic line classification and missing-posting return behavior. Financial and concurrency risks remain subject to implementation verification.

## Method and scope

This analysis compares the four revised text artifacts with the repository's financial, authorization, offline and persistence contracts.

The review focused on:

- Owner answers Q1–Q6 and D1–D4 dated 2026-12-19.
- Original PM assignment of migration 0184, superseded by provisional 0185 on this branch.
- PM decision I01 assigning generic `lineKind` ownership to station 019.
- Consistency among acceptance criteria, functional requirements, technical design and test tasks.
- Offline removal authorization, durable queueing, conflict handling and replay.
- Invoice-based service return entitlement and accountant-visible exception reporting.

The existing four feature documents were read from this worktree. The revised documents are returned as text.

No files were edited. No sub-agents, external CLIs, setup scripts, database commands, migrations, Jest, TypeScript checks or builds were executed.

This report measures specification and planned implementation coverage. It does not certify runtime behavior.

## Executive assessment

| Area | Result |
|---|---|
| Q1 restaurant-wide policy | Incorporated |
| Q2 after-discount calculation | Incorporated |
| Q3 non-taxable service | Incorporated subject to applicability |
| Q4 proportional refunds | Incorporated with cumulative invoice-based allocation |
| Q5 same-account typed income | Incorporated across sale lines, GL lines, posting, reversal and reporting |
| Q6 dedicated removal permission | Incorporated across defaults, overrides, API, audit, UI and offline authority |
| D1 offline-originated removal | Resolved and incorporated with durable queueing, actor attribution, server-side audit and server-wins conflict rules |
| D2 removal boundary | Resolved and incorporated with unpaid whole-bill restriction, split undo and payment protection |
| D3 lifetime persistence | Resolved and incorporated across edits, additions, splits, settlement and recovery |
| D4 missing historical posting | Resolved and incorporated with invoice-based refunds, audit and accountant-visible report markers |
| Migration assignment | Provisional 0185; confirm merge order at T074 |
| Generic line discriminator | Resolved as station 019 responsibility |
| AC-to-test traceability | 90/90 mapped |
| Requirement-to-task traceability | 63/63 mapped |
| Remaining owner clarification cards | 0 |
| Runtime verification | Not performed |

The revised contracts distinguish accepted removal, provisional offline removal and rejected offline attempts.

The refund calculation uses the original invoice's stored service line independently of historical GL posting availability.

## Findings disposition

### Resolved findings

Resolution means that the specification, plan and tasks now agree on the required behavior. Implementation and runtime verification remain separate delivery activities.

| ID | Original severity | Category | Resolution | Evidence |
|---|---|---|---|---|
| C01 | CRITICAL | Constitution VII | Resolved. Owner answered D1–D4 on 2026-12-19. All four answers are incorporated into the lifecycle contracts. | Spec Clarifications, FR-039–050, plan §§2–6, T001 |
| I01 | HIGH | Integration | Resolved by PM. Station 019 introduces generic persisted `lineKind` on sale and GL lines. Initial values are `goods` and `service_charge`. Inventory station 028 extends it later. | Spec FR-025, plan §§0.1, 1.5–1.6, T002, T009–T010 |
| A01 | HIGH | Ambiguity | Resolved by D1. Eligible operators may initiate removal offline. Durable register evidence, replay, conflict precedence and cashier messages are specified. | AC-051–052, AC-071–081, FR-033–035, FR-045–048, plan §6 |
| A02 | HIGH | Ambiguity | Resolved by D2. Removal applies only to the complete unpaid unsplit bill. An unpaid split must be undone first. Issuance or partial collection prevents removal. | AC-060–063, AC-077, FR-041, plan §2.3 |
| A03 | MEDIUM | Ambiguity | Resolved by D3. Removal remains effective for the lifetime of the bill. Later merchandise receives zero service and no restore operation exists. | AC-028, AC-058–059, AC-072, FR-042 |
| A04 | HIGH | Ambiguity | Resolved by D4. Missing original GL posting cannot block an otherwise valid return. The stored service line determines entitlement. Accounting exceptions are audited and reported. | AC-082–090, FR-021, FR-049–050, plan §§4.2–4.5 |
| R10 | LOW | Delivery | The branch uses 0185 provisionally. Confirm the final number in merge order at T074. | Plan §1.1, T002, T010, T074 |

### Remaining implementation risks

The following risks have explicit design requirements and verification tasks. They remain open until implementation evidence demonstrates compliance.

| ID | Category | Severity | Location | Finding | Required verification |
|---|---|---|---|---|---|
| U01 | Payment protection | HIGH | Plan §§2.3, 3.3, T021, T027, T037 | `pos_payment_attempts` currently has JSON terms without a dedicated restaurant order reference. A browser-only payment check cannot protect removal. | Establish reliable scoped bill association and shared locking. Prove removal cannot supersede an independently protected payment. |
| U02 | Zero-cash accounting | HIGH | Plan §4.1, T052, T058 | `postSaleVoucherToGL` has a zero-total early-return condition. Fully redeemed charge-bearing sales could lose service classification. | Test fully redeemed, zero-cash and reward-funded sales without fictitious cash or duplicate loyalty accounting. |
| U03 | Split returns | HIGH | Spec FR-021–023, plan §3.5, T046–T050 | Existing split return calculations use allocated total less original tip. Service can be included twice when the basis changes. | Separate merchandise, service, loyalty and tips. Verify exact invoice-level entitlement. |
| U04 | Historical offline evidence | HIGH | Plan §§6.1–6.4, T063–T068, T080 | Older signed snapshots do not establish new service fields or removal permission. | Version the evidence. Preserve historical records and review unverifiable collected cases. Never infer an authorized removal from missing fields. |
| U05 | Allocation rounding | MEDIUM | Spec AC-031, AC-086, plan §3.5, T046 | A split invoice's service amount can differ from its nominal percentage. | Verify exact cumulative refunds against the stored invoice service line, including tiny amounts and zero-base allocations. |
| U06 | Replay authorization | HIGH | Plan §§2.3, 2.5, 6.4, T032, T037, T080 | `billCommand` currently authorizes replay using stored branch scope. Existing grant possession alone cannot settle current result disclosure. | Verify current actor, membership, permission, resource and branch access before replay disclosure or first acceptance. |
| R01 | Multiple settlement writers | HIGH | Plan §§3.3, 4.1, T020, T026, T058 | POS and Orders create invoices through separate paths. `sales/route.ts` also has multiple posting branches. | Test identical service headers, stored lines, amounts and GL classifications through every writer. |
| R02 | GL reversal consistency | HIGH | Plan §§1.6, 4.2–4.3, T053, T056 | Existing reversal mapping has no persisted generic service discriminator. | Extend writer and reversal mapping. Verify identity, account and cost center after changing remarks and labels. |
| R03 | Split integrity | MEDIUM | Plan §§1.4–1.5, T005, T010, T043 | Existing split guards validate merchandise ancestry and allocated totals. A financial service line has no ordinary merchandise source. | Extend validation narrowly for typed service lines while preserving all merchandise and delivery guards. |
| R04 | Report aggregation | MEDIUM | Spec FR-028–029, plan §§4.5, 5.3, T054, T077 | Joining invoices to tenders or sale items can multiply service and exception totals. | Aggregate commercial values once per invoice and exception rows once per return. Test mixed tenders and split invoices. |
| R05 | Activity scope | MEDIUM | Plan §5.4, T032, T038 | Touched activity queries require explicit tenant predicates in addition to RLS. | Verify scoped activity and associated user projections using two tenants and multiple branches. |
| R06 | Audit atomicity | MEDIUM | Spec FR-040, FR-044, FR-050, plan §§1.7–1.8, T032, T076 | Best-effort activity insertion could allow unaudited removal or missing-posting returns. | Use `logActivityTx` and inject failing activity inserts. Verify rollback of the entire affected transition. |
| R07 | Permission fallback | MEDIUM | Spec FR-043, T029, T033, T065 | `usePermission` falls back to role defaults during unavailable permission data. | Require resolved online permissions and valid prepared offline authority. Test stale, loading, failed and revoked states. |
| R08 | Compatibility | MEDIUM | Spec FR-037, plan §§1.10, 6.1, T005, T071 | Historical null service evidence and explicit disabled policy have different meanings for verification. | Test historical invoices, explicit zero service, positive stored lines without GL and old prepared registers separately. |
| R09 | Presentation privacy | LOW | Spec FR-030–032, T055, T065, T072 | Generic projections could expose the removal reason, command metadata or accounting exception to guests. | Verify staff, guest, kitchen and offline receipt projections separately. |

### Additional risks introduced by the revised decisions

| ID | Category | Severity | Location | Finding | Required verification |
|---|---|---|---|---|---|
| N01 | Offline persistence | HIGH | Plan §§1.9, 6.2–6.3, T005, T063, T067 | `pos_offline_actions_rule_1` currently rejects unrecognized operations. Local bill state and queued actions can diverge if saved separately. | Extend the existing operation constraint and prove atomic IndexedDB persistence, storage-failure recovery and cross-tab revision protection. |
| N02 | Offline conflict detection | HIGH | Spec AC-075–079, plan §§6.4–6.5, T019, T081, T083 | Comparing only the service amount or current total permits stale removal after an intervening change. Automatically using the latest server version defeats D1. | Verify exact confirmed predecessor identity/version, version advancement, equal-total changes, unrelated mutations and state-specific refusals. |
| N03 | Dependent payment recovery | HIGH | Spec AC-080, plan §§6.5–6.6, T082, T084 | A cashier may already have collected money against an offline removal that the server rejects. Dependent payment protection can also appear before its own valid predecessor. | Preserve evidence, distinguish independent protection from the verified same-chain sequence, prevent automatic repricing and require reconciliation of conflicted money. |
| N04 | Offline replay idempotency | HIGH | Spec AC-071, AC-078, AC-081, plan §§2.5, 6.7, T080–T084 | A transport retry, changed command or independently accepted removal could produce duplicate activities or an incorrectly accepted exception. | Verify stable identity, original actor attribution, stored success/refusal replay, changed-content rejection and no additional successful activity. |
| N05 | Non-stock invoice lines | HIGH | Plan §§1.5, 3.3–3.5, T005, T020, T026, T071 | Existing sale-item consumers may count a service line as merchandise, stock, commission, product quantity or refundable inventory. | Inventory all relevant consumers. Verify service exclusions, no duplicate payable, no stock effect and correct linked service-line ancestry. |
| N06 | Missing-posting accounting | HIGH | Spec FR-049, plan §§4.2–4.3, T052, T053, T076, T078 | Original posting availability and current automatic posting are independent. An incorrect fallback could suppress the return, duplicate revenue reversal or invent historical income. | Exercise the complete posting matrix, verify balanced voucher components, preserve original account when available and prevent historical backfill. |
| N07 | Accountant visibility | MEDIUM | Spec AC-087, FR-050, plan §4.5, T077, T079 | Default `accounts_manager` has accounting permissions but does not automatically have `viewReports`. A commercial report alone cannot guarantee accountant visibility. | Prove direct accounting report and export access using the existing accounting permission, including cases without GL vouchers. |
| N08 | Exception durability | MEDIUM | Spec AC-088–090, plan §1.8, T076–T079 | A marker derived only from current GL data or a best-effort log could disappear or duplicate on retries. | Persist the marker on the return, enforce exactly one audit exception per return and verify report stability across retries and later accounting changes. |

## Coverage Summary

### Functional requirements

| Requirement | Has task? | Task IDs | Coverage |
|---|---|---|---|
| FR-001 | Yes | T009, T014, T016–T018 | Default and restaurant-wide policy |
| FR-002 | Yes | T007, T008, T012–T016 | Exact percentage |
| FR-003 | Yes | T014–T017 | Settings authorization |
| FR-004 | Yes | T029, T034–T035, T066 | Dedicated permission and prepared authority |
| FR-005 | Yes | T014, T016 | Transactional configuration audit |
| FR-006 | Yes | T007, T019, T023–T024 | Eligibility |
| FR-007 | Yes | T007, T012, T023 | Discounted net base |
| FR-008 | Yes | T007, T020, T023 | Tax treatment |
| FR-009 | Yes | T007, T012 | Minor-unit rounding |
| FR-010 | Yes | T020, T025 | Loyalty and tips |
| FR-011 | Yes | T008, T020, T023–T026 | Server recomputation |
| FR-012 | Yes | T019, T023–T024, T066–T068 | Historical policy and saved orders |
| FR-013 | Yes | T020, T022, T026–T028 | Checkout consistency |
| FR-014 | Yes | T019–T021, T024, T027 | Existing guards |
| FR-015 | Yes | T020, T026 | Tenders and drawer |
| FR-016 | Yes | T021, T027, T067 | Protected terms and offline fingerprint |
| FR-017 | Yes | T040–T043 | Item allocation |
| FR-018 | Yes | T040–T043 | Equal remainder cursor |
| FR-019 | Yes | T041–T045 | Issued and unpaid shares |
| FR-020 | Yes | T041, T043–T045 | Allocation identity and removed bills |
| FR-021 | Yes | T046–T050, T076 | Stored-line cumulative refunds |
| FR-022 | Yes | T047, T049–T050 | Split invoice entitlement |
| FR-023 | Yes | T047, T050, T076 | Refund caps |
| FR-024 | Yes | T048, T051, T052 | Cancellation and void |
| FR-025 | Yes | T002, T005, T009–T010, T026, T052–T058 | Generic typed sale and GL lines |
| FR-026 | Yes | T052–T053, T056–T058, T076 | Original service reversal |
| FR-027 | Yes | T052–T053, T057, T078 | Existing accounting validation |
| FR-028 | Yes | T054, T059–T062 | Reports and GL |
| FR-029 | Yes | T054, T060 | Counts and boundaries |
| FR-030 | Yes | T022, T028, T055, T061 | Financial display |
| FR-031 | Yes | T055, T061, T065, T069 | Guest and refund documents |
| FR-032 | Yes | T072–T073, T077, T085 | Arabic and responsive UI |
| FR-033 | Yes | T063–T067, T080 | Verified offline policy, bills and authority |
| FR-034 | Yes | T064, T066–T068, T082 | Historical reconciliation |
| FR-035 | Yes | T063–T069, T080–T085 | Authorized offline removal |
| FR-036 | Yes | T006, T029, T032, T054, T064, T071, T077, T081 | Isolation |
| FR-037 | Yes | T005, T011, T071, T076 | Historical compatibility |
| FR-038 | Yes | T032, T048, T052, T070–T071, T076, T080 | Atomicity and deduplication |
| FR-039 | Yes | T030–T031, T036–T039, T063, T083 | Dedicated whole-bill removal |
| FR-040 | Yes | T030, T032, T036–T038, T080 | Mandatory reason and original actor audit |
| FR-041 | Yes | T031, T037, T041, T070, T081 | Split and payment protection |
| FR-042 | Yes | T030, T041, T047, T064, T080 | Lifetime removal and later additions |
| FR-043 | Yes | T029, T033–T035, T039, T066, T080 | Fail-closed authorization |
| FR-044 | Yes | T030, T032, T037, T070, T083 | Versioning and concurrency |
| FR-045 | Yes | T005, T063, T066–T067, T080 | Durable command and provisional bill |
| FR-046 | Yes | T019, T068, T080–T081, T083 | Exact version and predecessor replay |
| FR-047 | Yes | T065, T069, T081–T082, T084–T085 | Server-wins conflict and cashier feedback |
| FR-048 | Yes | T032, T070, T080–T084 | Offline idempotency, failures and recovery |
| FR-049 | Yes | T047, T049–T050, T052–T053, T057–T058, T076, T078 | Invoice-based refund and posting fallback |
| FR-050 | Yes | T005–T006, T076–T079 | Durable accounting exception, audit and report |

### Success criteria

| Requirement | Has task? | Task IDs | Verification target |
|---|---|---|---|
| SC-001 | Yes | T019, T020, T022, T055, T071 | At least 60 bills |
| SC-002 | Yes | T040–T041 | At least 30 allocation cases |
| SC-003 | Yes | T046–T047, T076 | At least 20 returns |
| SC-004 | Yes | T052–T053, T076 | At least 20 GL scenarios |
| SC-005 | Yes | T063–T064 | At least 20 eligible offline cash bills |
| SC-006 | Yes | T006, T014, T020, T029–T032, T047, T080–T081 | Unauthorized operations |
| SC-007 | Yes | T007, T019, T071 | Ineligible and historical records |
| SC-008 | Yes | T055, T065, T072, T077 | Eight viewport-language combinations |
| SC-009 | Yes | T022, T072 | Ordinary checkout usability |
| SC-010 | Yes | T030, T032, T070, T080 | Exactly-once successful removal audit |
| SC-011 | Yes | T029–T033, T041, T047, T052, T064, T080 | At least 20 removal scenarios |
| SC-012 | Yes | T063, T065, T080–T082 | At least 20 offline removal scenarios |
| SC-013 | Yes | T076–T077 | At least 12 missing-posting return scenarios |

### Acceptance criteria coverage

| Acceptance range | Count | Primary scope | Test tasks |
|---|---:|---|---|
| AC-001–007 | 7 | Configuration | T007–T008, T014–T015, T019 |
| AC-008–021 | 14 | Pricing and settlement | T005, T007–T008, T019–T022, T070 |
| AC-022–028 | 7 | Splitting | T040–T041 |
| AC-029–036 | 8 | Editing, returns and voids | T019, T046–T048, T052 |
| AC-037–046 | 10 | Receipts, reporting and accounting | T020, T052–T055, T065, T071–T072, T076–T077 |
| AC-047–052 | 6 | Offline trading and initiation | T063–T065, T080 |
| AC-053–070 | 18 | Removal, authority, isolation and atomicity | T005–T008, T019, T021, T029–T033, T041, T048, T052, T070–T071, T076–T077, T080–T081 |
| AC-071–081 | 11 | Offline removal replay and conflict recovery | T008, T019, T021, T029, T031–T032, T063–T065, T070, T080–T082 |
| AC-082–090 | 9 | Missing original service posting | T006, T041, T046–T047, T052–T054, T071–T072, T076–T077 |
| **Total** | **90** | | |

The individual AC-to-test mapping is maintained in `tasks.md`. No acceptance criterion is unmapped.

## Local verification — 2026-12-21

SC-001 (consistency portion of T071): one Jest test passed on PGlite using `3d9cc857` plus the then-untracked `src/app/api/__tests__/restaurant-service-charge-consistency.pglite.test.ts`. It checked 60 distinct cases, each with a unique restaurant order, sale and invoice number. For each case, the test compared the service charge and payable total across the preview calculation, saved order, invoice and receipt to the KWD minor unit.

The test rendered receipt HTML with `receiptDocument`, locale `en` and test labels. It did not verify actual translations, browser rendering or PostgreSQL concurrency. This evidence is separate from the planned coverage above and does not close T071.

## Constrained-Field Coverage

The canonical proposed data model is embedded in `plan.md`.

| Field group | Canonical location | Implementation | Verification |
|---|---|---|---|
| Tenant enablement, basis points, revision and time | Plan §1.2 | T009, T010, T016 | T005, T007, T014 |
| Order policy, rate, base, service and currency | Plan §1.3 | T009, T010, T023–T024 | T005, T019 |
| Removal time, identity and amount | Plan §1.3 | T009, T010, T036–T038 | T030–T032, T080 |
| Part service and line eligible base | Plan §1.4 | T009, T010, T042–T044 | T040–T041 |
| Invoice and linked-return evidence | Plan §1.5 | T009, T026, T049–T051 | T020, T047, T076 |
| Sale-line `lineKind` and service-line linkage | Plan §1.5 | T009, T010, T026, T044, T050 | T005–T006, T020, T041, T047 |
| GL `lineKind` | Plan §1.6 | T009, T010, T056–T058 | T052–T053 |
| Successful removal metadata | Plan §1.7 | T036–T038, T083 | T032, T080 |
| Accounting exception marker and posting basis | Plan §1.8 | T009, T010, T078–T079 | T005, T076–T077 |
| Offline operation constraint | Plan §1.9 | T009–T010, T013, T066 | T005, T008, T080 |
| Offline historical evidence | Plan §6.1 | T066–T069 | T063–T065, T080 |
| Offline action, original actor and bill evidence | Plan §§6.2–6.3 | T067, T083 | T063, T080 |
| Offline reason codes and authoritative outcomes | Plan §§6.4–6.7 | T068–T069, T083–T085 | T065, T081–T082 |

## Constitution Alignment

| Principle | Assessment |
|---|---|
| I. Tenant Isolation | Covered by design. Explicit tenant filtering must accompany RLS in activity, reporting, offline replay and historical posting paths. |
| II. Money Correctness | Covered by exact arithmetic, conservation, invoice-based refund entitlement, protected collections and balanced typed postings. Zero-cash and missing-posting scenarios require verification. |
| III. Test-Backed Delivery | All 90 acceptance criteria map to test tasks. Runtime tests remain unexecuted. |
| IV. Migration Discipline | Provisional migration 0185 specified with journal and snapshot. No chart changes or historical financial backfill. |
| V. Arabic-First Responsive UI | Covered by translated screens, ui-sdk integration, eight viewport-language checks, offline feedback and accounting exception visibility. |
| VI. Production and Secret Safety | No production operation, secret retrieval or credential changes requested or performed. |
| VII. Spec-Driven Delivery | Known owner behavior decisions and PM integration decisions are recorded. Independent heavy-tier review remains required. |

## Detailed consistency review

### 1. Generic classification ownership

The initial generic discriminator belongs to station 019.

The revised specification and plan consistently use:

```text
goods
service_charge
```

Station 028 owns the later extension:

```text
cogs_rounding_settlement
```

The existing KNET `paymentTag` remains independent.

Ordinary historical lines may retain null classification. New restaurant merchandise and effective service lines receive explicit identities.

The implementation must avoid assigning a merchandise classification to unrelated tax, tender, inventory or liability rows merely to satisfy a non-null constraint.

### 2. Payment protection remains a primary operational risk

Removal changes the amount a customer owes.

An independently protected terminal payment may have been approved while the application is waiting for confirmation. A bill-version check alone cannot resolve this race.

Attempt creation, removal, settlement and split confirmation require compatible server-side locking and an authoritative bill association.

Offline replay also needs to distinguish an independent protected payment from a later dependent action belonging to the same verified chain.

The implementation must demonstrate both:

- A prior independent protected payment prevents removal.
- A valid earlier removal in the same verified chain can be accepted before its dependent settlement.

T021, T070, T081 and T082 provide the planned evidence.

### 3. Offline removal is provisional until server acceptance

D1 authorizes local initiation.

The register must atomically persist the original operator, bill, amount and mandatory reason together with the provisional bill state.

The server validates that command against its authoritative bill and current authorization.

Three states must remain distinguishable:

| State | Effective register service | Server removal evidence |
|---|---|---|
| Pending offline removal | Zero in the provisional local projection | No accepted removal yet |
| Confirmed removal | Zero | One accepted removal identity and successful activity |
| Rejected removal | Refreshed authoritative server amount | Rejection disposition only, unless another independent removal already exists |

A queued attempt cannot override newer server state.

Changing only restaurant configuration is independent of changing the saved bill. The accepted bill policy survives the former.

Changing the bill and later restoring the same total still invalidates the queued removal because the authoritative version advanced.

### 4. Dependency replay must distinguish legitimate local edits

For an existing prepared bill, replay starts with the verified server version.

For a locally created bill, replay starts with the verified `order.create` result.

For successive local actions, each command uses the actual confirmed result of its authorized same-bill predecessor.

A server-side edit between two confirmed register actions invalidates the next stale dependent operation.

The replay handler must never fetch the newest version and silently use it as the expected version for an older command.

A rejected removal cannot be automatically converted into a fresh removal against the refreshed server bill.

### 5. Captured money requires independent reconciliation

A cashier may collect KWD 10.000 after locally removing KWD 1.000 from a KWD 11.000 bill.

Meanwhile another device may update the bill to KWD 13.200.

On reconnect:

```text
Attempted removal       KWD  1.000
Captured payment        KWD 10.000
Current server payable  KWD 13.200
```

The authoritative server bill survives.

The original payment evidence also survives. The system cannot automatically charge the difference, issue a refund, rewrite the receipt, create an invoice for the wrong version or discard a terminal approval.

The dependent financial action must enter protected reconciliation with a cashier-visible explanation.

T082 and T084 explicitly cover the required behavior.

### 6. Service removal remains separate from discounts

The amount removed must stay separate from ordinary discount totals and manager discount limits.

Combining them could distort discount reporting, taxable merchandise, return calculation, loyalty redemption and commissions.

The removal activity records the amount at original acceptance. Later additions to the bill retain zero service without rewriting the original activity.

No restore or replacement percentage contract exists.

### 7. Revenue classification must preserve total revenue

The existing residual revenue calculation already includes payable components unless explicitly separated.

Adding a KWD 1.000 service credit to an unchanged KWD 11.000 revenue credit would overstate revenue by KWD 1.000.

Correct classification for a KWD 11.000 untaxed sale produces:

```text
Cash debit                  KWD 11.000
Goods revenue credit        KWD 10.000
Service revenue credit      KWD  1.000
```

Both revenue rows use the same configured income account.

The posting tests must inspect individual debit and credit amounts and the combined account balance.

A balanced voucher alone cannot establish correct service classification.

### 8. Stored invoice service lines must remain non-stock

D4 requires durable original invoice service evidence.

Persisting the service contribution as a typed sale line introduces integration risk because existing consumers may assume every `saleItems` row represents merchandise.

The implementation must verify at least:

- Inventory movement and stock restoration.
- COGS classification.
- Serial tracking.
- Merchandise subtotal and product count.
- Discount calculation.
- Tax calculation.
- Loyalty redemption.
- Commission calculation.
- Return selection and original-line quantity consumption.
- Split merchandise ancestry.
- Receipt rendering.
- Revenue reporting.

One positive service line must not appear as a second financial contribution when an invoice header also carries the service amount.

### 9. Missing historical posting cannot reduce refund entitlement

The original invoice's stored service line and eligible merchandise base determine the service refund.

For a KWD 1.000 stored service line and KWD 10.000 eligible merchandise:

```text
Eligible returned value       KWD 4.000
Service refund                KWD 0.400
Total untaxed refund          KWD 4.400
```

The result remains identical whether the historical GL credit exists, automatic posting was disabled or the original typed posting is unavailable.

When the original posting exists, preserve its valid account and cost-center evidence.

When it is missing and current automatic posting is enabled, the design uses the existing validated return income mapping, records that posting basis and emits a balanced current return voucher.

When current posting is disabled, the commercial refund still commits without an automatic voucher.

Neither case creates a historical GL credit.

Independent failures such as excess tender refunds, missing mandatory current account configuration or actual database failure retain their existing protection.

### 10. Accounting exceptions must remain visible without GL rows

A missing-posting exception cannot be discovered reliably by querying only existing GL entries.

The durable marker belongs to the return record.

An accounting report sourced from the return record must display the marker and applicable posting disposition, including when neither the original sale nor the return generated a voucher.

An authorized accountant must be able to distinguish:

- Commercial service refunded.
- Actual posted service reversal.
- Missing historical service credit.
- Current return posting basis.

The default `accounts_manager` role has `manageAccounting`. Existing commercial reporting uses `viewReports`, which that role does not receive by default.

The dedicated accounting report avoids introducing unrelated permission grants.

T077 and T079 cover accountant visibility and export behavior.

### 11. Exception audit must remain exactly once

Each effective linked return with missing original service posting has its own stable exception identity.

Successive partial returns may legitimately create multiple exception events, one for each distinct committed return.

Repeated delivery of the same return must recover the original result without additional exception events, marker rows, refund payments or vouchers.

A failed transactional audit insert must roll back the affected return. The retry must repeat the original operation safely.

The implementation must preserve the difference between an absent historical posting and a database failure while reading posting evidence.

## Decision traceability

| Decision | Specification | Plan | Test tasks |
|---|---|---|---|
| Q1 | AC-001–007, FR-001–005 | §§1.2, 2.1 | T014–T015, T019 |
| Q2 | AC-008, AC-011–014, FR-007–009 | §§3.1–3.2 | T007, T019–T020 |
| Q3 | AC-008, AC-012, FR-008 | §§3.1–3.2 | T007, T020 |
| Q4 | AC-030–034, FR-021–023 | §3.5 | T046–T047, T076 |
| Q5 | AC-039–045, FR-025–029 | §§1.5–1.6, 4.1–4.5 | T052–T054, T076–T077 |
| Q6 | AC-053–067, FR-039–044 | §§1.7, 2.2–2.5 | T029–T033 |
| D1 | AC-051–052, AC-071–081, FR-033–035, FR-045–048 | §§1.9, 6.1–6.7 | T063–T065, T080–T082 |
| D2 | AC-060–063, AC-077, FR-041 | §§2.3, 3.4, 6.5 | T021, T031, T041, T081 |
| D3 | AC-028, AC-058–059, AC-072, FR-042 | §§1.3, 3.2–3.4, 6.3 | T019, T030, T041, T080 |
| D4 | AC-082–090, FR-021, FR-049–050 | §§1.5, 1.8, 3.5, 4.2–4.5 | T046–T047, T052–T054, T076–T077 |
| PM I01 | FR-025 | §§0.1, 1.5–1.6 | T005, T020, T053 |
| Provisional migration 0185 | Constitution Check IV | §1.1 | T005, T006 |

## Remaining Owner Decisions

None identified for Q1–Q6 or D1–D4.

All ten recorded owner answers have been incorporated.

The following implementation choices are documented technical decisions and remain subject to normal implementation review:

- Dedicated offline operation name `service.remove`.
- Stable conflict and local storage refusal identifiers.
- Pessimistic rejection of any intervening authoritative bill-version change.
- Use of the existing validated return income mapping when original service posting is unavailable and current automatic posting is enabled.
- Durable return-level exception marker and dedicated accountant-accessible report.
- Narrow extension of existing split and offline operation constraints in migration 0185.

These choices do not change the owner's commercial entitlement, removal authority or server-wins conflict rule.

## Unmapped Tasks

No uncovered implementation task was identified.

T001–T004 and T073–T075 are governance, setup and cross-cutting delivery tasks.

T076–T085 extend the original task list to cover the revised D1 and D4 contracts.

The two completed documentation tasks record decisions incorporated in the revised artifacts. All implementation, testing and delivery work remains unexecuted.

## Metrics

| Metric | Result |
|---|---:|
| User stories | 7 |
| Functional requirements | 50 |
| Success criteria | 13 |
| Total tracked requirements | 63 |
| Acceptance criteria | 90 |
| Tasks | 85 |
| Documentation decision tasks incorporated | 2 |
| Remaining tasks | 83 |
| Requirements with task coverage | 63/63 |
| Planned requirement coverage | 100% |
| Acceptance criteria with test tasks | 90/90 |
| Planned AC coverage | 100% |
| Unmapped acceptance criteria | 0 |
| Remaining owner clarification cards | 0 |
| Resolved original findings | 7 |
| Remaining original implementation risks | 15 |
| Additional implementation risks | 8 |
| Total remaining implementation risks | 23 |
| Open critical findings | 0 |
| Open high risks | 13 |
| Open medium risks | 9 |
| Open low risks | 1 |

Coverage measures planned traceability. It does not establish passing runtime behavior.

## Next Actions

1. Complete the implementation inventory and fixture preparation in T003–T004.
2. Establish failing schema, calculation, classification and refusal tests before implementing migration 0185.
3. Implement the accepted service policy, stored invoice service lines and both settlement writers.
4. Implement shared removal, protected payment serialization and lifetime persistence.
5. Implement split allocation, invoice-based service refunds, current posting behavior and accounting exceptions.
6. Implement authorized offline removal, durable command storage, authoritative replay and protected conflict recovery.
7. Verify all 90 acceptance criteria and the remaining financial, isolation and concurrency risks.
8. Complete the four constitutional gates, heavy-tier independent review, debate and findings disposition under `docs/pospay/PIPELINE.md`.

**Final disposition**: The revised specification, plan and tasks incorporate all recorded owner and PM decisions. The previous lifecycle clarification blocker, discriminator ownership ambiguity and migration-number finding are resolved at document level. Implementation may proceed through the existing delivery pipeline. Runtime verification and risk closure remain outstanding.