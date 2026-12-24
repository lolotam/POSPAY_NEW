# Feature Specification: Restaurant service charge (station 5.2)

**Feature Branch**: `spec/019-service-charge`

**Created**: 2026-12-19

**Revised**: 2026-12-19

**Status**: Revised specification incorporating owner decisions Q1–Q6 and D1–D4 and PM integration decisions.

**Delivery**: Heavy tier. Constitution 1.1.1 applies.

**Input**: Allow restaurants to apply a configurable percentage service charge to dine-in bills. Support authorized, reasoned removal from individual bills, including offline initiation. Preserve existing discounts, taxes, voluntary tips, bill splitting, payments, returns, accounting, printing and offline trading.

## Clarifications

### Session 2026-12-19

Owner answers recorded 2026-12-19 via PM.

| ID | Decision | Owner answer |
|---|---|---|
| Q1 | Configuration scope | One restaurant-wide percentage for all branches, disabled by default. |
| Q2 | Discount treatment | Calculate service after discounts. |
| Q3 | Tax treatment | Tax applies to food only. Service is not taxed. Keep this as a configuration-safe default if tax rules allow. |
| Q4 | Service refunds | Refund service proportionally to the returned amount. |
| Q5 | Accounting classification | Post service inside the existing sales revenue account. No new income account, chart change or backfill. Identify service income separately in reports and the GL through a typed line identity, following the inventory COGS rounding approach. |
| Q6 | Individual bill removal | Owner, manager and cashier may remove service from an individual bill by default. A dedicated permission governs removal. A reason is mandatory. The activity/audit log records the actor, bill, amount removed and reason. |

Owner answers to follow-up questions D1–D4, recorded 2026-12-19 via PM.

| ID | Decision | Owner answer |
|---|---|---|
| D1 | Offline removal | The cashier MAY remove the service charge offline. The removal (who, bill, amount, mandatory reason) is queued on the register and recorded/audited server-side on reconnect. Conflict rule: if the bill changed server-side meanwhile, server state wins and the cashier sees why. |
| D2 | Removal boundary | Removal only on an entire unpaid, unsplit bill. A split must be undone first. Any issued part or partial payment blocks it. |
| D3 | Persistence | Removal sticks for the whole bill. Later items carry no service charge. No restore. |
| D4 | Return without historical posting | The return does NOT fail. The service refund is computed from the invoice's stored service line even when the historical service posting is missing, and the case is flagged in the audit/report for the accountant. |

PM decisions recorded 2026-12-19.

| ID | Decision |
|---|---|
| Migration | Original PM assignment: `0184` (superseded). This branch uses `0185_restaurant_service_charge.sql` provisionally; confirm merge order at T074. |
| I01 | Station 019 introduces the generic persisted `lineKind` discriminator on sale and GL lines. Initial supported values are `'goods'` and `'service_charge'`. Inventory station 028 will later extend it with `'cogs_rounding_settlement'`. |

The detailed conflict classification, replay protocol, accounting fallback and report representation below implement these decisions. Their technical identifiers are defined by this specification and plan.

## User Scenarios & Testing

All monetary examples use KWD unless explicitly stated otherwise. The default service percentage in examples is 10%. This does not enable service automatically.

### User Story 1 — Configure the restaurant charge (Priority P1)

As an owner, I want to configure one service percentage across the restaurant so that every branch applies the same charging policy.

**Independent test**: Enable, change and disable the percentage across two branches. Exercise authorized and unauthorized configuration requests.

| AC | Given | When | Then |
|---|---|---|---|
| AC-001 | A restaurant with default settings | A cashier creates a KWD 10.000 dine-in bill | Service is KWD 0.000 and payable is KWD 10.000. |
| AC-002 | An owner enables 10% | Cashiers create KWD 10.000 dine-in bills in branches A and B | Each bill carries KWD 1.000 service and KWD 11.000 payable. |
| AC-003 | An enabled restaurant policy | An owner saves 12.50% and then disables service | A new KWD 10.000 bill carries KWD 1.250 at 12.50%. Bills created after disabling carry KWD 0.000. |
| AC-004 | An owner configuring service | Enabled rates of 0%, negative percentages, 100.01%, excessive precision or malformed values are submitted | Each fails with `400 SERVICE_CHARGE_RATE_INVALID`. Valid 10%, 12.50% and 100% succeed. |
| AC-005 | Default role permissions | A manager, cashier, waiter or chef attempts configuration | Each receives `403 SERVICE_CHARGE_FORBIDDEN`. An authorized owner succeeds. Existing effective `manageSettings` grants remain applicable. |
| AC-006 | A retail or salon company | Its owner attempts to enable restaurant service | The request fails with `400 SERVICE_CHARGE_INELIGIBLE`. |
| AC-007 | Service is configured at 10% | An authorized owner changes it to 15% | Exactly one committed configuration activity records tenant, actor, scope, time, previous and new settings. Refused changes leave settings unchanged. |

### User Story 2 — See and collect the correct bill (Priority P1)

As a cashier or waiter, I want every guest-facing bill and checkout path to show the same automatic service calculation before payment.

**Independent test**: Create, edit, park, resume and settle equivalent bills through POS and Orders.

| AC | Given | When | Then |
|---|---|---|---|
| AC-008 | KWD 10.000 food, KWD 2.000 discount, 10% service, 5% exclusive tax and KWD 0.500 voluntary tip | A cashier opens payment | Eligible base is KWD 8.000, service KWD 0.800, tax KWD 0.400 and payable KWD 9.700. |
| AC-009 | The bill in AC-008 | A waiter resumes it on another authorized device | POS, running bills, order detail and payment preview show identical components and KWD 9.700 payable. |
| AC-010 | KWD 10.000 merchandise | A cashier selects takeaway, delivery or drive-through | Service is KWD 0.000. Existing delivery fees remain separate. A submitted positive service amount fails with `400 SERVICE_CHARGE_INELIGIBLE`. |
| AC-011 | KWD 9.000 food plus KWD 1.000 modifiers | An authorized cashier applies KWD 2.000 discount or an equivalent 20% discount | Eligible base is KWD 8.000 and service is KWD 0.800. Existing discount limits still apply. |
| AC-012 | A 10% policy | A cashier prices KWD 10.000 with 5% exclusive tax, KWD 10.500 including KWD 0.500 tax, and KWD 10.000 exempt food | Service is KWD 1.000 in each case. Payables are KWD 11.500, KWD 11.500 and KWD 11.000 respectively. Mixed tax treatment remains unchanged. |
| AC-013 | A 10% policy | Eligible bases are KWD 0.005, KWD 0.004, two KWD 0.005 lines and AED 10.05 | Service is respectively KWD 0.001, KWD 0.000, KWD 0.001 and AED 1.01. |
| AC-014 | Empty, fully discounted or free merchandise, or gift-card issuance | A cashier prices the bill | Each excluded contribution adds KWD 0.000 to the service base. Existing empty-bill settlement restrictions remain. |
| AC-015 | KWD 10.000 food, KWD 1.000 service and KWD 0.500 tip | A cashier redeems KWD 2.000 loyalty value | Payable is KWD 9.500. An attempted KWD 11.001 redemption fails with `400 LOYALTY_OVER_PRE_TIP_CAP`. |
| AC-016 | An accepted KWD 11.000 bill with KWD 1.000 service | A client submits KWD 0.999 service, KWD 10.999 payable or KWD 10.000 payable | Settlement fails with `409 SERVICE_CHARGE_MISMATCH` without invoice, payment, stock, drawer or GL effects. |
| AC-017 | A KWD 10.000 order saved at 10% | The owner changes the policy to 15% and a waiter adds KWD 2.000 food | The saved order carries KWD 1.200 service. A new KWD 12.000 order carries KWD 1.800. |
| AC-018 | Equivalent KWD 10.000 dine-in orders with KWD 1.000 service and KWD 0.500 tip | A cashier settles one through POS and an authorized user completes the other through Orders | Each path creates exactly one KWD 11.500 invoice with identical service evidence and one stored positive `service_charge` line. |
| AC-019 | An open KWD 11.000 invoice | A cashier tenders KWD 20.000 cash, KWD 5.000 cash plus KWD 6.000 card, or KWD 5.000 cash plus KWD 6.000 authorized receivable in independent cases | The cash case retains KWD 11.000 and returns KWD 9.000 change. The mixed payment settles exactly. The receivable case leaves KWD 6.000 outstanding. |
| AC-020 | A missing or closed cash shift, an unauthorized collector or a restricted order type | A cashier attempts cash settlement, a chef attempts collection, or a waiter attempts delivery | Existing `400 OPEN_SHIFT_REQUIRED`, `409 SHIFT_NOT_OPEN`, `403` for `createSales` and `403 ORDER_TYPE_NOT_ALLOWED` apply as appropriate. |
| AC-021 | A protected KWD 11.000 payment | Concurrent retries or a changed KWD 11.500 submission arrive | Identical retries recover one invoice. Changed terms fail with the applicable protected-attempt conflict or `409 SERVICE_CHARGE_MISMATCH`. No duplicate collection occurs. |

### User Story 3 — Split a charged bill (Priority P1)

As a cashier or waiter, I want each guest to pay an exact share of the accepted service without recalculating the restaurant's charge.

**Independent test**: Split by item and equally, settle in reverse order, redistribute unpaid parts and repeat with an authorized removed charge.

| AC | Given | When | Then |
|---|---|---|---|
| AC-022 | KWD 6.000 and KWD 4.000 food with KWD 1.000 service | A cashier splits by item | Service shares are KWD 0.600 and KWD 0.400. Payables are KWD 6.600 and KWD 4.400. |
| AC-023 | The same items with KWD 1.000 header discount | A cashier splits by item | Eligible discounted shares are KWD 5.400 and KWD 3.600. KWD 0.900 service divides into KWD 0.540 and KWD 0.360. |
| AC-024 | KWD 10.000 food and KWD 1.000 service | A cashier divides equally among three guests | Merchandise shares are KWD 3.334, KWD 3.333 and KWD 3.333. Service shares are KWD 0.333, KWD 0.334 and KWD 0.333. Payables are KWD 3.667, KWD 3.667 and KWD 3.666. |
| AC-025 | The equal split in AC-024 | The second guest pays first with KWD 0.250 additional tip | Its invoice totals KWD 3.917. Original service allocations remain unchanged. |
| AC-026 | An issued KWD 6.600 part containing KWD 0.600 service | A manager redistributes unpaid parts | Issued service remains KWD 0.600. Exactly KWD 0.400 service remains available. A cashier lacking `manageSales` receives `403 SPLIT_MANAGER_REQUIRED`. |
| AC-027 | A changed split allocation | Another device submits the previous digest or an incorrect part total | The existing `409 SPLIT_CHANGED` or `409 SPLIT_TOTAL_CHANGED` refusal applies. |
| AC-028 | A KWD 10.000 bill with an accepted removal of KWD 1.000 | A cashier splits it into two equal parts | Each part totals KWD 5.000 with KWD 0.000 service. Undo and permitted redistribution preserve the removal. No second removal activity is created. |

### User Story 4 — Correct, return or void a charged bill (Priority P1)

As a manager, I want corrections and refunds to reverse the appropriate service amount without exceeding the original entitlement, including when the original GL posting is absent.

**Independent test**: Edit an unpaid bill, process successive returns, return a split invoice, exercise missing historical posting cases and void an eligible unsplit sale.

| AC | Given | When | Then |
|---|---|---|---|
| AC-029 | KWD 10.000 editable food and KWD 1.000 service | An authorized waiter removes KWD 4.000 food | Service becomes KWD 0.600 and payable becomes KWD 6.600. A stale edit returns `409 CONFLICT`. |
| AC-030 | A KWD 11.000 invoice containing a KWD 1.000 stored service line | A manager returns KWD 4.000 eligible food, followed by the remaining KWD 6.000 | Service reversals are KWD 0.400 and KWD 0.600. Refunds total KWD 11.000 despite subsequent policy changes. |
| AC-031 | Three equal eligible KWD 3.000 food contributions and KWD 1.000 accepted service allocated to an invoice | A manager returns each contribution separately | Service reversals are KWD 0.333, KWD 0.334 and KWD 0.333. An excess reversal receives `409 SERVICE_CHARGE_REFUND_EXCEEDED`. |
| AC-032 | An issued split invoice containing KWD 4.000 merchandise, KWD 0.400 service and KWD 0.200 additional tip | A manager returns all its eligible merchandise | Refundable value is KWD 4.400. The tip and other invoices remain unchanged. |
| AC-033 | A KWD 11.000 invoice paid KWD 3.000 cash and KWD 8.000 card | A manager requests KWD 4.400 entirely in cash | The request fails with `400 REFUND_SPLIT_OVER_CAP`. A cashier without `processReturns` receives HTTP 403. |
| AC-034 | KWD 11.000 pre-redemption payable and KWD 2.000 accepted loyalty redemption | A manager processes a full return | The original redemption is restored under existing rules. Monetary refunds cannot exceed KWD 9.000. Service reversal is KWD 1.000. |
| AC-035 | An unpaid KWD 11.000 order, a paid unsplit KWD 11.000 invoice and an issued dine-in split invoice | An authorized manager cancels or voids each applicable record | Cancellation creates no service posting. The eligible void reverses KWD 1.000 service exactly once where originally posted. Repeated void returns `400 SALE_ALREADY_VOIDED`. Dine-in split void returns `409 SPLIT_VOID`. |
| AC-036 | A KWD 10.000 invoice with KWD 1.000 removed before settlement | A manager returns all merchandise or voids the eligible invoice | Service reversal is KWD 0.000. The customer receives no service refund. The original removal activity remains available. |

### User Story 5 — Reconcile receipts, reports and accounting (Priority P1)

As an owner, manager or accountant, I want service income identifiable separately in commercial reports and the GL while retaining the existing sales revenue account and seeing refunds whose original service posting is unavailable.

**Independent test**: Settle a charged sale, return part of it, inspect both line identities and compare receipts, reports, exports and drawer amounts. Repeat without an original service posting.

| AC | Given | When | Then |
|---|---|---|---|
| AC-037 | A KWD 11.000 invoice with 10% service | A cashier prints it and later reprints after the rate changes to 15% | Both show KWD 10.000 merchandise and KWD 1.000 service at 10%. The reprint retains its COPY marking. |
| AC-038 | A KWD 4.400 return containing KWD 0.400 reversed service | A manager prints its refund document | The document identifies the KWD 0.400 reversal with the correct refund sign. Kitchen preparation tickets contain no service amount or removal reason. |
| AC-039 | KWD 10.000 merchandise, KWD 1.000 service, KWD 0.500 exclusive tax and automatic posting enabled | A cashier settles KWD 11.500 | The voucher debits the applicable tender KWD 11.500, credits the existing sales revenue account KWD 10.000 with `lineKind = 'goods'` and KWD 1.000 with `lineKind = 'service_charge'`, and credits tax payable KWD 0.500. |
| AC-040 | An original KWD 11.000 cash sale posted to sales account A with KWD 1.000 typed service income | The current mapping changes to B and a manager returns KWD 4.000 food | The refund reverses KWD 0.400 against the original service line's account A and cost center. Net commercial service income is KWD 0.600. Cash retained is KWD 6.600. No missing-posting marker appears. |
| AC-041 | Automatic posting is disabled | A cashier settles a KWD 11.000 sale with KWD 1.000 service | The invoice retains a KWD 1.000 `service_charge` line and commercial reports retain KWD 1.000 service. No automatic GL voucher is issued. |
| AC-042 | Automatic posting is enabled and the required existing sales income mapping is missing, foreign, inactive, a group or an invalid root | A cashier attempts a KWD 11.000 sale | The existing accounting refusal contract applies. No partial invoice, stock, payment, drawer or GL effect survives. |
| AC-043 | KWD 1.000 issued service and KWD 0.400 effective service refund | An authorized owner reviews daily sales, sales summary, restaurant and shift summaries and corresponding exports | Gross service is KWD 1.000, reversed service KWD 0.400 and net service KWD 0.600. The GL identifies typed service revenue separately within the existing account when posted. |
| AC-044 | A KWD 11.000 bill split into two invoices and another bill with KWD 1.000 removed | An authorized manager reconciles reports | The charged bill contributes two original sales, one restaurant order, KWD 10.000 merchandise and KWD 1.000 service. The removed bill contributes KWD 0.000 service. Voided sales and unpaid parts contribute zero service. |
| AC-045 | Original sale and return occur on different dates or branches are filtered | An owner reviews reports and a cashier without `viewReports` requests the same protected report | Each amount appears in its applicable tenant date and branch scope. The unauthorized cashier receives HTTP 403. |
| AC-046 | A charged, removed, pending-removal or conflicted bill, or a flagged return | The authorized user views every changed screen at 390, 820, 1024 and 1440 px in Arabic and English | Amounts, explanations, markers and actions remain readable with Latin digits, no horizontal page scrolling and touch targets of at least 44 px below 1024 px. |

### User Story 6 — Continue eligible offline trading (Priority P1)

As a cashier, I want a prepared register to calculate service and permit authorized removal during an outage, preserve my actions and explain any server conflict when it reconnects.

**Independent test**: Prepare at 10%, disconnect, create and resume bills, remove service, settle cash, restart, change server state and synchronize twice.

| AC | Given | When | Then |
|---|---|---|---|
| AC-047 | A valid prepared register authorized for dine-in cash sales at 10% | A cashier creates, parks, resumes and settles KWD 10.000 food offline | The receipt shows KWD 1.000 service and KWD 11.000 collected. Restart preserves the accepted evidence. |
| AC-048 | A valid prepared KWD 11.000 offline action captured at 10% | The owner changes the current rate to 15% before synchronization | Synchronization preserves KWD 1.000 service and KWD 11.000 total. The policy difference is recorded. |
| AC-049 | A successfully synchronized KWD 11.000 action | The register retries synchronization twice | Exactly one invoice, one collection and at most one automatic sale voucher exist. The posted voucher has exactly one `service_charge` credit when automatic posting is enabled. |
| AC-050 | Missing, expired or unverifiable service evidence, or a submitted KWD 0.900 charge against a verified KWD 1.000 calculation | The cashier attempts offline settlement or the server receives the action | Unavailable evidence blocks affected local settlement with `SERVICE_CHARGE_OFFLINE_UNAVAILABLE`. A conflicting captured action enters review with `SERVICE_CHARGE_MISMATCH`. Previously collected money remains visible. |
| AC-051 | A prepared register, an authorized cashier, a verified unpaid unsplit KWD 11.000 bill and a disconnected network | The cashier removes KWD 1.000 with reason `Guest complaint` | The register durably queues one removal with actor, bill, amount, currency, reason and version evidence. The bill shows KWD 0.000 service, KWD 10.000 payable and a visible pending-sync status. Offline split, configuration and returns remain unavailable. |
| AC-052 | An authorized KWD 1.000 removal already committed online and included in verified prepared bill evidence | A cashier resumes and settles the KWD 10.000 bill offline | Service remains KWD 0.000 and payable KWD 10.000. Synchronization creates no duplicate removal event. An unproven removal enters review. |

### User Story 7 — Remove service from an individual bill (Priority P1)

As an authorized owner, manager or cashier, I want to remove the automatic service charge from a specific bill with a mandatory reason so that the exception is traceable.

**Independent test**: Remove service using each default role, exercise overrides and stale requests, verify the committed audit entry, and attempt removal after splitting and collection.

| AC | Given | When | Then |
|---|---|---|---|
| AC-053 | Three independent open, unpaid, unsplit KWD 11.000 dine-in bills, each carrying KWD 1.000 service | An owner, manager and cashier respectively remove service with a valid reason | Each succeeds under default permissions. Each bill becomes KWD 10.000 payable with KWD 0.000 service. Other bills and the restaurant policy remain unchanged. |
| AC-054 | Default waiter and chef permissions | Each attempts to remove KWD 1.000 service | Each receives `403 SERVICE_CHARGE_REMOVAL_FORBIDDEN`. No bill or financial mutation or successful removal event occurs. |
| AC-055 | The tenant revokes `removeServiceCharge` from a cashier or explicitly grants it to an eligible waiter | Each attempts removal from an accessible KWD 11.000 bill | The revoked cashier receives `403 SERVICE_CHARGE_REMOVAL_FORBIDDEN`. The granted waiter succeeds with a valid reason and existing order access. |
| AC-056 | An authorized cashier and an open KWD 11.000 bill | The reason is omitted, empty, whitespace-only or exceeds 500 characters after trimming | Missing or blank reasons return `400 SERVICE_CHARGE_REASON_REQUIRED`. Excessive length returns `400 SERVICE_CHARGE_REASON_INVALID`. Service remains KWD 1.000. |
| AC-057 | Cashier C removes KWD 1.000 from bill B with reason `Guest complaint` | An authorized activity-log viewer opens the committed event | Exactly one event identifies C, B, branch, tenant, KWD 1.000 removed, currency, reason, time and before/after totals. An unauthorized viewer cannot retrieve the event. |
| AC-058 | A KWD 10.000 bill after removal | A waiter adds KWD 2.000 food and resumes the bill on another device | Service remains KWD 0.000 and payable becomes KWD 12.000. The original audit amount remains KWD 1.000. No restore action exists. |
| AC-059 | A manager or cashier has removal permission | The client supplies KWD 0.500 replacement service, a replacement rate, an unapproved zero-service override or a restore flag | The request fails with `403 SERVICE_CHARGE_OVERRIDE_FORBIDDEN`. Only the dedicated full-removal operation can establish removal state. |
| AC-060 | A KWD 11.000 bill has an active split with two unpaid KWD 5.500 parts | A cashier attempts removal | The request fails with `409 SERVICE_CHARGE_SPLIT_ACTIVE`. After an authorized undo, a fresh full-removal operation may succeed on the restored unpaid bill. |
| AC-061 | One KWD 6.600 part has issued with KWD 0.600 service and KWD 4.400 remains outstanding | An owner or manager requests removal from the bill or remaining part | The request fails with `409 SERVICE_CHARGE_PAYMENT_STARTED`. Issued service stays KWD 0.600 and outstanding service stays KWD 0.400. |
| AC-062 | An invoice has received KWD 3.000 of KWD 11.000, has been fully paid, or has already issued on account | A cashier requests removal | The request fails with `409 SERVICE_CHARGE_PAYMENT_STARTED`. Existing settlement, receivable and return evidence remain unchanged. |
| AC-063 | An unresolved terminal or offline payment protects KWD 11.000 | An owner attempts removal | The request fails with the existing `409 PAYMENT_VERIFICATION_PENDING` or applicable protected-attempt conflict. The protected amount and evidence remain unchanged. |
| AC-064 | An authorized online removal succeeds | The cashier repeats the identical request, submits another request with a fresh key, or reuses the original key with a changed reason | Identical retry recovers the original success. A fresh request returns `409 SERVICE_CHARGE_ALREADY_REMOVED`. Changed content under the original key receives the existing HTTP 422 idempotency refusal. Exactly one successful removal event exists. |
| AC-065 | The service is disabled, rounds to KWD 0.000, or the order is ineligible | A cashier requests removal | A zero eligible charge returns `409 SERVICE_CHARGE_NOT_APPLIED`. An ineligible order returns `400 SERVICE_CHARGE_INELIGIBLE`. No successful removal event exists. |
| AC-066 | Permission resolution is loading, stale, failed or unavailable | A cashier opens the bill or directly submits an online removal | The UI does not enable removal from role defaults. The server fails closed on unreadable authorization. No mutation occurs. |
| AC-067 | A cashier submits a stale bill version, two removals race, or the activity insert fails | The server processes the request | An otherwise eligible stale request receives `409 CONFLICT`. At most one removal commits. An activity failure rolls back the bill mutation and leaves KWD 1.000 service intact. |
| AC-068 | Restaurant A charges 10% and B charges 15%, each with KWD 10.000 merchandise | A user of A attempts to view, alter, remove, settle, print, refund, synchronize or report B's charge | The independent totals are KWD 11.000 and KWD 11.500. Foreign references receive the applicable scoped 403 or non-disclosing 404. No cross-tenant effects occur. |
| AC-069 | A historical KWD 10.000 invoice or saved order without service evidence | Service is enabled and the record is resumed, printed, refunded or reconciled | It retains KWD 0.000 service. No service posting, removal event or missing-posting marker is inferred. |
| AC-070 | A settlement or return would affect service, stock, tenders and accounting | A persistence failure or independently required posting failure occurs | The entire transition rolls back. Retrying a completed operation recovers the original result without duplicate financial effects. Absence of the original service posting alone is handled under D4. |

### Additional acceptance scenarios — Offline removal and reconciliation

These scenarios extend US6 and US7.

| AC | Given | When | Then |
|---|---|---|---|
| AC-071 | Cashier C has queued removal of KWD 1.000 from an unchanged KWD 11.000 bill offline | The register reconnects and synchronizes twice | The server validates C's authority and bill evidence, commits KWD 0.000 service and KWD 10.000 payable, and records exactly one successful removal activity attributed to C with the register, capture time and server time. The register shows confirmed removal. |
| AC-072 | An authorized cashier creates a KWD 10.000 dine-in bill offline at 10% | The cashier removes KWD 1.000, adds KWD 2.000 food, restarts and settles KWD 12.000 cash before reconnecting | The queue preserves creation, removal, edit and settlement dependencies. Replay produces one KWD 12.000 invoice, KWD 0.000 service, one collection and one removal event for KWD 1.000. No service revenue is posted. |
| AC-073 | A default waiter, chef, cashier with a revoked prepared permission, or cashier without valid prepared evidence | Each attempts an offline removal of KWD 1.000 | The unauthorized roles receive `SERVICE_CHARGE_REMOVAL_FORBIDDEN`. Missing or invalid evidence produces `SERVICE_CHARGE_OFFLINE_UNAVAILABLE`. No command or zero-service projection is committed. An eligible explicitly granted waiter with valid evidence succeeds. |
| AC-074 | A cashier has valid offline authority and KWD 1.000 service | The cashier submits a blank or oversized reason, or local durable storage fails | Invalid reasons produce the corresponding reason code. Storage failure produces `SERVICE_CHARGE_REMOVAL_NOT_SAVED`. Service remains KWD 1.000 and payable KWD 11.000. No partial queue or bill update survives. |
| AC-075 | A cashier queues KWD 1.000 removal against a KWD 11.000 server bill | Another authorized user adds KWD 2.000 food before synchronization | Replay rejects the removal with `SERVICE_CHARGE_BILL_CHANGED`. The cashier sees that the bill changed, the attempted KWD 1.000 removal, current KWD 1.200 service and KWD 13.200 payable. The server bill remains unchanged by the removal. |
| AC-076 | A cashier queues KWD 1.000 removal against a verified bill | Another user changes quantities, modifiers, discount, tax evidence, tip, customer, table, order type, accepted policy or another versioned bill field, including a change later undone | Replay rejects the stale command even if the final payable again equals KWD 11.000. It returns the applicable state-specific refusal or `SERVICE_CHARGE_BILL_CHANGED`. The cashier sees the translated reason and refreshed accessible state. |
| AC-077 | A cashier queues KWD 1.000 removal | Before replay another user cancels or closes the order, creates an unpaid split, issues a part, collects KWD 3.000, or starts a protected payment in independent cases | Replay returns `SERVICE_CHARGE_BILL_CLOSED`, `SERVICE_CHARGE_SPLIT_ACTIVE`, `SERVICE_CHARGE_PAYMENT_STARTED` or `PAYMENT_VERIFICATION_PENDING` as applicable. No successful removal event or financial rewrite occurs. The cashier sees the current status and appropriate next action. |
| AC-078 | Cashier C queues KWD 1.000 removal and another authorized manager independently removes the same service first | C reconnects | C's distinct command receives `SERVICE_CHARGE_ALREADY_REMOVED`. The register shows that service was already removed elsewhere and displays KWD 0.000 service and KWD 10.000 payable. The manager's original successful event remains the only successful removal. |
| AC-079 | A cashier queues a valid KWD 1.000 removal and the owner later changes the restaurant rate to 15% without altering the bill | Synchronization occurs | The accepted 10% bill snapshot remains authoritative. Exactly KWD 1.000 is removed. The current policy change alone creates no bill conflict. |
| AC-080 | A cashier queued removal and collected KWD 10.000 offline, but the server bill subsequently changed to KWD 13.200 | Synchronization rejects the removal | The cashier sees the rejection, KWD 10.000 captured, current KWD 13.200 payable and a payment-review instruction. The dependent collection enters protected reconciliation. No automatic additional KWD 3.200 collection, refund, invoice, repricing or duplicate drawer movement occurs. |
| AC-081 | An authorized offline removal is queued | An identical command is replayed, a command identity is reused with changed reason or amount, current permission is revoked before first application, or server activity persistence fails | Identical finalized commands recover their recorded outcome. Changed content receives `COMMAND_CHANGED`. Revoked permission produces `SERVICE_CHARGE_REMOVAL_FORBIDDEN`. Audit persistence failure leaves the bill unchanged and allows safe retry of the original command. No duplicate successful activity exists. |

### Additional acceptance scenarios — Returns without historical service posting

These scenarios extend US4 and US5.

| AC | Given | When | Then |
|---|---|---|---|
| AC-082 | A KWD 11.000 invoice contains KWD 10.000 eligible food and a stored KWD 1.000 `service_charge` line. Automatic posting was disabled and remains disabled | A manager with `processReturns` returns KWD 4.000 food | The return succeeds for KWD 4.400 including KWD 0.400 service. No GL voucher is created. Exactly one missing-posting audit event and one accountant-visible marker identify the return. |
| AC-083 | The invoice in AC-082 was issued with automatic posting disabled. Automatic posting is now enabled with valid existing mappings | A manager returns KWD 4.000 food | The return succeeds for KWD 4.400. One balanced return voucher debits ordinary revenue KWD 4.000 and typed service KWD 0.400 using the applicable validated return income mapping, and credits cash KWD 4.400. The audit and report identify missing original service posting and the fallback basis. No historical sale voucher is created. |
| AC-084 | A KWD 11.000 invoice has a valid KWD 1.000 stored service line but its historical typed GL service line is missing despite posting having been enabled | An authorized manager returns all KWD 10.000 eligible food | The manager receives a successful KWD 11.000 return with KWD 1.000 service reversal. The missing original service posting is flagged. No missing-posting refusal occurs. |
| AC-085 | An invoice has KWD 1.000 stored service, KWD 10.000 eligible food, missing original service posting and a current restaurant rate of 15% | A manager returns KWD 4.000 and then KWD 6.000 eligible food | Reversals are KWD 0.400 and KWD 0.600. Each effective return has one distinct audit event and marker. Combined service refunds are KWD 1.000. Another service refund receives `409 SERVICE_CHARGE_REFUND_EXCEEDED`. |
| AC-086 | A split invoice contains KWD 3.333 eligible merchandise, a stored KWD 0.334 service share, KWD 0.250 additional tip and no original service posting | A manager returns all its merchandise | The refund is KWD 3.667 including KWD 0.334 service. The tip is excluded. Other split invoices remain unchanged. The return is flagged for the accountant. |
| AC-087 | A missing-posting return reverses KWD 0.400 service | An authorized `accounts_manager` opens the accounting exception report and export, and a cashier without accounting access requests them | The accountant sees original invoice, return, date, branch, currency, KWD 0.400 service, posting status and `SERVICE_CHARGE_ORIGINAL_POSTING_MISSING`. The cashier receives HTTP 403. An authorized activity viewer sees the corresponding actor and audit event. |
| AC-088 | A KWD 4.400 missing-posting return including KWD 0.400 service has committed | The manager retries the identical return, refreshes reporting and exports twice | Exactly one return, one effective KWD 0.400 reversal, one exception event, one report marker and at most one automatic return voucher exist. Commercial totals and drawer amounts remain unchanged by retries. |
| AC-089 | An original invoice has KWD 1.000 correctly posted service, or has KWD 0.000 service because of removal, disabled policy or legacy status | A manager performs an eligible return | Correctly posted service uses the original account and cost center. Zero-service cases reverse KWD 0.000. None receives a missing-service-posting marker. |
| AC-090 | A KWD 1.000 stored service line lacks a historical GL posting | A manager attempts an excessive refund, an invalid tender refund, a return without permission, or a return whose required audit insert or current mandatory GL write fails | Existing independent refusals and atomic rollback apply. Missing historical posting alone never blocks a valid return. No failed transition leaves a committed refund, exception marker, audit event or partial voucher. |

## Edge Cases

| Case | Required behavior |
|---|---|
| Dine-in changes to takeaway before submission | Service becomes zero. Preserve valid discount, tip and delivery behavior. |
| Order type changes after kitchen submission | Existing restaurant mutation restrictions apply. |
| Missing table on dine-in | Existing send and settlement restrictions apply. |
| Previously removed bill changes order type and becomes eligible again | Preserve its accepted removal under D3. |
| Removed bill receives another discount | Recompute ordinary components and retain zero service. |
| Removed bill receives a new item | Preserve removal. Keep the historical removed amount immutable. |
| Unpaid order is cancelled | No revenue or refund posting. Keep historical removal evidence. |
| Service refund after a policy change | Use original issued service-line evidence. |
| Fully redeemed charge-bearing invoice | Preserve service recognition and loyalty accounting without inventing cash. |
| Equal split produces a service share with zero allocated eligible merchandise | Preserve the accepted allocation and release its remaining service on full return of that invoice's eligible entitlement. |
| Unauthorized removal from another branch | Fail before disclosure or mutation. |
| Removal and settlement arrive simultaneously | Serialize against the same bill. Only a valid transition may commit. |
| Offline removal and an independent server mutation occur | Reject the stale offline removal, apply server state and explain the conflict. |
| Offline creation precedes removal | Resolve the confirmed creation identity and version through the verified dependency chain. |
| Another device edits and then restores the same total | Reject the stale removal because the server bill version changed. |
| Restaurant policy changes without editing the saved bill | Preserve the accepted bill policy. The policy change alone does not reject the queued removal. |
| Offline removal is followed by local edits | Keep service zero. Apply the removal before its dependent edits on replay. |
| Offline removal is followed by protected collection | Preserve the captured payment evidence. Rejecting removal requires reconciliation of any dependent payment. |
| Offline authority expires or access is revoked | Prevent new unauthorized actions. Preserve captured actions and route them through existing recovery or refusal handling. |
| Historical sale posting is missing | Calculate the refund from the invoice's stored service line and flag the return for accounting review. |
| Historical posting exists but the current mapping changes | Preserve the original typed service account and cost center where valid. |
| Original service posting is ambiguous or inconsistent | Preserve invoice-based refund entitlement. Flag unusable posting evidence separately within the accounting exception details. Never infer the original account from remarks. |
| Historical invoice predates service support | Preserve zero service. No missing-posting marker arises solely from legacy absence. |

## Requirements

### Functional Requirements

#### Configuration and authority

- **FR-001**: Provide one restaurant-wide policy for all branches. Default disabled.
- **FR-002**: Accept an enabled percentage greater than zero and at most 100%, with up to two decimal places. Store and calculate the rate exactly.
- **FR-003**: Require effective `manageSettings`, company-level access and restaurant eligibility for configuration. Preserve existing business and order-type restrictions.
- **FR-004**: Introduce `removeServiceCharge`, granted by default to `owner`, `manager` and `cashier`. Resolve tenant and custom-role overrides through the existing permission system. Preserve existing owner protection and module restrictions.
- **FR-005**: Audit configuration changes with tenant, actor, effective scope, timestamp, previous value and new value.

#### Eligibility and calculation

- **FR-006**: Apply service exclusively to restaurant `dine_in` orders using authoritative stored order evidence.
- **FR-007**: Calculate service on eligible merchandise after accepted discounts. Include accepted modifiers. Exclude included tax, exclusive tax, tips, delivery fees, free contributions and gift-card issuance.
- **FR-008**: Calculate existing merchandise tax independently. The service contribution is non-taxable under Q3. Do not silently enable an unsupported tax treatment.
- **FR-009**: Calculate one bill-level service contribution, rounded half-up once to the currency minor unit. Preserve existing line-level rounding. Use exact minor-unit arithmetic and scale 3 storage.
- **FR-010**: Keep service, voluntary `tipAmount` and loyalty redemption separate. Include service in the pre-tip redemption cap.
- **FR-011**: Recompute all authoritative amounts server-side. Reject conflicting service, policy, removal and payable evidence before financial effects.

#### Running bills and checkout

- **FR-012**: Freeze the accepted policy when the order is first saved, including authorized offline creation. Price subsequent edits using that policy and its accepted removal state. Preserve zero service on legacy orders.
- **FR-013**: Keep POS, CartPanel, running bills, guest bills, order detail, resume, payment preview, Orders completion and direct sales settlement consistent.
- **FR-014**: Preserve existing authorization, version checks, kitchen restrictions, table requirements, shift restrictions and protected-payment guards.
- **FR-015**: Preserve tender, change, receivable, drawer and shift rules. Service creates no independent payment or drawer movement.
- **FR-016**: Include service policy, amount and removal identity in settlement identity, protected payment terms and retry validation.

#### Bill split

- **FR-017**: Allocate accepted service across item parts using eligible discounted net weights. Allocate floors and largest fractional remainders, resolving ties by ascending part number and stable source identity.
- **FR-018**: Include service in station 5.1's continuous equal-division remainder cursor before the original tip. Do not recalculate service per part.
- **FR-019**: Preserve issued service during replacement, undo, unpaid redistribution, recovery and additional tips. Apply existing split permissions.
- **FR-020**: Include service in split allocation identity, immutable invoice evidence and return reconciliation. A removed bill allocates zero service to every part.

#### Returns, refunds and voids

- **FR-021**: Refund service proportionally using the original invoice's stored `service_charge` sale line, original eligible merchandise base and eligible returned value. Use cumulative exact allocation, deduct prior effective reversals and release the remaining service on the final eligible return. GL evidence never determines commercial entitlement.
- **FR-022**: Limit each split return to the relevant issued invoice. Preserve existing non-refundable tip and loyalty restoration rules.
- **FR-023**: Enforce existing refund tender caps, customer credit, receivable treatment and actual-money limits. Never refund a removed service charge.
- **FR-024**: Cancel unpaid charges without financial effects. Reverse eligible unsplit voids exactly once through existing void behavior. Preserve the existing dine-in split void refusal.

#### GL and financial reporting

- **FR-025**: Introduce the generic `lineKind` discriminator on sale and GL lines. Station 019 supports `goods` and `service_charge`. Recognize positive service as a distinct `service_charge` line inside the existing configured sales revenue account. Preserve the same tenant, account and applicable cost center as the sale's revenue classification. Persist identity independently of remarks, labels and account names.

  Required financial effect for AC-039:

  | Account | Line identity | Debit KWD | Credit KWD |
  |---|---|---:|---:|
  | Cash or mapped tender | Existing tender identity | 11.500 | 0.000 |
  | Sales Revenue | `goods` | 0.000 | 10.000 |
  | Sales Revenue | `service_charge` | 0.000 | 1.000 |
  | Tax Payable | Existing tax identity | 0.000 | 0.500 |
  | **Total** | | **11.500** | **11.500** |

  Both revenue rows use the same account ID. Deduct service from residual ordinary revenue before posting the typed line. Existing inventory and COGS entries remain independent.

- **FR-026**: Reverse the original service classification, account and cost-center evidence on linked refunds when available. Preserve `autoPostSales` for the current return. Copy the original typed identity through eligible voucher reversals. Do not create a zero-value service GL line.

  For a KWD 4.400 cash return against an untaxed sale with valid historical evidence, debit ordinary sales revenue KWD 4.000, debit the original service income account with `service_charge` KWD 0.400 and credit cash KWD 4.400.

- **FR-027**: Reuse existing accounting settings, tenant-scoped income-account validation and accounting refusals. No new service account mapping, chart provisioning, account-number fallback or historical backfill is permitted. Apply FR-049 and FR-050 when historical service posting is missing.
- **FR-028**: Expose gross service, reversed service and net service in sales summary, daily sales, relevant restaurant and shift summaries, invoice detail and corresponding exports. Identify Service income separately in GL detail and applicable accounting exports.
- **FR-029**: Preserve report boundaries, counts, tenant dates, branch filters and existing report permissions. Exclude voided original invoices and unpaid parts from recognized commercial service. A removal is an operational exception and contributes zero income or refund.

#### Receipts and presentation

- **FR-030**: Display the accepted service percentage and amount in a translated read-only financial row. Hide zero service rows on guest documents. Present removal as a separate authorized staff action.
- **FR-031**: Preserve service evidence in guest bills, saved receipts, thermal and full-page output, split receipts, refund documents, offline receipts and reprints. Exclude financial service details from kitchen preparation tickets. Never print the internal removal reason or accounting exception on guest documents.
- **FR-032**: Follow Arabic-first responsive UI requirements, existing tenant formatting, Latin digits, translated refusals, RTL/LTR and all eight viewport-language combinations.

#### Offline and recovery

- **FR-033**: Include accepted service configuration and policy identity in authorized offline preparation. Preserve bill-specific policy, confirmed version, calculation evidence, removal state and lifecycle eligibility in verified existing-bill evidence. Issue offline removal authority only to eligible actors with effective `removeServiceCharge`.
- **FR-034**: Recompute synchronized service against verified historical evidence. Preserve authorized ring-time amounts, audit policy differences and route inconsistent collected actions to existing review.
- **FR-035**: Permit offline-originated full removal through a dedicated queued operation. Preserve offline authorization, eligibility, expiry, terminal verification, replay and recovery rules. No offline split, configuration or refund capability is introduced.

#### Isolation and compatibility

- **FR-036**: Enforce tenant, company, business and branch scope through configuration, bill mutations, removal, checkout, split, return, printing, logs, reports, posting and synchronization.
- **FR-037**: Preserve historical financial records and behavior when disabled. A genuinely legacy invoice with no service feature evidence carries zero service. Missing GL evidence for an invoice containing a stored service line never establishes zero service. Missing required evidence on a newly prepared action cannot establish zero service.
- **FR-038**: Commit each financial transition atomically. Preserve retry recovery and prevent duplicate service revenue, refunds, audit events, exception markers and collections.

#### Individual bill removal

- **FR-039**: Permit authorized full removal only through a dedicated operation on an accessible, eligible bill with positive service. Online removal requires a saved server bill. Offline removal requires a verified server bill or a durable locally created bill with a valid creation dependency. Require existing restaurant order access and the effective `removeServiceCharge` permission. Reject arbitrary amount and percentage overrides.
- **FR-040**: Require a trimmed, non-empty reason of at most 500 characters. Capture the authoritative amount immediately before removal. Commit one transactional successful removal activity containing actor, tenant, branch, bill ID and number, currency, amount removed, reason, timestamp and before/after totals. Offline acceptance additionally records originating action, register and capture time.
- **FR-041**: Reject removal during an active split, after any invoice or part issuance, after partial or full collection, and while protected payment evidence remains unresolved. An authorized undo of a completely unpaid split restores eligibility for a fresh operation. Never mutate an issued part or reduce outstanding service after partial settlement.
- **FR-042**: Preserve accepted removal for the whole bill across edits, additions, parking, resume, split, checkout, printing, returns and synchronization. Keep the originally removed amount and reason immutable. No restoration or replacement percentage operation exists. A fresh request against a removed bill cannot create a second successful removal.
- **FR-043**: Expose online removal only after effective permissions resolve successfully. Offline removal requires valid prepared authority bound to the current operator and register. Enforce current authorization independently on the server against membership, grants, stored order type and scope before first acceptance or disclosure of an existing result. Fail closed when authority cannot be established.
- **FR-044**: Require optimistic version and idempotency evidence for removal. Serialize removal with settlement, split, order mutation and payment protection. An audit write failure must roll back the removal. Retrying an unchanged accepted operation must recover the same result without reapplying the mutation.

#### Offline removal lifecycle and conflicts

- **FR-045**: Store the offline removal command and its provisional zero-service bill projection atomically on the register. Include verified actor and membership identity, tenant, branch, register, client bill ID, server bill ID where available, accepted version or dependency, local revision, amount, currency, reason, capture time, policy and bill evidence, action ID, idempotency key and command integrity evidence. Preserve the command across restart. Never establish a removal solely from a client Boolean.
- **FR-046**: On reconnect, process the removal in dependency order. Revalidate the original actor, device, authority, scope and locked bill. Accept only an unchanged bill or the exact authoritative result of the command's own confirmed predecessor chain. Independently recompute the amount removed. Reject intervening server changes under the conflict contract below. Current restaurant policy changes alone do not invalidate a saved bill snapshot.
- **FR-047**: On rejection, preserve server state, record the rejected offline outcome and explain the reason to the cashier in the bill and queue interfaces. Show the attempted amount and current authorized bill status, service and payable where available. Clear provisional removal from the active projection after refreshing authoritative state. Preserve conflicted evidence, prevent automatic resubmission against a newer version and require reconciliation of dependent collected money.
- **FR-048**: Preserve exactly-once processing across offline creation, removal, edits and settlement. Identical finalized retries recover the recorded success or refusal. Changed immutable command content under a reused identity receives `COMMAND_CHANGED`. Temporary transport, database or audit failures remain safely retryable. No successful removal activity may be emitted for rejected or rolled-back commands.

#### Missing historical service posting

- **FR-049**: A valid linked return must calculate service from the original stored `service_charge` invoice line even when no historical typed GL posting exists. This includes original sales made with automatic posting disabled. Never reject the return solely because historical service posting is missing. If current automatic posting is enabled, issue a balanced return voucher using the original valid service posting where available, otherwise the validated existing income mapping applicable to the return. Record which basis was used. If current automatic posting is disabled, issue no automatic voucher. Do not create or repair a historical sale voucher.
- **FR-050**: For every committed linked return against a positive stored service line whose original service posting is unavailable, persist a durable `SERVICE_CHARGE_ORIGINAL_POSTING_MISSING` marker on the return and one transactional accounting-exception activity. Include the original invoice, return, tenant, branch, actor, currency, original service, actual service refunded, posting evidence status, current posting disposition and timestamp. Make the marker visible to authorized accountants in an accounting report and export even when neither sale nor return has a GL voucher. Deduplicate by return identity. Preserve commercial totals independently of this marker.

### Refusal contract

The following `SERVICE_CHARGE_*` refusal identifiers form the application contract.

| Code | HTTP | Meaning |
|---|---:|---|
| `SERVICE_CHARGE_RATE_INVALID` | 400 | Invalid configured percentage or precision |
| `SERVICE_CHARGE_INELIGIBLE` | 400 | Unsupported business or order type |
| `SERVICE_CHARGE_FORBIDDEN` | 403 | Configuration permission denied |
| `SERVICE_CHARGE_REMOVAL_FORBIDDEN` | 403 | Effective removal permission denied |
| `SERVICE_CHARGE_REASON_REQUIRED` | 400 | Missing, empty or whitespace-only removal reason |
| `SERVICE_CHARGE_REASON_INVALID` | 400 | Invalid reason type or excessive length |
| `SERVICE_CHARGE_OVERRIDE_FORBIDDEN` | 403 | Attempt to set an arbitrary charge or rate, restore service or bypass the removal operation |
| `SERVICE_CHARGE_NOT_APPLIED` | 409 | Eligible bill currently has no positive service to remove |
| `SERVICE_CHARGE_ALREADY_REMOVED` | 409 | Another accepted operation already removed service |
| `SERVICE_CHARGE_SPLIT_ACTIVE` | 409 | Entirely unpaid active split must first be undone |
| `SERVICE_CHARGE_PAYMENT_STARTED` | 409 | Invoice issued or collection started, including an issued split part |
| `SERVICE_CHARGE_BILL_CLOSED` | 409 | Bill cancelled, closed or otherwise no longer open for removal |
| `SERVICE_CHARGE_BILL_CHANGED` | 409 | Queued removal no longer matches the authoritative bill version or accepted bill evidence |
| `SERVICE_CHARGE_MISMATCH` | 409 | Submitted financial evidence conflicts with authoritative calculation |
| `SERVICE_CHARGE_REFUND_EXCEEDED` | 409 | Requested service reversal exceeds remaining entitlement |
| `SERVICE_CHARGE_OFFLINE_UNAVAILABLE` | 409 when applicable | Required offline authority or service evidence is missing, expired or unverifiable |
| `SERVICE_CHARGE_REMOVAL_NOT_SAVED` | Local only | Durable offline command and bill update could not be saved |

Existing contracts continue to govern:

- `CONFLICT`, `PAYMENT_VERIFICATION_PENDING`, `POS_ATTEMPT_TERMS` and other protected-attempt refusals.
- `SPLIT_CHANGED`, `SPLIT_TOTAL_CHANGED`, `SPLIT_MANAGER_REQUIRED`, `SPLIT_VOID` and existing split eligibility refusals.
- `ORDER_TYPE_NOT_ALLOWED`, `OPEN_SHIFT_REQUIRED`, `SHIFT_NOT_OPEN`, `REFUND_SPLIT_OVER_CAP`, `LOYALTY_OVER_PRE_TIP_CAP` and `SALE_ALREADY_VOIDED`.
- `GL_ACCOUNTS_MISSING`, `GL_ACCOUNT_INVALID` and independent fiscal-year and accounting refusals.
- `COMMAND_CHANGED`, `INVALID_PROOF`, `DEPENDENCY`, `PARENT_REJECTED`, `EXPIRED`, `SHIFT_CLOSED` and existing offline recovery contracts.
- Authentication, permission-unavailable, branch-scope, idempotency and non-disclosing resource refusals.

`SERVICE_CHARGE_ORIGINAL_POSTING_MISSING` is a successful-return accounting exception marker. It is never a refusal code.

Offline batch responses retain their existing transport contract. The operation-level refusal appears in the action outcome and persisted `reasonCode`. HTTP statuses in this specification describe the equivalent individual refusal.

### Removal refusal precedence

Apply the following sequence to an authorized removal operation.

1. Authenticate and enforce current actor, membership, grant, branch and scoped resource access. Verify the offline envelope where applicable.
2. Validate immutable command identity. Recover an authorized identical finalized outcome before testing current bill eligibility.
3. Validate the reason, request shape and dependency chain.
4. Acquire the applicable locks and classify issued or partially collected state, protected payment state, closed state and active unpaid split.
5. Check previous accepted removal and stored business/order eligibility.
6. Compare the expected bill version and accepted evidence.
7. Verify positive service and authoritative amount.
8. Commit the revised bill, activity and idempotent result atomically.

Already issued or collected state takes precedence over an unpaid-split refusal. A valid unchanged retry must never be mistaken for an independent second removal.

An otherwise eligible stale online command receives `CONFLICT`. A stale queued command receives `SERVICE_CHARGE_BILL_CHANGED` unless a more specific lifecycle or authorization refusal applies.

### Offline changed-bill contract

The authoritative comparison point is the server version captured in the verified bill snapshot, or the accepted server result of the removal's immediately preceding confirmed command in the same verified bill chain.

A register must never silently replace that comparison point with the latest server version.

| Authoritative condition at replay | Outcome | Required cashier explanation |
|---|---|---|
| Identical removal action already finalized | Recover original outcome | Confirmed removal or previously recorded rejection |
| Any issued sale, issued split part, partial payment, full payment or invoice on account | `SERVICE_CHARGE_PAYMENT_STARTED` | Payment or invoicing has started. Removal cannot be applied. |
| Independent unresolved terminal or offline payment | `PAYMENT_VERIFICATION_PENDING` | Payment verification is pending. Resolve it before another operation. |
| Cancelled, closed or otherwise non-editable order | `SERVICE_CHARGE_BILL_CLOSED` | The bill is no longer open for removal. |
| Active wholly unpaid split | `SERVICE_CHARGE_SPLIT_ACTIVE` | The bill was split. Undo the unpaid split before requesting removal again. |
| Another accepted removal exists | `SERVICE_CHARGE_ALREADY_REMOVED` | Service was already removed elsewhere. Show the current effective amount. |
| Order is no longer an eligible dine-in order | `SERVICE_CHARGE_INELIGIBLE` or existing scoped order-type refusal | The current order type does not allow this action. |
| Items, quantities, modifiers, prices, discounts, taxes, tips, customer, table, accepted service terms or another versioned bill field changed | `SERVICE_CHARGE_BILL_CHANGED` | The bill changed on another device. Show attempted removal and refreshed financial amounts. |
| Version changed but the resulting amount is identical | `SERVICE_CHARGE_BILL_CHANGED` | A newer bill version exists. Review it before making a new decision. |
| Split was created and undone after capture | `SERVICE_CHARGE_BILL_CHANGED` | The bill was updated. Review the restored bill before requesting removal again. |
| Unchanged verified bill, but captured amount or financial evidence differs from recomputation | `SERVICE_CHARGE_MISMATCH` | The saved removal amount could not be verified. |
| Actor no longer has permission | `SERVICE_CHARGE_REMOVAL_FORBIDDEN` | Removal permission is no longer available. |
| Bill missing or outside current scope | Existing non-disclosing 403 or 404 | Bill unavailable or access denied. Reveal no unauthorized totals. |
| Missing or rejected predecessor | `DEPENDENCY` while unresolved, followed by `PARENT_REJECTED` when terminally rejected | A required earlier action remains unresolved or was rejected. |
| Only the restaurant's current policy changed | Accept when all other checks pass | Preserve the saved bill's policy and amount. |
| An earlier command in the same verified chain changed the bill | Compare against its confirmed result | Continue in dependency order when no external change intervened. |

A lifecycle conflict is terminal for the original attempted removal. The cashier may make a new explicit removal request after refreshing an eligible, unpaid and unsplit bill. Use a new action ID and idempotency key.

If dependent money was captured, retain the original payment evidence and require existing protected review. Present the captured amount and current authorized server amount separately. Do not automatically collect a difference, issue a refund, rewrite an offline receipt or settle a changed bill.

### Accounting exception contract

| Condition | Commercial return | Current automatic posting | Audit/report |
|---|---|---|---|
| Positive stored service line and valid original typed posting | Calculate from invoice line | Use original service account and cost center when enabled | Ordinary return evidence |
| Positive stored service line and original posting absent | Calculate from invoice line | Use validated existing return income mapping when enabled | Missing-posting marker and activity |
| Positive stored service line and original posting absent, current posting disabled | Calculate from invoice line | No automatic voucher | Missing-posting marker and activity |
| Positive stored service line and unusable historical classification | Calculate from invoice line | Use validated existing return income mapping when enabled | Missing-posting marker with evidence-status detail |
| Zero effective service, removed invoice or genuinely legacy invoice | KWD 0.000 service reversal | No service GL row | No missing-service-posting marker |

The report must distinguish commercial service reversals from posted GL service reversals. A missing historical credit may produce a genuine reconciliation difference. The marker explains the difference without synthesizing historical income.

### Key Entities

| Entity | Required evidence |
|---|---|
| Restaurant service policy | Tenant, enabled state, exact percentage, version, effective time and configuration audit identity |
| Restaurant order | Accepted policy, eligible base, service amount, currency, removal identity and order version |
| Removal activity | Tenant, branch, actor, bill ID and number, original removed amount, currency, reason, before/after totals and timestamp |
| Offline removal command | Actor, membership, register, bill identities, version or confirmed predecessor, amount, currency, reason, capture time, action identity and verification evidence |
| Offline removal outcome | Original action identity, persisted state, reason code, authoritative result and reconciliation status |
| Bill part | Accepted service allocation, original allocation identity and issued status |
| Bill part line | Eligible discounted net contribution and source evidence for allocation and return |
| Sale invoice | Immutable policy, service percentage, eligible base, effective amount, applicable tax evidence and removal identity |
| Sale line | `lineKind`, exact amount, applicable merchandise evidence or non-stock service classification |
| Linked return | Original invoice and service line, eligible returned value, reversed service, remaining entitlement and posting exception status |
| GL entry | Existing sales revenue account, `lineKind`, amount, cost center and voucher/reversal linkage |
| Accounting exception | Original invoice, return, actor, posting evidence status, actual reversal, posting disposition and stable marker |
| Receipt | Saved percentage, effective service, invoice identity and applicable reversal evidence |

### Financial invariants

```text
Eligible base =
  Sum of eligible accepted merchandise contributions
  - Allocated accepted discounts
  - Included merchandise tax

Calculated service =
  RoundHalfUp(Eligible base × Accepted rate / 100)

Effective service =
  Calculated service when eligible, enabled and not removed
  Zero otherwise

Pre-tip payable =
  Merchandise subtotal
  - Accepted discounts
  + Exclusive merchandise tax
  + Effective service
  + Applicable existing delivery fee

Invoice payable =
  Pre-tip payable
  - Accepted loyalty redemption
  + Voluntary tip

Net commercial service income =
  Issued non-void service
  - Effective linked service reversals
```

For every authorized removal:

```text
Removed amount = Effective service immediately before removal
Effective service immediately after removal = 0
Successful removal activities per bill ≤ 1
```

The historical removed amount remains unchanged when later edits change the bill's eligible base.

For every offline removal:

```text
Durable queued command and provisional bill update commit together.

Confirmed removal =
  Verified original authority
  + Current authorized acceptance
  + Matching authoritative bill state
  + Matching recomputed positive service
  + Committed server activity

Rejected removal =
  No accepted removal mutation
  + Preserved rejection evidence
  + Authoritative bill projection
```

For every split:

```text
Accepted effective service =
  Issued live service allocations
  + Outstanding service allocations
```

For every issued invoice:

```text
Stored service header amount =
  Sum of effective stored service_charge invoice lines

0 ≤ Cumulative effective service refunds ≤ Original effective service
```

For a positive original eligible base:

```text
Cumulative service entitlement =
  RoundHalfUp(
    Original stored service line amount
    × Cumulative eligible returned value
    / Original eligible base
  )

Current service reversal =
  Cumulative entitlement - Prior effective service reversals
```

A completed eligible return releases exactly the remaining service. Zero-base cases must avoid division by zero and preserve the original accepted split entitlement.

Historical GL posting availability is excluded from the refund formula.

For every automatically posted sale or return voucher:

```text
Ordinary revenue contribution + Typed service contribution
  = Revenue contribution before classification

Typed service sale credit = Effective issued service

Typed service refund debit = Effective service reversal

Total debits = Total credits
```

A missing historical service posting produces a reportable exception. It never changes the commercial refund calculation.

Service creates no stock quantity, kitchen item, independent tender, separate receivable, extra payment or independent drawer movement.

## Success Criteria

- **SC-001**: Across at least 60 representative restaurant bills, all accepted previews, saved bills, invoices and receipts agree to the currency minor unit.
- **SC-002**: Across at least 30 item and equal split cases, combined service and payable allocations differ from accepted originals by KWD 0.000.
- **SC-003**: Across at least 20 partial, full and split returns, no invoice reverses more service than originally charged. Every completed eligible full return releases the exact remaining entitlement.
- **SC-004**: Across at least 20 posting scenarios, debits equal credits, service is classified exactly once in the existing sales revenue account when automatic posting is enabled, and no automatic posting occurs when disabled.
- **SC-005**: Across at least 20 eligible offline cash bills, valid synchronized service differs from captured service by KWD 0.000. Repeated synchronization produces no duplicate invoice or collection.
- **SC-006**: Every tested unauthorized configuration, removal, scope violation, forged amount and excessive refund is refused without unintended effects.
- **SC-007**: Every tested takeaway, delivery, drive-through, retail, salon and historical invoice without service evidence retains KWD 0.000 restaurant service.
- **SC-008**: Every changed financial screen passes all eight viewport-language combinations. Printed guest totals remain readable and reconcile exactly.
- **SC-009**: A cashier settles an ordinary eligible charged bill without an additional manual service-entry step.
- **SC-010**: Every successful removal has exactly one complete transactional activity event. Every refused or rolled-back removal produces zero successful removal events.
- **SC-011**: Across at least 20 removal scenarios covering roles, overrides, lifecycle, retries, offline state and failures, no accepted removed charge is collected, posted as service income or refunded.
- **SC-012**: Across at least 20 offline removal scenarios covering dependency chains, restart, independent server changes, authorization changes, replay and collected conflicts, every accepted command is audited once and every terminal rejection preserves server state and gives the cashier an actionable outcome.
- **SC-013**: Across at least 12 missing-posting return scenarios, commercial service refunds match stored invoice entitlement to KWD 0.000. Every committed affected return has one audit exception and one accountant-visible report marker. No valid return fails solely because the original service posting is absent.

## Assumptions and Dependencies

- The dated owner answers Q1–Q6 and D1–D4 are authoritative.
- The PM confirmed station 019 owns the initial generic `lineKind` implementation. Migration `0185` is provisional on this branch.
- Existing permissions and supported order types govern related actions. No new role is introduced.
- Existing tip, loyalty, delivery-fee, credit, tender, stock and shift policies continue except where service explicitly affects payable or refundable amounts.
- Tax examples demonstrate POS arithmetic. Applicable tax treatment must be confirmed before enabling the policy.
- Currency precision follows constitution 1.1.1, including three-decimal KWD, BHD and OMR and two-decimal SAR, AED and QAR.
- Station 5.0 supplies accepted restaurant pricing, lifecycle and settlement integrity.
- Station 5.1 supplies bill splitting, particularly `specs/009-bill-split/spec.md` FR-020 through FR-023.
- Station 006 supplies offline preparation, historical pricing, replay and review.
- Payments stage 3 supplies protected attempts, loyalty redemption and linked-return behavior.
- Existing receipt, accounting configuration, activity logging and effective permission contracts remain authoritative.
- All affected persistence paths require two-tenant PGlite coverage.
- Real PostgreSQL concurrency testing is limited to local throwaway race cases permitted by the constitution.

## Out of Scope

- Fixed monetary charges, tiered charges and party-size rules.
- Mandatory tips, tip pooling, payroll distribution and staff commissions.
- Per-item service percentages, partial discretionary service reductions and manual charge amounts.
- Changing the restaurant policy through a per-bill removal.
- Restoring a removed charge or removing service from individual split parts.
- New chart accounts, chart provisioning, service-specific account mappings and historical financial backfill.
- Automatic repair of missing historical postings.
- New discount, loyalty, delivery-fee or payment-method policies.
- Offline splitting, offline configuration changes and new offline refund capabilities.
- Automatic financial settlement of conflicted offline removals.
- Historical repricing.
- Changes to existing dine-in split void eligibility.
- Service on non-restaurant businesses or non-dine-in orders.
- Implementation of inventory station 028's future `cogs_rounding_settlement` classification.

## Constitution Check

| Principle | Specification commitment |
|---|---|
| I. Tenant isolation | Scoped authorization, explicit tenant filtering and two-tenant persistence tests |
| II. Money correctness | Exact minor units, accepted snapshots, conservation, tender caps, invoice-based refunds and balanced typed postings |
| III. Test-backed delivery | Stable acceptance identifiers and reproducible regression scenarios |
| IV. Migration discipline | Provisional migration 0185, matching journal and snapshot, no historical financial backfill |
| V. Arabic-first UI | Translated RTL/LTR screens, conflict explanations, accounting markers, responsive checks and matching receipt evidence |
| VI. Production safety | No production operation or secret handling required by this specification |
| VII. Spec-driven delivery | Dated owner and PM decisions incorporated, heavy-tier review and traceable acceptance coverage |

