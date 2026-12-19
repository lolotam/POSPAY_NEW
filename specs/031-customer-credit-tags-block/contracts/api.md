# Station 6.8 HTTP and POS contracts

All paths start at `/api`. Apply [P1–P4 and provisional D1–D3](../spec.md#decision-record--2026-12-19). Existing successes, authorization, tender, idempotency and stock error envelopes remain in force unless a customer decision below applies. Validate the session, action permission and scoped references before revealing policy. Use the existing localized catalogue and preserve stable `code` (including `issue.code` where used), offline allocation `error` and sync result `reason`. All financial responses are private, no-store.

## Customer maintenance and quote

| Method and path | Request | Success |
|---|---|---|
| GET `/customers/[id]/credit-summary` | Selected customer with existing POS selling or scoped customer-read access. No caller-supplied branch override. | 200 with the company summary below. |
| POST `/customers/[id]/credit-summary` | Same access. Submit the existing cart lines, source reference and intended tenders to server preview. | 200 with summary plus required collection. No reservation. |
| PATCH `/customers/[id]/credit-policy` | Fresh `manageCustomerCredit`, authorized company customer, `Idempotency-Key` UUID, `expectedVersion`, private `reason` and either explicit `creditLimit` or `blockStatus` with `displayReason`. | 200 updated policy, version and optional warning. One audit event. No private reason echoed. |
| GET `/customers/[id]/credit-policy/history` | Fresh `manageCustomerCredit`, authorized company customer, existing paginated scope. | 200 with decision history, newest version first. No invoices. |

A manager may transition between any distinct statuses. Set display reason to null on unblock. Changing a reason while blocked is an audited change. A limit-only patch leaves the block untouched. Return `CREDIT_EXPOSURE_ABOVE_LIMIT` on a successful reduction below current exposure. Compare the original normalized request before applying stale-version checks on retries. Return the immutable event response including its original warning even after later collections or policy changes. Reject unchanged values on fresh keys.

Before validateBody, null/empty normalization or Zod stripping, inspect own properties on raw JSON and original mapped import headers, aliases and cells. Reject creditLimit, blockStatus, displayReason, policyVersion and their storage or mapped equivalents by presence, even on blank rows. Abort the entire affected import before writing. On the dedicated PATCH preserve explicit null for a limit clear and reject empty strings. Check fresh permission before retry lookup.

Create a customer with default null and active status. Omit policy fields in generic POST/PUT, modal and import flows. Require the dedicated policy action even for an initial non-default limit. Reject attempts to write protected fields through these paths, including null clears. Do not silently drop a present protected field. Never turn omitted values into updates. Existing `/customers/[id]/credit` stays the store-credit API.

DELETE `/customers/[id]` retains existing permission and dependency protections. Refuse active blocks with 409 `issue.code=CUSTOMER_POLICY_ACTIVE` and open commitments with 409 `issue.code=CUSTOMER_OPEN_ORDER` unless a stronger existing refusal applies. Apply [archival](../data-model.md#source-decisions-and-archival), return 200 with archived true on archive. Repeat after archive uses existing 404 CUSTOMER_NOT_FOUND. Recheck archived state on every new source link.

### POS projection

| Field | Example for a KWD basket of 15.000 | Rule |
|---|---|---|
| `status` | `active` | `active`, `credit_only` or `full` |
| `creditLimit` | `50.000` | Decimal string or null for unlimited |
| `totalOutstanding` | `44.000` | Company invoice debt only, excluding holds and unapplied store credit |
| `availableAmount` | `6.000` | Usable new ordinary credit after all holds. Null for unrestricted unlimited, 0.000 for blocked or exhausted. |
| `displayReason` | null | Only approved short reason code, translated in UI |
| `requiredPaymentTotal` | `9.000` | Preview only. Minimum cumulative settlement including amounts already covered. Null on full block. |
| `requiredPayment` | `9.000` | Preview only. Additional settlement needed after verified applied amounts and proposed valid tender. Null on full block, since payment cannot authorize trade. |
| `currency` | `KWD` | Company currency, amounts serialized as scale-three strings |

For an invoice replacing its own hold, calculate required payment using the eligible released share under the [transaction rules](transactions.md). Keep the displayed general availability separate. Treat a preview as an estimate and recompute actual payment coverage on submit. A credit-only block requires full payment on eligible new trade. A full block disables checkout and booking. Always show the five Q5 fields, including a neutral reason when active and an unlimited label for null. Refresh on selection, basket or tender change, after relevant committed changes and after a refusal. Never use a stale quote as authority. Offline, label cached totals with snapshot time and show the separate device remainder. Missing current evidence cannot extend a grant.

Label requiredPayment “Additional payment” and requiredPaymentTotal “Minimum total payment”. The existing wallet response supplies customerCredit separately to POSPaymentModal. Label it “Store credit”, distinct from “Outstanding invoices” and “Available credit”. Never infer one from another.

Other-branch invoices, branch subtotals, source IDs, internal notes, policy history, allocation lists, cost and private reasons are absent from cashier JSON, errors, DOM, cached snapshots, exports, notifications and logs. Maintain existing scoped access to local documents. Never expose raw customer rows by spreading a new schema projection. The history endpoint refuses a cashier with HTTP 403 `CUSTOMER_CREDIT_FORBIDDEN`.

## Tags

| Method and path | Request and authorization | Success |
|---|---|---|
| POST `/customer-tags` | Fresh `manageSettings`, company scope, `name` only | 201 with `id` and `name` |
| GET `/customer-tags` | Authorized company vocabulary manager or `manageCustomers` | 200 paginated scoped labels |
| PUT or DELETE `/customers/[id]/tags/[tagId]` | Fresh `manageCustomers`, scoped customer and tag | 200 resulting links, idempotent add or removal |
| GET `/customers?tagId=A&tagId=B` | Existing list access AND fresh vocabulary-read permission, even for known IDs. Authorize before lookup. Validate each distinct ID first. | 200 matching all distinct requested tags plus existing filters, order by customer name then ID ascending, count and paginate after intersection. No filter preserves existing list. |

## Buyer matrix

Resolve scoped source IDs before guest validation. Lock the actual source customer, even when omitted. A conflicting supplied identity gives 409 `CUSTOMER_SOURCE_MISMATCH` after scope checks. Require an identified customer for every positive receivable or deferred commitment. Apply the linked-source rule first and otherwise use the first matching POS row.

| Buyer missing | HTTP 400 body discriminator |
|---|---|
| POS explicit on-account tender including a split | code `ON_ACCOUNT_NEEDS_CUSTOMER` |
| Legacy POS paymentMethod credit | error `A customer must be selected for credit sales` (retain uncoded response) |
| Remaining restaurant split with debt | error `SPLIT_CUSTOMER_REQUIRED` |
| Legacy partial cash/card and other uncovered POS totals | code `ON_ACCOUNT_NEEDS_CUSTOMER` |
| Sales-order confirmation or invoice, work confirmation, guest dedicated or POS work invoice, vehicle with unpaid or financed balance | code `ON_ACCOUNT_NEEDS_CUSTOMER` (linked-source rule precedes POS tender classification) |

Preserve stricter identity requirements for wallet and advances. A guest sale is allowed only when otherwise supported and fully paid. No name-based substitution.

## Existing writers

| Entry points | Required integration |
|---|---|
| POST `/sales` including restaurant split, held, service and work checkout | Resolve linked buyer and reprice. Lock work ID, customer, state, revision, invoice link, lines, creditHeld and creditCurrency. Substitute its hold through the same transaction as dedicated billing. |
| POST `/vehicle-sales` | D1 requires verified settlement evidence per [vehicle rules](transactions.md#vehicle-settlement). Reject unverified positive downPayment with 409 VEHICLE_PAYMENT_UNVERIFIED. Keep inherited shift, tender and accounting failures. |
| PUT `/sales-orders/[id]`, `/work-orders/[id]`, work parts/services and all creation or conversion paths | Reserve and resize under lock. Refuse claimed order prepayment with 400 INVALID_ORDER_COVERAGE, non-draft sales commercial changes with 400 and unsupported status fulfillment with 409 ORDER_FULFILMENT_REQUIRED. |
| POST `/sales-orders/[id]/create-invoice`, `/work-orders/[id]/invoice` | Replace only the billed share. Sales invoice paid starts at 0.000. Work invoice applies validated payment rows. |
| POST `/layaways`, `/layaways/[id]/complete` | Check creation and final sale separately. Preserve authorized payments, cancellation, forfeiture and refunds on existing obligations. No new layaway credit hold. |
| POST `/sales/[id]/payments`, sale returns, deposit disposition, refund confirmation, cancellation and invoice void in `/sales/[id]` | Keep original scopes, permissions, shift, version, tender and inverse checks. Restore eligible source commitments on void. Check replacement sales independently. |

For D1 extend the vehicle request with a UUID Idempotency-Key, explicit tender method (cash or bank_transfer), amount, and either posOpeningEntryId or settlementId referencing confirmed bank collection. Positive downPayment must equal the tender applied to the invoice, excluding explicit retained excess. Reject inconsistent amounts or reused evidence. Require authorized advance disposition for excess. Reserve the payment reference uniquely in the sale transaction. Replay the same scoped success on identical retry, 409 CUSTOMER_REQUEST_CONFLICT on changed input.

For every mutation of an existing sales/work source, including direct POS billing and linked void, require UUID Idempotency-Key and decimal-string expectedSourceRevision in addition to inherited checks. Return resulting sourceRevision on success. Bind initial confirmation on creation to an immutable client operation identity with initial revision 0. Missing or malformed identity/revision gives 400 INVALID_CUSTOMER_OPERATION. Under the source lock check durable replay before revision, status or current policy. Changed binding gives 409 CUSTOMER_REQUEST_CONFLICT. Fresh key with stale revision gives 409 CUSTOMER_SOURCE_STALE. Return the authorized original result even after transient cleanup.

## Review matrix

Check named creation, attachment, edits, promotion, conversion, resume and fulfillment at the actual writer. This includes zero-price creation. D2 covers an existing source that crossed a full block. A new full-block attempt gets CUSTOMER_FULLY_BLOCKED. Online credit-only alone never creates a review. Q7 independently covers unfinished disconnected activity under either block.

| Source kind for review | Writers and terminal alternative |
|---|---|
| sales-orders, work-orders | Order routes above, invoice adapters and appointment conversion. Cancel through authorized order workflow. |
| restaurant-orders, held-sales | Creation, edit, resume, split and checkout. Use authorized cancel or discard and preserve decision before removal. |
| appointments, service-appointments, reservations | Booking, reschedule, conversion, service checkout and restaurant seating. Cancel through scoped booking flow. |
| waitlist | `/service-appointments/waitlist` and `/[entryId]/promote` beneath it. Existing withdrawal ends review. |
| layaways | Creation and completion above. Authorized cancellation or forfeiture ends review. |

Expose pending event version, source revision and allowed actions only on scoped source detail. POST `/customer-credit-reviews/[kind]/[id]` for every listed kind takes expectedSourceRevision, expectedPolicyVersion, eventVersion, reason, UUID Idempotency-Key and decision resume. Require fresh manageCustomerCredit plus scoped source authority. Use [decision lifecycle](transactions.md#review-lifecycle). Return 200 with resulting revision and cursor. A cancel decision goes through the existing authorized terminal operation and records its reason, event and identity there. Keep offline reviews under `/pos/offline/reviews` with their additional evidence and reviewer checks.

## Offline boundary

- PUT `/pos/offline/devices/[deviceId]/credit` retains the existing `error` envelope. After scope, validation and authorized replay, active generation or storage gap returns 409 CREDIT_RECONCILIATION_REQUIRED before customer policy. On fresh generation check settings, currency, grant, request and device cap, then scoped live buyers, block status, finite capacity and customer cap. Any refusal aborts the batch.
- POST `/pos/offline/sync` accepts authenticated receipt evidence and sealed prefix metadata alongside existing actions. Apply [offline decisions](transactions.md#offline-completion-and-review). Invalid proof 403 INVALID_PROOF, changed command 409 COMMAND_CHANGED and invalid allocation binding 409 CREDIT_MISMATCH are transport failures before reservation. Keep existing malformed-envelope failures. Admitted business conflicts return 200 with per-action outcome and reason. Do not translate stronger quarantine or technical failures to policy review.
- POST `/pos/offline/devices/[deviceId]/credit/reconcile` retains generationId, expectedState, finalSequence, confirmedActions, decisionId and reason. Require complete verified evidence or 409 EXPOSURE_UNRESOLVED. Return existing 200 close result on authorized replay.

## Stable refusal matrix

For valid authenticated requests, check scope and action permission first, then authorized replay, state/version, pending review, full block, credit-only block, then arithmetic. Validation happens before writes. Adapter-specific precedence above governs allocation, admission and missing buyers. Continue to honor existing stronger route failures.

| HTTP | Code | Condition |
|---|---|---|
| 400 | `ON_ACCOUNT_NEEDS_CUSTOMER` | Unidentified positive debt per buyer matrix |
| 400 | `CREDIT_REASON_REQUIRED` | Missing or blank private reason |
| 400 | `INVALID_CUSTOMER_POLICY` | Unsupported block or display code, invalid field combination, negative, overflow or excess money precision, overlong reason or no change |
| 400 | `INVALID_CUSTOMER_TAG` | Empty, invalid or oversized label |
| 403 | `CUSTOMER_CREDIT_FORBIDDEN` | Missing fresh policy permission, disallowed policy field on a generic write or attempted override |
| 403 | `CUSTOMER_TAG_FORBIDDEN` | Missing vocabulary or link permission |
| 404 | `CUSTOMER_REFERENCE_NOT_FOUND` | Missing, foreign or inaccessible customer, source or tag on station interfaces |
| 409 | `CUSTOMER_POLICY_STALE` | Version conflict on a new policy request |
| 409 | `CUSTOMER_REQUEST_CONFLICT` | Reused station request key with different content |
| 409 | `CUSTOMER_FULLY_BLOCKED` | New trade under full block |
| 409 | `CUSTOMER_CREDIT_BLOCKED` | New receivable, new or increased hold or new allowance under credit-only block |
| 409 | `CUSTOMER_BLOCK_REVIEW` | Attempt to progress unfinished work affected by a block |
| 409 | `CREDIT_LIMIT_EXCEEDED` | Insufficient capacity, including incompatible reserved currency or ineligible unlimited offline assignment |
| 409 | `CUSTOMER_TAG_EXISTS` | Duplicate normalized company tag |
| 409 | `CREDIT_MISMATCH` | Invalid allocation admission only. Admitted settlement failures use the offline admission and application rules |
| 409 | `DEPOSIT_REFUND_ALREADY_RECORDED` | Existing deposit operation uniqueness conflict |
| 409 | `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` | Required physical 5910 missing or invalid |
| 500 | `STOCK_POSTING_FAILED` | Stock persistence failure |
| 500 | `GL_POSTING_FAILED` | GL posting failure |
| 500 | `CUSTOMER_COMMIT_FAILED` | Unexpected station transaction failure after validation. Roll back all effects, preserve more specific existing errors. |

Sync transport rejects invalid authentication, signatures and malformed envelopes through the original contract. A valid batch carrying a business conflict returns HTTP 200 with the action outcome and reason. Never change a confirmed sale to a refusal because policy changed after commit.
