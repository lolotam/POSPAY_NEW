# Conflict, quarantine and reconciliation contract

Use the permanent command and review identities in the [data model](../data-model.md).

## 1. Common authority

Ordinary review requires:

- Current authenticated company session.
- Active original tenant and applicable membership.
- Authorized owner or manager.
- Access to the original branch.
- Effective permission for the underlying restaurant or financial operation.

Require `manageRestaurantOrders` for restaurant decisions.

Require `manageSales` and applicable sale or collection authority for financial decisions.

Require `manageCustomerCredit` for credit allocation and applicable customer credit corrections.

Preserve existing permissions for inventory, returns, voids and accounting. The review operation grants no additional financial privilege.

A cashier can inspect their own authorized waiting work and retry an unchanged operation. A cashier cannot approve an exception merely because they created it.

Use explicit tenant predicates and current branch scope.

Apply common 400, 401, 403, 404, 409, 422, 429 and 503 responses from the [device contract](device-and-readiness.md).

## 2. Enter quarantine

| Event | Register action |
|---|---|
| Network request fails | Retain existing authority and work. Check remaining time. |
| JWT expires during outage | Continue under the valid original grant. Require online authentication for ordinary replay. |
| Offline grant expires | Stop selling. Quarantine outstanding work. |
| Maximum offline age reached | Stop selling. Quarantine outstanding work. |
| Device revoked | Stop ordinary operation and preserve protected evidence. |
| Cashier, linked account or membership deactivated | Enforce AC5. Deny disclosure and ordinary replay. |
| Required restaurant or branch permission lost | Stop affected trading and protect unresolved commands. |
| Tenant, activity, profile, user or branch mismatch | Lock the original partition. Do not transfer its contents. |
| Time or authority cannot be verified | Suspend selling. Preserve evidence for authorized verification. |
| Signed evidence fails verification | Retain it locally. Refuse business application and require recovery attention. |

A change of active company cannot cause another company's work to appear in the new register.

A new login cannot relabel the original queue.

## 3. Submit protected evidence

`POST /api/pos/offline/quarantine`

This is a write-only recovery operation.

It cannot issue a grant, authenticate a user, read company data, create a sale or change the original restaurant order.

**Permission.** Verifiable original device possession and signed historical authority. An active company session is unnecessary for protected intake.

**Request.**

```json
{
  "formatVersion": 1,
  "deviceId": "10000000-0000-4000-8000-000000000001",
  "grantId": "20000000-0000-4000-8000-000000000001",
  "recoveryKeyId": "offline-recovery-01",
  "envelopes": [
    {
      "actionId": "30000000-0000-4000-8000-000000000001",
      "deviceSequence": "41",
      "wrappedKey": "base64url-wrapped-content-key",
      "nonce": "base64url-nonce",
      "ciphertext": "base64url-encrypted-evidence",
      "signature": "base64url-device-signature"
    }
  ]
}
```

The encrypted evidence contains the signed historical grant, original scope, immutable action, request fingerprint and supporting business evidence.

Use the same bounded request limits as ordinary sync.

**Processing.**

1. Enforce request limits and rate limits.
2. Verify the envelope structure and authenticated encryption.
3. Verify the historical server signature and trusted key ID.
4. Derive tenant, branch, device and user from the verified original evidence.
5. Load the matching enrollment under explicit tenant scope.
6. Verify the enrolled device signature, original grant digest and request hash.
7. Confirm that envelope routing matches the protected identity.
8. Use the verified tenant context for a restricted recovery transaction.
9. Insert or recover the immutable original action.
10. Create or recover its protected review.
11. Append an intake event.
12. Return a durable opaque acknowledgement.

The recovery transaction can examine only records needed to validate and retain the original evidence.

A revoked device key remains valid for historical signature verification. It has no current selling authority.

A current session from another scope cannot instruct the endpoint to upload or inspect an old partition.

**Response.** 202.

```json
{
  "receipts": [
    {
      "actionId": "30000000-0000-4000-8000-000000000001",
      "receipt": "opaque-recovery-acknowledgement",
      "received": true
    }
  ]
}
```

Return no customer, restaurant, tender, invoice or manager details.

**Errors.**

- 400 for an unreadable envelope.
- 403 for rejected authenticity or routing.
- 413 for an oversized upload.
- 429 for rate limiting.
- 503 for unavailable durable storage.

Do not acknowledge uncommitted evidence.

**Idempotency.** Repeated valid envelopes return the original acknowledgement. A changed payload under an existing action identity cannot replace the original evidence.

The client retains outstanding evidence after receipt. Receipt alone does not authorize a wipe.

## 4. List review cases

`GET /api/pos/offline/reviews`

Supported filters:

```text
branchId
category
state
posOpeningEntryId
userId
deviceId
clientOrderId
restaurantOrderId
receipt
from
to
cursor
pageSize
```

Default to unresolved work in the authorized branch scope. Limit pages to 100 cases.

Use stable ordering by server receipt time and case ID.

Apply current permission and branch filtering before counting, paging or returning aggregates.

**Permission.** Authorized manager of the applicable original branch. Require the permission appropriate to the visible case type.

**Response.** 200 with cases, scoped counts, unresolved monetary totals grouped by currency, confirmed amounts and the next cursor.

Each case includes:

- Original cashier and device label.
- Branch, register and opening.
- Bill and original receipt reference.
- Capture and server receipt time.
- Reason and current state.
- Original, posted and unresolved amounts.
- Applicable kitchen batch and handoff state.
- Permitted actions.

Do not expose a full tender record to a reviewer without financial access.

**Errors.** 400 for invalid filters. Conceal inaccessible explicit targets.

**Idempotency.** Read only.

## 5. Read a review case

`GET /api/pos/offline/reviews/{reviewId}`

**Permission.** Same as the original case category and branch.

**Response.** 200 with:

- Immutable original action and relevant dependencies.
- Original identity, register and opening.
- Accepted local order and financial evidence.
- Current authorized restaurant and sale projection.
- Captured and current prices when applicable.
- Confirmed preparation, original handoff and withdrawal history.
- Receipt and invoice references.
- Commercial posting status.
- Audit history and current case version.
- Allowed decisions.

Display confirmed and outstanding changes side by side where space allows.

Show the exact unresolved monetary amount separately from posted amounts.

**Errors.** 404 for absent or inaccessible cases.

**Idempotency.** Read only.

## 6. Resolve a conflict

`POST /api/pos/offline/reviews/{reviewId}/resolve`

**Permission.** Authorized original branch manager with the underlying operation's effective permissions.

**Request.**

```json
{
  "decisionId": "40000000-0000-4000-8000-000000000001",
  "expectedReviewVersion": "2026-12-12T18:20:00.000Z",
  "decision": "correct_association",
  "association": {
    "tableId": "50000000-0000-4000-8000-000000000001"
  },
  "reason": "Confirmed the guest used the second table"
}
```

Allowed decisions are `accept_valid_action`, `correct_association` and `reject`.

Only associations permitted by the underlying station 5.0 command can be corrected.

Require a non-empty reason.

Use an immutable decision identity and current review version.

**Processing.**

1. Resolve current authorization.
2. Lock the review and original action.
3. Check the decision identity and original fingerprint.
4. Lock the affected current business records through the existing command.
5. Recheck eligibility, version, payment state and approved association.
6. Preserve original evidence.
7. Apply or recover the permitted operation.
8. Record the resulting business references and manager decision.
9. Re-evaluate dependent actions explicitly.

A corrected command derives its authority from the recorded manager decision. Keep the original action and hash unchanged.

**Response.** 200 with the decision, case state, business result, unresolved amount and dependent action status.

**Errors.**

- 403 for insufficient authority.
- 404 for inaccessible original evidence or proposed association.
- 409 for changed review state, occupied table, changed order or competing settlement.
- 422 for invalid correction, missing reason or different content under a prior decision identity.

**Idempotency.** Return the original recorded decision for a matching retry. Serialize competing decisions through the review lock.

## 7. Conflict disposition rules

| Conflict | Automatic behaviour | Authorized resolution |
|---|---|---|
| Verified price changed | Preserve the original ring-time price and audit both prices. | No approval needed for a verified difference. |
| Price cannot be proved | Hold affected action and dependants. | Verify against authorized evidence or reject with financial disposition. |
| Item or modifier deactivated | Hold the affected change. Preserve quantities, instructions and money. | Restore eligibility through the existing authorized process, correct an allowed association or reject explicitly. |
| Table claimed elsewhere | Keep the first confirmed assignment. Preserve the competing bill separately. | Select an eligible free table or another explicitly permitted station 5.0 association. |
| Existing bill changed | Show current confirmed bill and proposed offline change. | Accept a valid non-overwriting correction against the reviewed version, or reject. |
| Same original settlement exists | Recover the original sale and invoice. | Complete the verified original operation if needed. |
| Different settlement exists | Refuse another sale. Show the additional money. | Reconcile the extra amount through an authorized existing financial operation. |
| Completed or cancelled order | Refuse automatic mutation. | Record the permitted association or rejection without rewriting terminal history. |
| Original shift closed | Hold late cash against its original opening. | Use the approved late-cash process. |
| Credit allocation changed | Preserve original allocation and customer evidence. | Reconcile outstanding exposure under credit authority. |
| Stock conflict | Preserve the complete bill and accepted money. | Apply the authorized existing inventory treatment and reconcile the sale. |
| Unknown kitchen handoff | Suppress original reissue. | Confirm actual handoff or authorize outstanding delivery. |

Do not automatically merge bills, delete a competing bill, reopen a terminal order or transfer cash to another shift.

If stock policy prevents the sale transaction from committing, retain the original financial evidence and display the unresolved inventory exception. Never silently drop a sale because another device sold the last item.

## 8. Approve quarantine

`POST /api/pos/offline/reviews/{reviewId}/approve`

**Permission.** Authorized manager responsible for the original branch, with all permissions required by the proposed business effect.

**Request.**

```json
{
  "decisionId": "60000000-0000-4000-8000-000000000001",
  "expectedReviewVersion": "2026-12-12T18:20:00.000Z",
  "reason": "Verified register records and cash received"
}
```

**Processing.**

Validate the original scope and historical evidence.

Approval authorizes the manager's controlled reconciliation of an original action. It does not recreate a revoked cashier session.

Recover an existing accepted result before attempting a new effect.

Invoke the same restaurant, kitchen and sale operations as ordinary replay.

Preserve original cashier, device, shift, submission time, financial evidence and receipt number. Record the manager independently.

An approved case may still require table, credit, stock, terminal or closed-shift reconciliation. Keep the affected amount unresolved until that operation succeeds.

**Response.** 200 with resulting records or remaining review requirement.

**Errors.** Common errors and applicable existing financial failures.

**Idempotency.** Repeated approval cannot create another order, payment, posting or kitchen batch.

## 9. Reject quarantine

`POST /api/pos/offline/reviews/{reviewId}/reject`

**Permission.** Authorized original branch manager with the applicable restaurant and financial permissions.

**Request.**

```json
{
  "decisionId": "70000000-0000-4000-8000-000000000001",
  "expectedReviewVersion": "2026-12-12T18:20:00.000Z",
  "reason": "Confirmed that this duplicated a separate guest payment"
}
```

**Response.**

- `resolved` when no outstanding business or monetary disposition remains.
- `awaiting_money_disposition` when money was received or remains uncertain.

Record the original rejected action, the reviewing actor, reason and time.

Rejecting a restaurant order cannot clear its payment evidence.

Preserve associated kitchen observations and identify any outstanding food reconciliation.

**Errors.** Common review errors.

**Idempotency.** One original decision. A repeat returns its recorded state.

## 10. Record money disposition

`POST /api/pos/offline/reviews/{reviewId}/money-disposition`

**Permission.** Authorized original branch manager with the applicable existing financial authority.

**Request.**

```json
{
  "decisionId": "80000000-0000-4000-8000-000000000001",
  "expectedReviewVersion": "2026-12-12T18:25:00.000Z",
  "amount": "4.750",
  "currency": "KWD",
  "disposition": "linked_existing_settlement",
  "resultRecordId": "90000000-0000-4000-8000-000000000001",
  "reason": "Verified the original sale and reconciliation record"
}
```

Validate the actual resulting financial record.

Permitted dispositions are limited to:

- Verified original settlement.
- Confirmed absence of received funds.
- Authorized existing return or refund record.
- Approved late-cash reconciliation record.
- Other existing financial reconciliation expressly permitted by the payments authority.

Do not accept an arbitrary note as proof of a money movement.

Do not implement an offline refund or a generic new ledger adjustment.

Lock the affected case and resulting records. Prevent assigning the same financial disposition to incompatible cases.

Require consistent currency and exact amounts.

Reduce the unresolved amount only by confirmed disposition.

**Response.** 200 with original amount, disposed amount, remaining amount, references and final case state.

**Errors.** 409 for conflicting or insufficient evidence. Return 422 for invalid monetary values.

**Idempotency.** One financial effect per original disposition identity. Repeated evidence returns the recorded result.

## 11. Late-cash reconciliation

Display:

| Fact | Source |
|---|---|
| Original opening | Captured action and confirmed opening. |
| Original cashier and device | Original action scope. |
| Submitted expected amount | Existing closure reconciliation. |
| Submitted actual amount | Existing closure reconciliation. |
| Submitted variance | Existing closure reconciliation. |
| Late cash retained | Verified offline payment evidence. |
| Reconciled amount | Approved resulting financial operation. |
| Remaining unresolved cash | Original late amount less confirmed disposition. |

Preserve the submitted closure, closing time and variance.

Show the subsequent reconciliation alongside them.

The approved payments operation must define the posting method before implementation. This contract does not authorize a closed-shift sales override.

## 12. Recovery acknowledgements and reset

An active original cashier can refresh their authorized action outcomes through normal synchronization.

A manager can obtain confirmed review outcomes for the original device through the scoped review API.

A revoked device may receive only a signed acknowledgement of protected receipt or final disposal. It receives no business information.

Require all of the following before an application-controlled wipe:

1. Confirmed transfer of every unresolved action.
2. Confirmed authorized decision for each affected case.
3. No undisposed financial amount.
4. No outstanding kitchen uncertainty requiring retained evidence.
5. Current manager authority for the original branch.
6. Explicit confirmation of the exact installation.

When these conditions hold, clear the original encrypted business partition and its obsolete keys. Retain the audit and permanent server identities.

A sign-out or company switch cannot perform this operation implicitly.

## 13. Audit and notifications

Every received late action has an append-only history.

Record:

- Tenant, activity, branch, profile, device and cashier.
- Original opening when applicable.
- Client order, restaurant order, original action and key identities.
- Device-reported capture time.
- Server receipt and confirmation times.
- Request digest and outcome.
- Original and accepted monetary facts.
- Kitchen and receipt references.
- Retry, replay, conflict and quarantine events.
- Reviewer, reason, time and resulting records.

Expose authorized search by branch, opening, cashier, device, order, offline receipt and final invoice.

Use the original branch restriction before filters, totals and pagination.

Publish existing business changes only after a committed operation. Quarantine upload and ordinary review reads create no restaurant or financial notification.
