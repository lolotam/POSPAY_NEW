# API Contract: Salon Commission Statements

**Version**: Station 4.6  
**Base path**: `/api/salon-statements`

## 1. Common rules

- Use authenticated company sessions.
- Resolve the authenticated tenant from the session.
- Require company-wide scope for every operation.
- Resolve effective permissions, including custom-role behavior.
- Apply tenant-qualified ownership checks before processing supplied resource identifiers.
- Use server-generated actor identities, timestamps, numbering, totals and accounting decisions.
- Return monetary amounts as decimal strings.
- Return dates as Gregorian ISO dates and instants as ISO 8601 UTC timestamps.
- Use UUIDs for resource identifiers.
- Return no sensitive information through errors, logs or unauthorized responses.
- Use `Cache-Control: private, no-store` for statement and settlement responses.
- Reject unknown write fields through strict request schemas.

### Monetary representation

- Exact financial evidence uses three decimal places.
- The payable and settled display amounts use the currency’s decimal precision.
- The database settlement column retains scale three.
- No monetary JSON field uses a floating-point number.

### Authorization matrix

| Route | Permission |
|---|---|
| `GET /staff` | `manageCommissions` |
| `GET /` | `manageCommissions` |
| `POST /` | `manageCommissions` |
| `GET /{id}` | `manageCommissions` |
| `POST /{id}/approve` | `manageCommissions` |
| `GET /{id}/export` | `manageCommissions` |
| `GET /payable` | `manageAccounting` |
| `POST /{id}/pay` | `manageAccounting` |

A user holding both permissions may perform all operations.

Every route rejects branch- or business-limited access before reading statement evidence.

## 2. Idempotency

Write routes support the existing `Idempotency-Key` UUID header.

The first-party client generates one key for each confirmed action and retains it when retrying the same request.

Use distinct operation scopes:

```text
salon-statement.prepare
salon-statement.approve
salon-statement.pay
```

Hash the operation, route resources and canonical validated request body.

Use the existing `parseIdempotencyKey`, `hashRequest`, `resolveMembership` and `runIdempotentWrite` behavior.

Replays require:

- Same tenant.
- Same actor and original membership.
- Currently active membership.
- Current effective operation permission.
- Current company-wide scope.
- Matching request hash and route resources.
- Continued authorization to the original statement.

A successful replay returns its original successful response. It does not consume another carry, re-evaluate the previous accounting outcome or generate another payment.

Missing keys retain the repository’s accepted unkeyed behavior. Database uniqueness, stream locks and conditional transitions still prevent duplicate financial effects.

## 3. Staff selection

### GET `/api/salon-statements/staff`

Optional query parameters:

| Parameter | Validation |
|---|---|
| `search` | Trimmed employee search text |
| `page` | Positive integer, default 1 |
| `pageSize` | Integer 1–100, default 25 |

Include current tenant employees eligible for statement selection, including deactivated employees with historic commission evidence or outstanding carry.

Return employee identity, display name, active indicator and available recorded currencies. Do not return commission totals through the picker.

**200**

```json
{
  "items": [
    {
      "id": "1fd69cca-20de-4fe0-b8d7-e0fc646cd24d",
      "name": "Employee A",
      "active": false,
      "currencies": ["KWD"]
    }
  ],
  "page": 1,
  "pageSize": 25,
  "total": 1
}
```

## 4. Statement history

### GET `/api/salon-statements`

Optional filters:

| Parameter | Validation |
|---|---|
| `userId` | Tenant-owned employee UUID |
| `month` | Valid Gregorian `YYYY-MM` |
| `currency` | Supported uppercase GCC code |
| `status` | `DRAFT`, `APPROVED`, `PAID` |
| `page` | Positive integer, default 1 |
| `pageSize` | Integer 1–100, default 25 |

Return salon records only, ordered by period descending, edition descending and identifier.

Each item includes statement ID, number, employee identity, month, edition, currency, state, disposition, event count, current net, incoming carry and amount due.

Counts and filters apply to the same authorized dataset.

## 5. Prepare or refresh a draft

### POST `/api/salon-statements`

```json
{
  "userId": "1fd69cca-20de-4fe0-b8d7-e0fc646cd24d",
  "month": "2026-11",
  "currency": "KWD"
}
```

Validate the employee against the current tenant. The selected currency must be supported and consistent with the ledger stream.

Do not accept actor IDs, payout numbers, edition, event lists, totals, opening balances or client-controlled timestamps.

**201 — New draft**

```json
{
  "id": "3f73cf5f-e7d0-4413-b503-f209753cb14e",
  "number": "PAY-000123",
  "status": "DRAFT",
  "edition": 1,
  "month": "2026-11",
  "currency": "KWD",
  "eventCount": 3,
  "gross": "20.750",
  "deductions": "2.750",
  "net": "18.000",
  "carryIn": "0.000",
  "due": "18.000",
  "reviewDigest": "3132333435363738393031323334353637383930313233343536373839303132"
}
```

**200 — Existing or refreshed draft**

Return the current draft using the same representation and statement identity.

**200 — No eligible new events**

```json
{
  "result": "NO_ACTIVITY",
  "month": "2026-11",
  "currency": "KWD",
  "outstandingCarry": "-3.000"
}
```

Do not create a payout or claim any carry in the empty case.

When previous editions are frozen, create a supplemental edition only if unclaimed events exist.

## 6. Statement detail

### GET `/api/salon-statements/{id}`

Optional parameters `page` and `pageSize` follow the history rules.

Return the statement summary, exact totals, current approval eligibility, disposition, carry evidence, paginated event evidence and applicable audit information.

**200**

```json
{
  "id": "3f73cf5f-e7d0-4413-b503-f209753cb14e",
  "number": "PAY-000123",
  "employee": {
    "id": "1fd69cca-20de-4fe0-b8d7-e0fc646cd24d",
    "name": "Employee A"
  },
  "month": "2026-11",
  "edition": 1,
  "currency": "KWD",
  "status": "APPROVED",
  "disposition": "payable",
  "eventCount": 3,
  "totals": {
    "gross": "20.750",
    "deductions": "2.750",
    "net": "18.000",
    "carryIn": "0.000",
    "due": "18.000",
    "payable": "18.000",
    "settled": null,
    "difference": null
  },
  "carrySources": [],
  "events": {
    "page": 1,
    "pageSize": 25,
    "total": 3,
    "items": [
      {
        "id": "ec80e378-4e97-40d6-9b14-276b8007d6f0",
        "kind": "earn",
        "postedAt": "2026-11-10T09:00:00Z",
        "businessDate": "2026-11-10",
        "postingZone": "Asia/Kuwait",
        "earningBranchId": "9e6fa83c-67cc-42f7-8195-248242b854b5",
        "eventBranchId": "9e6fa83c-67cc-42f7-8195-248242b854b5",
        "sourceSaleId": "aa69902e-645f-430f-adcc-efdb4082ace0",
        "sourceLineId": "edae0f8a-573f-4851-bedd-35a9047f0028",
        "itemId": "9449aa24-9040-4b62-b3bd-59b4e0b14235",
        "shareBps": 10000,
        "commissionAmount": "12.500",
        "parentId": null,
        "originalEarningDate": null
      }
    ]
  },
  "approval": {
    "actorId": "cb99c6cb-b829-4769-a9b2-5d683abb3b32",
    "at": "2026-12-01T07:00:00Z"
  },
  "payment": null,
  "reviewDigest": null
}
```

The example shows one event from the collection. Production responses return the requested complete page.

For reversals, include parent earning identity and original earning business date.

For drafts, return the review digest, eligibility and latest applicable month-close instant.

For carry lines, include source statement ID, number, month, edition and signed amount.

For carried statements, expose whether an approved destination has consumed the carry and its destination identity when available.

## 7. Approval

### POST `/api/salon-statements/{id}/approve`

```json
{
  "reviewDigest": "3132333435363738393031323334353637383930313233343536373839303132"
}
```

The digest must match `Review.digest` from `../data-model.md`.

Recompute the current candidate under the statement stream lock. Verify draft evidence, carry availability, exact due and the month cutoff.

**200**

```json
{
  "id": "3f73cf5f-e7d0-4413-b503-f209753cb14e",
  "status": "APPROVED",
  "disposition": "payable",
  "due": "18.000",
  "currency": "KWD",
  "approvedBy": "cb99c6cb-b829-4769-a9b2-5d683abb3b32",
  "approvedAt": "2026-12-01T07:00:00Z"
}
```

Alternative approval dispositions are `closed_zero` and `carry_forward`.

Neither alternative creates payment evidence, a voucher or a drawer movement.

A stale digest or changed candidate returns `409 STALE_REVIEW`. The client must refresh and present the updated evidence before another approval.

An open month returns `409 MONTH_OPEN` and the authoritative earliest approval instant.

## 8. Settlement queue

### GET `/api/salon-statements/payable`

Optional parameters `page`, `pageSize`, `month` and `currency` follow the history rules.

Return only approved salon statements with `payable` disposition.

Each result contains:

- Statement ID, number, employee identity, month and edition.
- Currency, exact approved due and rounded payable amount.
- Approval identity and timestamp.
- Current settlement eligibility and actionable unavailability reason.

Exclude event details, source invoices, carry-chain detail, unrelated payroll data and commission-plan evidence.

An accounting-only user cannot use this route to access draft or full historical commission evidence.

## 9. Record bank-transfer payment

### POST `/api/salon-statements/{id}/pay`

```json
{
  "paymentMethod": "bank_transfer",
  "paymentReference": "BANK-20261201-018"
}
```

Validate against the payment fields defined in `../data-model.md`.

The client does not supply the amount, currency, payer, timestamp, account IDs, posting outcome or fiscal year.

The server records a completed disbursement. It never initiates an external bank transfer.

**200 — Auto-post ON**

```json
{
  "id": "3f73cf5f-e7d0-4413-b503-f209753cb14e",
  "status": "PAID",
  "currency": "KWD",
  "due": "18.000",
  "settled": "18.000",
  "difference": "0.000",
  "paymentMethod": "bank_transfer",
  "paymentReference": "BANK-20261201-018",
  "paidBy": "25ae5032-03ad-4588-81d8-3b5370aec6a6",
  "paidAt": "2026-12-01T08:00:00Z",
  "autoPosted": true,
  "postingNote": null,
  "voucher": {
    "type": "commission_payout",
    "id": "3f73cf5f-e7d0-4413-b503-f209753cb14e"
  }
}
```

**200 — Auto-post OFF**

```json
{
  "id": "3f73cf5f-e7d0-4413-b503-f209753cb14e",
  "status": "PAID",
  "currency": "KWD",
  "due": "18.000",
  "settled": "18.000",
  "difference": "0.000",
  "paymentMethod": "bank_transfer",
  "paymentReference": "BANK-20261201-018",
  "paidBy": "25ae5032-03ad-4588-81d8-3b5370aec6a6",
  "paidAt": "2026-12-01T08:00:00Z",
  "autoPosted": false,
  "postingNote": "posting skipped: auto-post off",
  "voucher": null
}
```

The OFF outcome requires a successful settings read or successful absence according to shared R05.

The ON outcome requires exactly one balanced voucher. A null callback result, missing legs, mismatched accounts or unsuccessful insert abort the transaction.

## 10. CSV export

### GET `/api/salon-statements/{id}/export`

Requires company-wide `manageCommissions`.

Return the complete authorized file defined in [csv.md](./csv.md).

Display pagination parameters cannot reduce exported membership.

## 11. Error contract

Application errors return a stable code and a localizable explanation. Existing shared authentication and idempotency errors retain their established transport behavior.

| HTTP | Code or existing condition | Meaning |
|---|---|---|
| 400 | `INVALID_REQUEST` | Malformed input, invalid identifier or forbidden write field |
| 400 | `INVALID_PAYMENT_METHOD` | Unsupported transfer method |
| 400 | `PAYMENT_REFERENCE_REQUIRED` | Missing or blank reference |
| 400 | Invalid Idempotency-Key header | Existing idempotency validation |
| 401 | `UNAUTHENTICATED` | No valid company session |
| 403 | `FORBIDDEN` | Missing effective permission or revoked membership |
| 403 | `COMPANY_SCOPE_REQUIRED` | Branch or business scope restriction |
| 404 | `STATEMENT_NOT_FOUND` | Unknown, foreign or wrong-origin statement |
| 404 | `EMPLOYEE_NOT_FOUND` | Unknown or foreign employee |
| 409 | `MONTH_OPEN` | At least one applicable earning month remains open |
| 409 | `STALE_REVIEW` | Current evidence differs from reviewed evidence |
| 409 | `INVALID_TRANSITION` | Operation incompatible with current state |
| 409 | `NOT_PAYABLE` | Closed-zero or carried statement |
| 409 | `CURRENCY_MISMATCH` | Current tenant currency cannot settle the recorded currency |
| 409 | `ACCOUNTING_CONFIGURATION_REQUIRED` | Required ON posting configuration unavailable or invalid |
| 409 | `ACCOUNTING_PERIOD_CLOSED` | Posting date is outside the open fiscal period |
| 409 | Existing in-progress idempotency response | Matching operation still in progress |
| 422 | Existing conflicting idempotency response | Key reused with different request facts |
| 422 | `MONEY_RANGE_EXCEEDED` | Exact or rounded amount exceeds supported range |
| 500 | `POSTING_FAILED` | Required accounting operation failed and rolled back |
| 500 | `SETTLEMENT_FAILED` | Unexpected settlement or settings read failure, rolled back |

Example:

```json
{
  "code": "STALE_REVIEW",
  "error": "The statement changed. Refresh and review it before approval."
}
```

A foreign identifier must never disclose whether the foreign record exists.

A failed settlement response must never report PAID.
