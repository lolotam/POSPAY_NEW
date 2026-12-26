# Feature Specification: Station 6.8 — Customer credit limits, tags and blocks

**Feature Branch** `inv/6.8-customers-spec` · **Created** 2026-12-19 · **Status** Owner-Decided (D1–D3 approved 2026-12-26; D2 Option 2 requires /speckit-analyze re-check before 031 T011–T034)
**Input** Company-wide customer controls for all six business types. Source: `F:/Dev/Temp/pospay-handoffs/owner-questions/inventory-pack.md`, section 6.8, including the examples. This station extends [R3](../014-payments-r1-r3/spec.md) and the existing offline reservations.

## Clarifications

### Session 2026-12-14

- **Owner (card), R3.** Enforce the limit on every new receivable. Equality passes. A missing ceiling (`null`) allows ordinary credit. Zero permits no new debt. Under D-30 the company owns the customer. Use all branches' outstanding invoices, count offline reservations and keep the customer's store credit separate.

### Session 2026-12-19

| Owner (card) | Option | Decision |
|---|---|---|
| 6.8-Q1 | 1 | Reserve the deferred share at sales-order and work-order confirmation. Release on cancellation or replace with actual debt at invoicing. Confirmation alone issues no goods. |
| 6.8-Q2 | 1 | Require `manageCustomerCredit`, a reason and audit history for limit changes. No one-off override. Collect the shortfall or change the actual limit first. |
| 6.8-Q3 | 1 | Preserve old balances and null limits. Permit reductions below exposure with a warning. Prevent added debt even after a payment reversal. Allow fully paid trade if otherwise eligible. |
| 6.8-Q4 | 1 | Apply credit-only and full blocks company-wide across activities. Credit-only permits fully paid trade. Full stops new sales and bookings, including cash. |
| **6.8-Q5** | **2** | `manageCustomerCredit` permits blocking and unblocking with a recorded reason. POS cashiers see status, limit, total outstanding debt, available amount and an approved short display reason. Show required payment too. Hide other branches' invoice details. |
| 6.8-Q6 | 1 | Preserve authorized collections, returns and refunds due, including deposits. Neither a return nor full repayment lifts a block. |
| 6.8-Q7 | 1 | Honor a completed sale covered by a valid allowance before the device received the block. Post once, alert management and hold unfinished orders for review at sync. |
| 6.8-Q8 | 1 | Management creates tags. Authorized staff link multiple tags for classification and search only. Start existing customers untagged. Preserve type, loyalty, permissions and pricing. |

### Session 2026-12-26 — Owner Approval (D1–D3)

- **D1 — Option 1:** Accept verified cash (open shift) or confirmed bank down payment inside the same vehicle sale invoice and leave the remaining balance on the buyer’s credit account. Financing terms alone never settle debt.
- **D2 — Option 2 (NON-DEFAULT):** Resume interrupted online commitments automatically after fresh credit/eligibility checks once the full block lifts, without separate manual review. Unfinished disconnected work still requires mandatory `6.8-Q7` review.
- **D3 — Option 1:** Allow only `contact_management` and `payment_review` on the cashier screen. Never reveal private notes or overdue amounts.

## Decision record — 2026-12-19

The clarification history is preserved above. P1–P4 remain in force; the dated owner decisions below supersede the interim D1–D3 draft. Rerun `/speckit-analyze` for D2 Option 2 before implementing T011–T034.

| ID | Authority and date | Rule and basis |
|---|---|---|
| P1 | PM, 2026-12-19 | Reuse fresh `manageSettings` for vocabulary creation and `manageCustomers` for assignment. Either permits vocabulary reads. Filtering also requires list access. These map Q8 to existing roles, including authorized cashiers. |
| P2 | PM, 2026-12-19 | Record signed receipt boundaries outside action numbering and authenticate the complete dependency chain. Preserve reconciliation counts and Q7 receipt timing. |
| P3 | PM, 2026-12-19 | Neither order type has payment allocation at confirmation. Reserve the entire remaining price. Use 018 cumulative shares and durable operation evidence at billing. R3 permits ordinary null-limit debt even with outstanding reservations. |
| P4 | PM, 2026-12-19 | Apply Q4 directly to online credit-only trade, including fully paid open orders. Only disconnected unfinished work requires Q7 review under that block. |
| D1 | Owner (Walid), 2026-12-26 — Option 1 | Accept verified cash (open shift) or confirmed bank down payment inside the same vehicle sale invoice and leave the remaining balance on the buyer’s credit account. Financing terms alone never settle debt. |
| D2 | Owner (Walid), 2026-12-26 — Option 2 (NON-DEFAULT) | Resume interrupted online commitments automatically after fresh credit/eligibility checks once the full block lifts, without separate manual review. Unfinished disconnected work still requires mandatory `6.8-Q7` review. |
| D3 | Owner (Walid), 2026-12-26 — Option 1 | Allow only `contact_management` and `payment_review` on the cashier screen. Never reveal private notes or overdue amounts. |

## Requirements

### Functional Requirements

Each rule has independent acceptance criteria under its story. [HTTP](contracts/api.md) defines exact envelopes and [transactions](contracts/transactions.md) defines the accounting and locking protocol.

- **FR-001** The system MUST compute company exposure from allocated invoice debt, all live device remainders and all assessed order holds. Accept equality. Only applied wallet funds reduce a new invoice.
- **FR-002** The system MUST distinguish zero from unlimited ordinary credit. Clearing a limit must preserve existing reservations and prohibit new offline grants.
- **FR-003** The system MUST serialize every exposure or policy writer per customer, including allocation, release, reversal and competing branches. Revalidate each affected source after waiting.
- **FR-004** The system MUST enforce the same final capacity check on every invoice adapter, require an authoritative buyer for any receivable and recognize only evidenced settlement, including vehicle payments (D1).
- **FR-005** The system MUST reserve the whole remaining unpaid sales or work commitment at confirmation even under unlimited credit. Never issue goods or infer prepayment at confirmation.
- **FR-006** The system MUST atomically resize or transfer eligible work holds, release cancelled shares once and reject unsupported edits or fulfillment without invoice evidence.
- **FR-007** The system MUST replace only the billed commitment, including POS work invoices. Restore reopened shares on void and retain durable operation evidence for retries.
- **FR-008** The system MUST recheck the final locked projection and roll back every coupled effect on refusal or failure while preserving specific posting errors.
- **FR-009** The system MUST require fresh credit authority and a reason for dedicated policy operations. Reject generic policy input before normalization and protect policy history during customer maintenance.
- **FR-010** The system MUST commit material versioned policy changes and immutable audit evidence together. Replay the authorized original response exactly.
- **FR-011** The system MUST warn on cuts below exposure, preserve allocated balances and reversals, and stop additional debt until eligible.
- **FR-012** The system MUST apply both block levels company-wide to every new trade and booking path. Keep eligible online paid trade available under credit-only.
- **FR-013** The system MUST show cashiers safe current company totals, a separate wallet balance, approved reason and additional amount to collect. Recheck on submission.
- **FR-014** The system MUST require an explicit authorized transition to change or release a block. Once a full block lifts, interrupted online commitments resume automatically after fresh credit/eligibility checks without separate manual review (D2 Option 2). Unfinished disconnected offline Q7 work still requires mandatory manual review (FR-021).
- **FR-015** The system MUST bind every reference to tenant and scope. Limit cross-branch access to a bounded aggregate with guaranteed restoration.
- **FR-016** The system MUST preserve authorized collections and refunds under either block with shift, allocation, tender, advance and posting controls intact.
- **FR-017** The system MUST restore linked return quantities and original cost once, retaining batch restrictions and remaining entitlement.
- **FR-018** The system MUST receive and dispose of waste returns atomically with separate cost and physical rounding evidence for each movement.
- **FR-019** The system MUST preserve base units, FEFO, FIFO, WIP ownership, service exclusions and distinct physical and monetary rounding across billing and inverses.
- **FR-020** The system MUST honor proven covered pre-receipt offline sales with all required parents exactly once and alert management once.
- **FR-021** The system MUST retain and resolve unfinished disconnected work under review with evidence, authority, current eligibility and no override.
- **FR-022** The system MUST stop unauthorized offline spending on receipt. Separate admission from settlement and reconcile each complete generation without sequence gaps.
- **FR-023** The system MUST restrict tag creation to management and enforce normalized unique company vocabulary and label boundaries.
- **FR-024** The system MUST authorize link changes and all-tag searches independently and return stable, scoped pages without duplicate matches.
- **FR-025** The system MUST keep tags independent of customer type, loyalty, price, authority, stock, credit and blocks.

### Key Entities

The customer owns policy and immutable events. Sales and work orders carry holds. Operation receipts preserve fulfillment and void evidence. Offline Q7 reviews track decisions against policy versions. Invoice allocations, device reservations, notices and finalized actions determine exposure and replay. Company tags link many-to-many.

## User Scenarios & Testing

All monetary values are KWD at three decimals. Stock counts are base pieces. Each variant starts independently unless a sequence is explicit. Use authorized, scoped requests, enabled ordinary posting and eligible stock unless varied. Success means HTTP 200 unless stated. For every refusal or failed write assert no change to either tenant's documents, allocations, holds, stock, entitlements, counters, drawer, ledger or notifications. Admitted offline conflicts retain only evidence and review state. Retry successful operations with identical keys and assert zero additional effects.

### User Story 1 - Sell within company credit (Priority: P1)

As a cashier I need to know exactly how much to collect before I hand over the goods.

**Why this priority** One branch can otherwise spend another's remaining credit.
**Independent test** Seed two branches and one buyer. Quote and settle a mixed tender at the boundary.

| Requirement | Acceptance | Given | When | Then |
|---|---|---|---|---|
| FR-001 | AC-01a | Limit 100.000, branch debts 40.000 and 20.000, offline 10.000, sales and work holds 15.000 and 10.000, wallet 9.000, stock 6 | Sell two for 12.000 with cash 6.999 or 7.000 | 409 CREDIT_LIMIT_EXCEEDED at 6.999 leaves stock 6. At 7.000 debt becomes 65.000, available 0.000, wallet 9.000 and stock 4. |
| FR-001 | AC-01b | Same exposure 95.000 and wallet 9.000 | Redeem 7.000 once on the 12.000 sale | Debt 65.000, wallet 2.000, exposure 100.000. Replay changes neither. |
| FR-002 | AC-02a | No holds, stock 3, one item 0.001 unpaid | Submit on account without a buyer, with zero limit or with legacy null | 400 ON_ACCOUNT_NEEDS_CUSTOMER, 409 CREDIT_LIMIT_EXCEEDED or success respectively. Only null increases debt by 0.001 and leaves stock 2. |
| FR-002 | AC-02b | Active buyer, limit 20.000, valid unused allocation 10.000 | Clear limit, sell 25.000 unpaid, request 1.000 on a fresh device, sync a prior covered 8.000 then reconcile | Unlimited ordinary availability. New grant fails 409 CREDIT_LIMIT_EXCEEDED. Debt goes from 25.000 to 33.000, reservation from 10.000 to 2.000 to 0.000. |
| FR-003 | AC-03a | Limit 10.000, debt 4.000, stock 4 | Race a 6.000 one-piece sale against 6.000 confirmation or device allocation in another branch | One success and one 409 CREDIT_LIMIT_EXCEEDED, exposure 10.000. Stock 3 only if sale wins. |
| FR-003 | AC-03b | Same debt 4.000 after 2.000 collection, limit 10.000 | Race the 6.000 sale separately against limit cut to 5.000 and payment reversal | Correction first refuses sale with 409 CREDIT_LIMIT_EXCEEDED. Sale first permits correction and leaves debt 10.000 or 12.000 respectively with available 0.000. |
| FR-003 | AC-03c | Two work orders held at 5.000 each for one buyer | Invoice both fully paid concurrently | Both commit, zero debt and holds 0.000, two receipts and no lock upgrade or deadlock. |
| FR-003 | AC-03d | Linked appointment, work commitment 5.000, eligible conversion fixture on the same buyer | Race conversion, appointment edit, invoice, cancellation and a full block on shared IDs where allowed | Only transitions valid in commit order succeed. At most one linked work order per conversion and one invoice per source. Hold equals remaining live value, 0.000 if closed. No deadlock or stale attachment. |
| FR-004 | AC-04a | Limit 5.000, debt 4.000, stock 2, no holds | Defer 1.000 or 1.001 through each POS legacy, on-account, split, legacy sales order, direct POS work, dedicated work and vehicle writer | 1.000 succeeds once with debt 5.000. At 1.001 each returns 409 CREDIT_LIMIT_EXCEEDED, stock 2, no number consumed. |
| FR-004 | AC-04b | Each buyerless adapter in the HTTP buyer matrix, 0.001 deferred | Submit without a resolvable buyer including guest work and financed vehicle | Each returns its specified [400 body](contracts/api.md#buyer-matrix), debt delta 0.000, no invoice. Eligible fully paid guest POS succeeds. |
| FR-004 | AC-04c | Vehicle 30.000, eligible buyer, proposed down payment 10.000, auto-post on | Post verified cash with open shift or confirmed bank transfer with financing, then replay | One allocation 10.000, debtor balance 20.000, drawer +10.000 or 0.000 respectively. Dr Cash or Bank 10.000 and AR 20.000 against revenue 30.000 once on this tax-free sale. |
| FR-004 | AC-04d | Vehicle 30.000, down payment 10.000 | Send amount alone, invalid bank proof or cash without open shift | 409 VEHICLE_PAYMENT_UNVERIFIED for unsupported evidence or inherited closed-shift refusal. No paid amount, vehicle issue, posting or counter. Financing alone with zero tender requires capacity for 30.000. |
| FR-004 | AC-04e | Vehicle 30.000, verified retained cash 32.000, named buyer, auto-post off | Allocate excess to advances with authorization | Drawer +32.000 once, applied 30.000, advances +2.000, debt 0.000, no ordinary voucher. With auto-post on credit revenue 30.000 and advances 2.000 against cash 32.000. |

### User Story 2 - Reserve credit for promised work (Priority: P1)

As an order clerk I need a confirmed commitment to count before billing.

**Why this priority** Order fulfillment spans branches and can outlive checkout.
**Independent test** Confirm, partially invoice where supported, and cancel the remaining commitment.

| Requirement | Acceptance | Given | When | Then |
|---|---|---|---|---|
| FR-005 | AC-05a | Limit 100.000 or null, debt 60.000, stock 8 | Confirm either source for 30.000 then replay | One hold 30.000, available 10.000 or unlimited respectively, stock 8. A supplied 5.000 prepayment claim is rejected with 400 INVALID_ORDER_COVERAGE. |
| FR-005 | AC-05b | Legacy unassessed sales order 30.000, capacity 29.999 | Invoice 10.000 while 20.000 remains | 409 CREDIT_LIMIT_EXCEEDED. At 30.000 capacity first billing establishes 20.000 hold and adds 10.000 debt. |
| FR-006 | AC-06a | Confirmed work service one hour at 30.000, debt 60.000, limit 100.000 | PUT services rate 40.001 then 20.000, cancel and retry cancellation | 409 CREDIT_LIMIT_EXCEEDED keeps 30.000. Reduction leaves 20.000 available, cancellation restores 40.000 once. |
| FR-006 | AC-06b | Confirmed sales order held 30.000, three reserved pieces, stock 8 | Edit lines or set fulfilled without billing | 400 for commercial edit or 409 ORDER_FULFILMENT_REQUIRED. Both reservations and stock 8 unchanged. |
| FR-006 | AC-06c | Editable work hold 30.000 on A | Reassign to B with 29.999 room then with 30.000 | 409 CREDIT_LIMIT_EXCEEDED leaves A held. Success moves 30.000 once, A holds 0.000. Stale revision fails 409 CUSTOMER_SOURCE_STALE. |
| FR-007 | AC-07a | Limit 90.000, debt 60.000, sales hold 30.000 for three equal pieces, stock 8, cost 3.000 each | Invoice one then two unpaid | Debt 70.000 then 90.000, hold 20.000 then 0.000, stock 7 then 5. Each fifo_fulfilment debits COGS and credits Inventory 3.000 then 6.000. Collection adds no cost. |
| FR-007 | AC-07b | Three 0.500 kg portions on one sales line total 10.000 KWD | Invoice singly and replay first operation immediately and after eight days with transient keys purged | Shares 3.333, 3.334, 3.333. Both retries return first invoice without another portion. Changed payload 409 CUSTOMER_REQUEST_CONFLICT, fresh key with old revision 409 CUSTOMER_SOURCE_STALE. |
| FR-007 | AC-07c | Work hold 30.000, debt 60.000, limit 90.000, stock 8 | Bill three pieces unpaid through POS omitting buyer or dedicated route, including simultaneous attempts | One invoice on locked buyer, debt 90.000, hold 0.000, stock 5, competing new key 409 CUSTOMER_SOURCE_STALE. Conflicting POS buyer fails 409 CUSTOMER_SOURCE_MISMATCH before billing. |
| FR-007 | AC-07d | First partial invoice in AC-07a before collection, debt 70.000, remaining hold 20.000 | Cut limit to 50.000, fully block, void invoice twice | Debt 60.000, hold 30.000, three reserved pieces, stock 8, available 0.000. Dr Inventory and Cr COGS 3.000 once. Block remains while full block is active; once lifted, resumed online work proceeds automatically after fresh credit/eligibility checks without separate manual review (D2 Option 2). |
| FR-007 | AC-07e | AC-07a partial with remainder cancelled, or final live fulfillment with both unpaid invoices | Void the first 10.000 invoice | Cancelled source stays closed with hold 0.000 and no reservation. Live source reopens one piece, holds 10.000, debt 80.000. Each restores one physical piece once. |
| FR-008 | AC-08a | Work hold 30.000 for three unissued pieces, debt 60.000, stock 8, limit just cut to 89.999 | Invoice 30.000 unpaid then resubmit under a new key with verified 0.001 cash | 409 CREDIT_LIMIT_EXCEEDED preserves hold, corrected submit consumes once, debt 89.999 and stock 5. |
| FR-008 | AC-08b | Eligible three-piece invoice 30.000, hold 30.000, stock 8 | Fail stock persistence | 500 STOCK_POSTING_FAILED, hold 30.000, stock 8. |
| FR-008 | AC-08c | Eligible AC-08b invoice 30.000 | Fail GL after physical issue | 500 GL_POSTING_FAILED, hold 30.000, stock 8. |
| FR-008 | AC-08d | Eligible AC-08b invoice 30.000 with nonzero physical difference 0.008 | Remove required 5910 mapping | 409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE, hold 30.000, stock 8. |
| FR-008 | AC-08e | Eligible AC-08b invoice 30.000 | Fail customer operation evidence insertion | 500 CUSTOMER_COMMIT_FAILED, hold 30.000, stock 8. For AC-08b through AC-08e retry after repair posts once. |

### User Story 3 - Manage risk and explain the decision (Priority: P1)

As a credit manager I need accountable company controls. As a cashier I need the approved explanation and totals at the point of sale.

**Why this priority** Limit changes and blocks affect every branch. Private reasons must stay private.
**Independent test** Set the policy in a workshop, then inspect the cashier view and try cash and credit at a store.

| Requirement | Acceptance | Given | When | Then |
|---|---|---|---|---|
| FR-009 | AC-09a | Limit 5.000, cashier with manageCustomers only or manager whose credit permission was revoked | Set 12.000, clear, block, unblock, override, read history or replay a prior policy request | 403 CUSTOMER_CREDIT_FORBIDDEN. Authorized write with blank reason gets 400 CREDIT_REASON_REQUIRED. Invalid reason length 501 or invalid display code gets 400 INVALID_CUSTOMER_POLICY. |
| FR-009 | AC-09b | Limit 5.000 | Supply protected fields as null, 0.000, empty or 12.000 in generic create, edit or mapped import columns including blank cells | 403 CUSTOMER_CREDIT_FORBIDDEN before stripping. Omission creates active null or preserves 5.000 on update. |
| FR-009 | AC-09c | Active customer with retained policy history, tags, debt 0.000 and no dependencies | Delete then retry | Archive once, unlink tags, retain events. Blocked customer deletion fails 409 CUSTOMER_POLICY_ACTIVE. Concurrent creation of a confirmed 5.000 order and deletion cannot both succeed. Order first leaves 409 CUSTOMER_OPEN_ORDER, archive first leaves 404 CUSTOMER_REFERENCE_NOT_FOUND. |
| FR-010 | AC-10a | Limit 5.000 | Raise to 12.000, set 0.000, edit profile, then explicitly clear with separate authorized decisions | Three immutable events with actor, time, reason and snapshots. Edit preserves zero. No-op gets 400 INVALID_CUSTOMER_POLICY. |
| FR-010 | AC-10b | Exposure 80.000, limit 100.000 | Cut to 50.000, collect 30.000, raise to 90.000, retry cut then change its payload under same key | Original version, 50.000 and CREDIT_EXPOSURE_ABOVE_LIMIT replay exactly. Current limit stays 90.000. Altered retry gets 409 CUSTOMER_REQUEST_CONFLICT. |
| FR-010 | AC-10c | Limit 5.000 | Fail audit insert during change to 12.000 | 500 CUSTOMER_COMMIT_FAILED, limit 5.000, version and history unchanged, retry succeeds once. |
| FR-011 | AC-11a | Invoice 80.000, limit 100.000, unrelated advance 7.000 and standalone AR journal 4.000 | Cut to 50.000, allocate 30.000, reverse payment, attempt 0.001 debt, then settle 80.000 | Cut warns CREDIT_EXPOSURE_ABOVE_LIMIT. D moves 80.000 to 50.000 to 80.000. 409 CREDIT_LIMIT_EXCEEDED. D ends 0.000 and available 50.000. Neither unrelated entry affects D. |
| FR-011 | AC-11b | Debt 80.000 above limit 50.000, active buyer, stock 6 | Sell two fully paid for 10.000 | Stock 4, debt 80.000, available 0.000. |
| FR-012 | AC-12a | Named buyer in another branch, basket 12.000, stock 4 | Try cash, deferred trade and zero-priced booking or waitlist promotion under each block | Credit-only permits cash and 0.000 booking, refuses debt with 409 CUSTOMER_CREDIT_BLOCKED. Full refuses all new paths with 409 CUSTOMER_FULLY_BLOCKED. Only paid issue removes two. |
| FR-012 | AC-12b | Online open order or layaway 12.000 fully prepaid where supported | Complete under credit-only, or attempt creation and completion while full, then explicitly lift the block using separate fixtures | Credit-only permits paid fulfillment once. While full, creation and progression/completion return 409 CUSTOMER_FULLY_BLOCKED. Authorized existing installments, cancellation, forfeiture and due refunds remain available without issue. Once lifted, existing online commitments resume automatically after fresh credit/eligibility checks without separate manual review (D2 Option 2). |
| FR-013 | AC-13a | Debt 44.000, limit 50.000, wallet 9.000, work hold 2.000, offline 1.000 | Preview 15.000 then enter 5.000 cash | Cashier JSON and UI distinguish invoice debt 44.000, wallet 9.000 on separate wallet surface and available 3.000. Required total 12.000, additional 12.000 then 7.000. No writes. |
| FR-013 | AC-13b | Same basket 15.000 and availability 3.000 | Preview validated redemption 9.000, applied deposit 4.000 or replacement of own 2.000 hold separately | Additional 3.000, 8.000 or 10.000 respectively. General availability remains 3.000. No double application. |
| FR-013 | AC-13c | Debt 44.000, limit 50.000, no holds, basket 15.000, cash entered 5.000 | Preview active, credit-only with contact_management, active unlimited and full independently | Total/additional 9.000/4.000, 15.000/10.000, 0.000/0.000 or null/null. Show translated reason, active neutral, unlimited label or disabled checkout respectively. |
| FR-013 | AC-13d | Active quote permits 6.000 credit on 15.000 | Another branch consumes 0.001, submit 9.000 cash | 409 CREDIT_LIMIT_EXCEEDED, refresh shows 0.001 additional. Older quote cannot replace it. |
| FR-014 | AC-14a | Full block, debt 0.000 | Switch to credit-only, repeat identical status and code with new key, then explicitly release and sell for 5.000 cash | Two linked transitions, repeat 400 INVALID_CUSTOMER_POLICY, stale new edit 409 CUSTOMER_POLICY_STALE. Active clears reason, sale succeeds. |
| FR-014 | AC-14b | Each open online source in the review matrix worth 5.000 or booking 0.000 | Attempt progression and cancellation while full in separate fixtures; explicitly lift to `active`, retry with sufficient or insufficient capacity, and test a second full block | While full, progression returns 409 CUSTOMER_FULLY_BLOCKED; authorized cancellation remains available. After lift, progression resumes automatically after fresh credit/eligibility checks without 409 CUSTOMER_BLOCK_REVIEW or separate manual review. A second full block returns 409 CUSTOMER_FULLY_BLOCKED; insufficient fresh capacity returns 409 CREDIT_LIMIT_EXCEEDED. Offline Q7 review remains distinct (AC-21a–c). |
| FR-015 | AC-15a | Tenants A and B owe 44.000 and 8.000 | Use foreign customer, hidden source or tag on a station interface | 404 CUSTOMER_REFERENCE_NOT_FOUND, no metadata. Cashier summary, cache, logs, errors, exports and DOM contain no private reasons or branch detail. |
| FR-015 | AC-15b | Limit 50.000, hidden sales hold 2.000, hidden work hold 3.000, combined debt 44.000, hidden allocation 1.000, foreign hold 8.000 | Restricted cashier previews, tries 0.001 deferred, then repeat with injected aggregate failure | Available 0.000, 409 CREDIT_LIMIT_EXCEEDED. Foreign 8.000 excluded. Subsequent scoped read sees no hidden documents after success or caught failure. Restoration failure aborts. |

### User Story 4 - Settle existing obligations (Priority: P1)

As a returns clerk I can settle an existing liability while keeping the block in force.

**Why this priority** A block cannot cancel money owed by either party.
**Independent test** Use original receipts, a valid shift and both block levels. Compare sale, drawer, stock and ledger before and after each event.

| Requirement | Acceptance | Given | When | Then |
|---|---|---|---|---|
| FR-016 | AC-16a | Either block, invoice 30.000, refundable cash deposit 5.000 | Collect 10.000 then 20.000 cash and refund 5.000 | Debt 20.000 then 0.000. Drawer +25.000, ordinary postings once when enabled and zero when off. Block stays. Conflicting unique refund gets 409 DEPOSIT_REFUND_ALREADY_RECORDED. |
| FR-016 | AC-16b | Either block, refundable card remainder 5.000, invoice 30.000 | Request 5.001 refund, unauthorized payout or closed-shift cash collection | Inherited tender, permission or shift refusal, no payout, debt 30.000. Separate open-shift receipt retaining 32.000 allocates 30.000 and advances 2.000 once. |
| FR-017 | AC-17a | Blocked buyer owes 30.000, stock 4, entitlement two pieces at cost 3.000 each | Return one on account for 5.000 then attempt two more | Debt 25.000, stock 5, Dr Inventory and Cr COGS 3.000, one restored at FIFO front and one entitlement left. Excess refused. Returning final piece gives debt 20.000, stock 6. |
| FR-017 | AC-17b | Same 10.000 return to expired or quarantined original batch | Restore both pieces and replay | Stock 6, saleable still 4, debt 20.000, historical cost 6.000 restored once, restriction and block retained. |
| FR-018 | AC-18a | Blocked buyer owes 30.000, stock 4, two remaining original pieces at 3.000 each | Authorize return to waste for 10.000 and replay | Stock 4 to 6 to 4 with no intermediate availability. Dr Inventory/Cr COGS 6.000 then Dr mapped 5500/Cr Inventory 6.000. Debt 20.000, entitlement 0, one linked pair of movements. |
| FR-018 | AC-18b | Same return 10.000, carrying value 6.002 against 6.000 acquisition, original ordinary posting suppressed | Receive then immediately dispose | No ordinary reversal or 5500 entry. Dr Inventory/Cr 5910 0.002 on receipt and Dr 5910/Cr Inventory 0.002 on disposal. Both measured amounts retained. |
| FR-018 | AC-18c | Same two pieces, debt 30.000 | Fail disposal persistence after receipt | 500 STOCK_POSTING_FAILED, stock 4, entitlement two, debt 30.000, neither movement nor voucher survives. |
| FR-019 | AC-19a | Stock 12, earlier expiry B has six, oldest FIFO layer A six at 1.000 | Pay 15.000 for a six-piece pack including 1.000 service charge | Stock 6, B depleted, A cost 6.000, no service movement or rounding. Full block refuses 409 CUSTOMER_FULLY_BLOCKED leaving stock 12. |
| FR-019 | AC-19b | Work parts cost 6.000, stock 8 before two issues | Invoice directly or after issue to WIP, then authorized cancellation restoring parts | Dr COGS 6.000 against Inventory or WIP respectively. Stock 6 with one Inventory credit. Reverse release then original issue for WIP, or direct issue alone. Stock 8, net cost 0.000. |
| FR-019 | AC-19c | Money-only negative Inventory correction 0.008 | Settle and retry | Dr separately identified cost-of-sales rounding differences settlement and Cr Inventory 0.008 once. No physical movement or 5910. |
| FR-019 | AC-26 | Original 24 cost 10.000 with 0.008 credit on 5910, one sold at 0.417, stock 23 | Sell last 23 for 11.500 cash | Stock 0, COGS +9.583, Inventory −9.591, debit 5910 once for 0.008. Net 5910 is 0.000. Missing mapping refuses as AC-08d even with auto-post off. |

### User Story 5 - Reconcile a block on a disconnected device (Priority: P1)

As a supervisor I need a real completed sale preserved once and an unfinished commitment visibly held.

**Why this priority** A late sync must preserve evidence and prevent a second issue.
**Independent test** Disconnect after a grant, complete one sale, leave another open, block elsewhere and replay twice.

| Requirement | Acceptance | Given | When | Then |
|---|---|---|---|---|
| FR-020 | AC-20a | Valid 10.000 grant, debt 0.000, stock 6 | Offline create, edit, then finalize covered 8.000 sale of two before notice even if server already blocked. Reconnect, lose acknowledgment and resync | 200 confirmed then replayed for committed sale. One parent with final edits, one invoice, one customer_block_sale_honored alert, debt 8.000, remainder 2.000, stock 4. |
| FR-020 | AC-20b | Same chain 8.000 split over batches | Sync parent alone then authenticated tail, inject GL failure then retry | No premature issue or permanent parent conflict. Posting failure leaves no newly materialized parent, consumption or alert. Successful retry posts once with 2.000 reserved. |
| FR-021 | AC-21a | Either block, unfinished offline order 2.000 including prepaid variant, stock 4 | Sync twice and try direct progress even after release | 200 conflict with CUSTOMER_BLOCK_REVIEW for each affected admitted action, one review per action. Direct progress 409 CUSTOMER_BLOCK_REVIEW. Funds preserved, stock 4. |
| FR-021 | AC-21b | Open review 2.000 | Unauthorized resume, authorized resume while full, then after release with sufficient capacity, retry and impose new block | 403 CUSTOMER_CREDIT_FORBIDDEN then 409 CUSTOMER_BLOCK_REVIEW. One audited resolution on permitted resume, no duplicate charge. New applicable event requires new evaluation. |
| FR-021 | AC-21c | Reviewed offline work with 2.000 already received | Cancel with authority, settle due funds and repeat | One terminal decision per action, no sale or issue, authorized refund 2.000 once through original tender workflow. No automatic release of device funds. |
| FR-022 | AC-22a | Issue 10.000 on clean installation, order action 1 and covered 8.000 final action 2 | Install block receipt at high-water 2, sync prefix and an unrelated valid action 3, reconcile finalSequence 3 twice | Three distinct terminal actions. Receipt consumes no number. One 8.000 sale, release 2.000 once, close generation. Gap or pending review gets 409 EXPOSURE_UNRESOLVED. |
| FR-022 | AC-22b | Credit-only notice, remainder 2.000 | Try local debit, online debt, PUT allocation for same active device then fresh eligible device | Local debit disabled, online 409 CUSTOMER_CREDIT_BLOCKED. Allocation error values at 409 are CREDIT_RECONCILIATION_REQUIRED then CUSTOMER_CREDIT_BLOCKED. |
| FR-022 | AC-22c | Claim 8.000 against 10.000 | Submit wrong allocation owner, then separately valid admission with missing timing proof, post-receipt completion, settlement mismatch, unauthorized assignment or expired grant | Admission 409 CREDIT_MISMATCH without action. Otherwise 200 conflict with CUSTOMER_BLOCK_REVIEW for either timing case, CREDIT_MISMATCH or CREDIT_NOT_AUTHORIZED for settlement, quarantined EXPIRED for expiry. No spend. |
| FR-022 | AC-22d | Installed receipt at action 2 and 2.000 unspent | Crash before acknowledgment, restore and resend receipt, then simulate lost action or contradictory receipt | Exact receipt deduplicates. Missing or contradictory evidence freezes spending and prevents release of 2.000 until verified recovery. |

### User Story 6 - Find customers by multiple tags (Priority: P2)

As authorized staff I can classify and find customers without changing their commercial terms.

**Why this priority** Search is independently useful and has no financial effect.
**Independent test** Start with an existing untagged buyer, link two tags, search, remove one and compare the same basket.

| Requirement | Acceptance | Given | When | Then |
|---|---|---|---|---|
| FR-023 | AC-23a | Untagged legacy buyer, debt 0.000 | Manager creates VIP and Regular then submits spaced lowercase vip or NFC-equivalent forms of Café | 201 per distinct name. 409 CUSTOMER_TAG_EXISTS on collisions in tenant only. Nonmanager create gets 403 CUSTOMER_TAG_FORBIDDEN. |
| FR-023 | AC-23b | Authorized manager, debt 0.000 | Submit normalized lengths 0, 1, 64, 65 or embedded control | 201 for 1 and 64, otherwise 400 INVALID_CUSTOMER_TAG, no debt change. |
| FR-024 | AC-24a | Three same-name buyers with both tags, debt 0.000 | Link twice, filter A,A,B at page size two, fetch next page, detach B twice from one and repeat | 200 with one link per pair, three distinct matches in ascending ID order over two pages, then two matches. A remains linked. |
| FR-024 | AC-24b | Buyer with 10.000 basket | List-only actor filters by known ID or changes links, vocabulary-only manager attempts removal, authorized actor links or filters foreign ID | 403 CUSTOMER_TAG_FORBIDDEN for unauthorized operations before lookup. Foreign ID 404 CUSTOMER_REFERENCE_NOT_FOUND. Links and basket unchanged. |
| FR-025 | AC-25a | Two items at 5.000, stock 4, limit 5.000 | Compare zero versus two tags on account and cash | 409 CREDIT_LIMIT_EXCEEDED leaves stock 4. Cash 10.000 leaves stock 2. Same type, tier, accrual and permissions. |
| FR-025 | AC-25b | Same buyer with existing 1.000 loyalty discount | Compare cash sale with and without tags, then repeat under full block | Both eligible totals 9.000, identical points. Both blocked attempts return 409 CUSTOMER_FULLY_BLOCKED with zero issue. |

### Edge Cases

Never infer identity from names or eligibility from device time, a stale preview or a claimed payment. Hold accounting cannot itself issue goods. Reviews cannot override policy or payment controls. Resume interrupted online commitments automatically after fresh credit/eligibility checks once the full block lifts, without separate manual review. Unfinished disconnected work still requires mandatory `6.8-Q7` review. Rerun `/speckit-analyze` for D2 Option 2 before implementing T011–T034. Preserve legitimate settlement and inverses independently.

## Success Criteria

### Measurable Outcomes

- **SC-001** All boundary and race fixtures reconcile to the exact minor unit with zero duplicate holds, sales or excess commitments.
- **SC-002** All cashier surfaces show the five Q5 fields when applicable. Zero private reasons or other-branch invoice details appear across the two-tenant fixtures.
- **SC-003** All settlement and replay fixtures reconcile stock, FIFO, drawer and GL with zero unexplained differences and one alert per honored pre-notice sale.
- **SC-004** All tag fixtures preserve price and authorization. All touched screens pass both directions at 390, 820, 1024 and 1440 px.

## Constitution Check

Apply principles I–VII of [constitution v1.1.1](../../.specify/memory/constitution.md). See the [plan](plan.md) for implementation gates. Walid approved D1–D3 on 2026-12-26. Rerun `/speckit-analyze` for D2 Option 2 before implementing T011–T034.
