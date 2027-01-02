# T014 and S2 decisions for owner companies

The PM accepted these design decisions on 2026-12-27 against
`222154c24038ef5656d6a26a7bd42e210305adc7`. They cover T014 and T020–T022 in
[tasks.md](tasks.md). Independent tests come first. Implementation waits for QA to
demonstrate the missing behavior on that baseline. This record makes no claim of acceptance.

## A1 — History pages

Only `GET /api/account/pending-companies?history=1` selects history. Preserve the existing
GET response, filters and ascending order for callers without that exact value. Use
`Cache-Control: private, no-store` for history, including errors.

Filter every page by the authenticated account and exclude approved requests before
applying the cursor. A cursor supplies a position only. Order by `createdAt DESC, id DESC`.
Default to 50 rows. Cap positive integral limits at 50 and return 400 for malformed,
nonpositive or fractional values. Read one extra row to determine whether to issue
`nextCursor`. Return null on the final page, including an exactly full final page.

Encode the last returned row's database timestamp and UUID in an opaque cursor. Validate
both values before querying. Reject malformed cursors with 400. Preserve the full precision
of `timestamp without time zone` using database text and a parameterized SQL tuple comparison
with timestamp and UUID casts. Passing the cursor through a JavaScript Date would truncate
microseconds and could skip requests.

## A2 — Display state

Evaluate the rows below in order. Return the independent reconciliation state even if
the request status determines its display. Expiry includes both explicit expiry and a
creation window that has ended according to the server clock.

| First matching condition | displayStatus |
| --- | --- |
| Rejected | `rejected` |
| Pending approval, including after expiry | `awaiting_review` |
| Recheckable payment in flight | `in_flight` |
| Payment requiring review | `needs_review` |
| Expired, including a pending deposit | `expired` |
| Current request with a pending deposit | `awaiting_review` |
| Current request with no linked money and blocked eligibility | `blocked_upgrade` |
| Current pending payment with no linked money and confirmed eligibility | `payable` |

Never offer another payment or restart while funds require reconciliation. Fail closed
if eligibility cannot be established. The eligibility endpoint supplies the specific reason
for a blocked request. An unresolved subscription must never prompt an upgrade charge.

## A3 — Payment precedence

Match the pending request and its authenticated account on every linked transaction or
deposit. Require `ownerScope = 'platform'` on gateway rows. Ignore foreign links. Classify
each eligible row first. A row marked `reviewRequired` always requires review, even if
its status is pending. A successful gateway transaction on an unapproved request also
requires review.

Choose the first available class below, then the newest row within that class by
`createdAt DESC, id DESC`. This refines “latest” in the [API contract](contracts/api.md)
so a newer closed attempt cannot hide an older unresolved payment.

1. `in_flight` for a recheckable pending gateway row with no review flag.
2. `needs_review` for the review cases above or gateway states `needs_review`,
   `duplicate`, `refunded` and `charged_back`.
3. `pending_deposit` for a deposit awaiting approval.
4. `none` if no class applies.

Only the selected in-flight row may supply `recheckOrderRef`. Otherwise return null.
History performs no provider calls, settlement, expiry extension or writes. Rechecking,
recovery and approval stay with the existing return, checkout, webhook and approval paths.

## A4 — Response and logging boundaries

Return only `requests` and `nextCursor`. Each request contains `id`, `name`, `slug`,
`businessType`, `status`, `displayStatus`, `reconciliationState`, `recheckOrderRef`,
`expiresAt`, `createdAt` and `rejectionReason`. Use the customer-safe rejection reason
only for rejected requests and null otherwise. Exclude contact data, internal notes,
credentials, and payment details beyond the permitted recheck reference.

Follow FR-017. Return stable errors. Diagnostics for the new paths use fixed markers
without caught exceptions, request bodies, payment references, amounts or personal data.
The history read must not write to the database through an error logger.

## A5 — Shared cap

Both creation routes lock the account first with `FOR UPDATE`. Recount active pending
requests under that lock with the existing expiry and status predicate. Apply the same
five-request cap and 400 refusal to both pending writes, including Flow B of
`POST /api/account/companies`, which previously had no cap. Retain the seven-day
creation window. This cap applies only to pending creation.

## A6 — Eligibility facts

Use the pure `deriveCompanyEligibility` with a transaction-bound reader for both writes.
Read the locked account, active owned memberships, left-joined subscriptions, current
plan and usable credit through the same transaction. Keep invitation-only memberships
out of the ownership decision. Preserve the existing first-company trial and credit rules.
A previously paid, expired company may stay expired. The new company has its own subscription.

The current `hasUsableCredit` reads through the global client. Keep that behavior for
existing callers and use the transaction handle for the new gate. The current
`getCurrentPlan(tx)` throws for a missing plan. Handle missing or unreadable eligibility
evidence explicitly, roll back on database failure and return the contracted
`403 SUBSCRIPTION_UNRESOLVED` for unresolved plan or subscription evidence.
Do not misclassify unrelated write errors as eligibility refusals.

## A7 — Refusal order and verification boundaries

Keep existing authentication, validation, reserved-slug and slug-conflict precedence.
Preserve the pending endpoint's cap position and status. After slug checks, evaluate
the gate and choose the flow under the account lock before any insert. An unpaid trial
blocks another company with `403 COMPANY_UPGRADE_REQUIRED` on either route. A refusal
creates no company or pending record and consumes no credit.

- T014 PGlite tests cover the default GET, final and tied pages, sub-millisecond timestamps,
  bad cursors, cross-account links and cursors, review flags and N-19 expiry states.
  The payment refusal `PENDING_COMPANY_EXPIRED` belongs to S3.
- T020 and T022 cover US1-3, US1-4, EC-1 through EC-3, invitation-only accounts,
  missing evidence, five active requests and isolation.
- T021 probes subscription reads under `app_user` with two tenants and a missing row.
  Migrations 0041 and 0138 leave subscriptions readable without RLS filtering. A tenant
  predicate is essential. The production branch guard belongs to T031 in S4.
- On PostgreSQL 18, N-8 and US6-1 require both trial requests to fail with zero pending
  inserts and no deadlock. Two valid, distinct requests from a paid account can succeed
  with two available slots. With one free slot, exactly one succeeds. The upgrade webhook
  race is separate work in T025.

T014 and S2 stay on the integration branch. Follow the [rollout plan](plan.md) and ship
S2–S5 together so the refusal dialogs accompany the write gates. No migration or
activation is authorized by this document.
