# Phase 1 — Closure data model

These are read projections, receipts, test controls and evidence. No new closure table. The sole proposed migration belongs to 032. All tenant data is explicitly tenant-qualified inside scoped transactions, including joins, references, replay and cleanup. Never infer authority from a branch filter. Amounts are decimal strings at boundaries, exact bigint minor units in calculations, half-up per line at KWD/BHD/OMR 3 or SAR/AED/QAR 2 decimals and scale 3 in storage.

## Deposit day and cutoff

For each collecting branch construct the requested business date's local `[00:00:00, 24:00:00)` window in its recorded IANA time zone. Convert start and next local midnight independently to instants. A single-branch report uses that window alone. A multi-branch report combines the authorised branches' separate windows, never one tenant-wide UTC day. Group by `(currency, method, provider, collectingBranch)` before rolling up within currency. Use collection and confirmed payout event timestamps for gross, payouts and signed net. Use `serviceDepositEvents.occurredAt` for collections, adjustments in and confirmed refunds. Pending and review are separate outstanding-at-cutoff subsets. Include items opened before the branch's exclusive end and unresolved at that cutoff, even from prior days. Merge authorised results before limiting. Sort newest-first by occurrence then descending stable ID. Return the latest 100 per subset with full count and truncation flag. Use pending creation or review flag time as occurrence and exclude resolutions before cutoff. `depositProviderPending` is a new API field. Keep existing review counts. Expose both subsets' full counts and truncation flags through `depositProviderItemMeta` as specified in the [4.11 contract](contracts/closure-contracts.md).

## Local field definitions

| Entity.field | Constraint |
|---|---|
| `DepositSummary.depositProviderReceipts` | Scoped list of gross provider collections by provider, immutable collecting branch, branch business day and currency. No payout subtraction or transfer reassignment. |
| `DepositSummary.netByMethod` | Signed decimal totals by actual method and currency plus per-currency total. Gross receipts less confirmed manual payouts only. Include payout-only methods and negative amounts. |
| `DepositSummary.followUpItems` | Separate pending and review subsets with full scoped counts. Latest 100 per subset, descending occurrence then stable identity. Reference is null or masked with at most the last four characters visible, never a full identifier or URL. Indicate truncation by comparing count to returned length. |
| `NoShowAlertScope.visibility` | Existing authorised company or branch visibility, evaluated for the current booking. Scheduled or confirmed, strictly past start, absent with held funds, or unresolved no-show liability. Dismiss stale items. Payout remains bound to collection scope. |
| `DepositCapMutation.deductions` | Test-only vector of applied, credited, refunded and reserved principal. Against 2.000, set exactly one to 0.500 per run. Free 1.500, reject 1.501 before mutation of balances. |
| `ReturnShareMutation.split` | Test-only allocation by funding receipt. Restore only the applied share, never the entire mixed return. For 4.000 on 8.000 funded by 2.000 deposit restore 1.000 and return 3.000 cash. Test posted and unposted separately. |
| `PayrollRunReceipt.payload` | Only {id, status: 'draft', reviewVersion, totalEmployees, exclusionCodes}. Local run UUID and positive included count. Never warnings, salaries or full run. No receipt on empty selection or failure. |
| `PayrollRunReceipt.httpStatus` | 201 for successful creation and authorised identical replay. Other mutations use their own statuses. |
| `PayrollRunReceipt.cacheControl` | Exactly private, no-store for private payroll responses including replay. |
| `PayrollRunReceipt.reviewVersion` | Integer 1 at creation, frozen in original receipt even after review. |
| `PayrollRunReceipt.exclusionCodes` | Exactly [] or ["EXISTING_LIVE_SLIP"] once regardless of count. Calculation failures are never exclusions. |
| `PayrollReviewReceipt.slipChanges` | Review-only per-slip change flags for the reviewed membership with replacement version. Bind by local slip ID, one boolean change indicator per member, no financial facts. Preserve identical authorised replay. |
| `CreditSaleCap.creditUsed` | FR-012 applies only to eligible legacy single-tender sales. Exclude returns, `tenderPlan`, `paymentAttempt`, new gift-card sales, `gift_card` tender and non-cash booking settlements. min(valid requested credit, max(0, server tender due after deposit − eligible non-credit tender)). Check available balance on effective use. Never double-subtract a deposit or consume unused credit. |
| `GiftCardMixedExcess.overpaymentCredit` | FR-013 excludes the FR-012 cap. Preserve 2.000 credit. Retained excess after change on eligible mixed sale only. 11.235 cash + 2.000 credit − (10.999 gift card + 2.000 item) = 0.236 Customer Advances credit, 0.000 net AR. No gift-card value change or duplicate effect. |
| `StaffEdit.updatedAt` | Server-issued committed user version from the same successful scope update. Apply to the matching open editor only. Preserve draft edits and compare on next save. Never advance from a failed write or silently adopt a concurrent profile edit. |
| `StaffUploadError.code` | INVALID_EXPIRY_DATE, INVALID_DOCUMENT_TYPE, INVALID_FILE_TYPE, FILE_TYPE_MISMATCH, EMPTY_FILE, FILE_TOO_LARGE, STORAGE_LIMIT, STORAGE_UNAVAILABLE or STAFF_INACTIVE. Each has a distinct localised remedy. Preserve other existing errors. |
| `PosRefusal.code` | NO_PLAN on refused sale requires actionable plan guidance. No bypass. |
| `StatementSettlementError.code` | ACCOUNTING_CONFIGURATION_REQUIRED on bank settlement requires localised accounting guidance. Correction of the reference clears only the relevant validation state. |
| `BookingTransaction.lockTimeoutMs` | Existing 5000 ms transaction-local lock budget for eligible create/change writers. Preserve buffer exclusion. |
| `BookingTransaction.statementTimeoutMs` | OQ-08. For create/change in `src/lib/appointments/booking/http.ts`, keep `SET LOCAL lock_timeout = '5000ms'` and exclude `buffer` from both settings. Ops must check the effective production role/session `statement_timeout` and its source read-only. Add `SET LOCAL statement_timeout = '15000ms'` unless PM/Ops formally certify and record an override covering all eligible writers with an equal or tighter positive production deadline (1–15000 ms). |
| `ClosureEvidence.baselineSha` | Full 40-hex tested revision on each receipt. Distinguish audit base from final merged product revision. Retest changed code on its actual head. |
| `ClosureEvidence.viewports` | Eight distinct pairs ar/RTL and en/LTR × 390/820/1024/1440 CSS px per changed screen with overflow, keyboard, columns, touch measurements and sanitised evidence. |
| `ClosureEvidence.bundleStats` | Production client stats with identified route ownership, zero initial jsqr including manager, zero native-success fallback chunks and proven deferred fallback success. |
| `ClosureEvidence.realDeviceTiming` | Per action and device family record OS/browser, build SHA, eligible denominator, successes, individual durations, pass/fail within 10 s from valid presentation, qualifying share (011 SC-001) and 011 SC-013 native/fallback observations. Require nonempty separate iPhone Safari and Android cohorts and at least 95% per action. No emulation or pooled averages. |

## Imported payroll constraints

These aliases resolve directly to the [032 model](../032-salon-payroll/data-model.md). Apply its storage, nullability, keys, lifecycle and transition rules unchanged. The first six belong to the run and slip section. The last six belong to commission and recovery.

| Entity.field | Sole definition |
|---|---|
| `Run.branchId` | [032 Run.branchId](../032-salon-payroll/data-model.md#run-and-slip) |
| `Run.reviewVersion` | [032 Run.reviewVersion](../032-salon-payroll/data-model.md#run-and-slip) |
| `Run.posting` | [032 Run.posting](../032-salon-payroll/data-model.md#run-and-slip) |
| `Slip.period` | [032 Slip.period](../032-salon-payroll/data-model.md#run-and-slip) |
| `Slip.evidence` | [032 Slip.evidence](../032-salon-payroll/data-model.md#run-and-slip) |
| `Slip.amounts` | [032 Slip.amounts](../032-salon-payroll/data-model.md#run-and-slip) |
| `Allocation.identity` | [032 Allocation.identity](../032-salon-payroll/data-model.md#commission-and-recovery) |
| `Allocation.amounts` | [032 Allocation.amounts](../032-salon-payroll/data-model.md#commission-and-recovery) |
| `Allocation.releasedAt` | [032 Allocation.releasedAt](../032-salon-payroll/data-model.md#commission-and-recovery) |
| `Recovery.identity` | [032 Recovery.identity](../032-salon-payroll/data-model.md#commission-and-recovery) |
| `Recovery.reversedAt` | [032 Recovery.reversedAt](../032-salon-payroll/data-model.md#commission-and-recovery) |
| `Pool.salaryBasis` | [032 Pool.salaryBasis](../032-salon-payroll/data-model.md#commission-and-recovery) |

## Relationships and transitions

A booking can move while the deposit stays with its collecting branch. A receipt funds applications and dispositions. A deposit-funded return un-applies per receipt and opens one pending request until explicit resolution. Reservation and confirmed payment cannot consume the same funds twice. The daily read projects these events without moving money.

Creation, versioned review, submission and eligible cancellation use the [032 operations](../032-salon-payroll/contracts/operations.md) state machine. Creation and review have distinct operation scopes. An allocation ties one approved edition to a slip. Recovery references an advance. Cancellation preserves historical records. Salary basis belongs to the pool month.

A closure receipt belongs to one revision and check. Record observed, failed, blocked and skipped states separately. Only a verified observation can support acceptance. Never retain raw personal, bank, camera, location or connection data in evidence.
