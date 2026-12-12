# Conflict, quarantine and reconciliation contract

Use the permanent command, review and event identities in the [data model](../data-model.md).

M1 and M3 were settled by the PM on 2026-12-12.

## 1. Current authority

Use the existing effective `manageSales` permission for the reconciliation queue, unmatched flags, quarantine decisions and late-sale review.

The inspected default roles are `owner`, `manager` and `sales_manager`.

Apply current company authentication, active membership and original branch access.

Do not add a role-name restriction that removes an otherwise authorized `sales_manager`.

Use the existing applicable permissions for separate restaurant administration, inventory, refund, void, accounting and configuration operations.

Use `manageCustomerCredit` for company credit configuration and allocations.

Use `manageSettings` for idle configuration.

Audit every review, reconciliation, allocation and settings decision. Preserve the actor, authorized scope, time, reason and resulting records.

A cashier can inspect their own accessible waiting work and retry an unchanged action. They cannot approve an exception merely because they originated it.

Use tenant transactions, current branch scope, explicit tenant predicates and concealed 404 responses.

## 2. Review revisions and decision replay

Every review has a positive increasing `revision`.

Every manager operation supplies:

```json
{
  "decisionId": "10000000-0000-4000-8000-000000000001",
  "expectedReviewVersion": "3",
  "reason": "Verified original restaurant evidence"
}
```

Use a canonical digest binding the reviewer, tenant, branch, case, decision type, submitted version and complete content.

After current authentication and scope verification:

1. Resolve the durable decision identity.
2. Return the original authorized result for an identical prior decision.
3. Refuse changed content under the same identity.
4. Lock the affected review.
5. Compare the expected revision.
6. Validate the current underlying business state.
7. Apply the permitted operation.
8. Increment the review revision.
9. Record the original response and audit event.
10. Commit.

A multi-case decision locks cases in stable order and checks every supplied revision.

A matching replay precedes stale-version rejection.

| Status | Meaning |
|---|---|
| 400 | Invalid decision structure or missing reason. |
| 401 | Current authentication required. |
| 403 | Missing current permission. |
| 404 | Absent or concealed case or result. |
| 409 | Stale version, conflicting business result or incomplete evidence. |
| 422 | Changed decision content or inconsistent monetary evidence. |
| 503 | Temporary failure. Retry the original decision. |

## 3. Authority transitions

| Event | Required outcome |
|---|---|
| Transport unavailable | Preserve evidence and remaining verified authority. |
| Online JWT expired | Require current online authentication before ordinary server writes. Continue eligible local trading under the existing grant. |
| Grant expired or 24-hour limit reached | Stop selling and protect outstanding actions. |
| Elapsed time unreliable | Suspend selling and preserve evidence until online verification. |
| Original user reauthorized with unchanged scope | Evaluate eligible expired work for explicit recovery authorization. |
| Device revoked | Stop ordinary operations. Transfer protected evidence. |
| Company user or linked account inactive | Enforce AC5. Deny normal disclosure and replay. |
| Membership or required branch access lost | Preserve original evidence for authorized manager review. |
| Another company or user signs in | Lock the old partition. Prevent display, ordinary submission and disposal through the new session. |
| Interrupted physical collection | Record `prepared_uncertain`. Require verified disposition. |
| Invalid signature or corrupt evidence | Preserve the original local state. Refuse business application. |

A failed network request cannot establish revocation.

## 4. Protected evidence intake

`POST /api/pos/offline/quarantine`

This operation accepts sealed original evidence.

It cannot sign in a user, issue a grant, disclose company records or post a sale.

**Permission.** Historical server-signed scope and valid enrolled installation signature. Current selling authorization is unnecessary. Require a fresh `quarantine_upload` challenge and installation proof from device §3 for this exact batch. The example omits the challenge and sealed routing proof.

**Request.**

```json
{
  "formatVersion": 1,
  "deviceId": "20000000-0000-4000-8000-000000000001",
  "grantId": "30000000-0000-4000-8000-000000000001",
  "recoveryKeyId": "offline-recovery-01",
  "envelopes": [
    {
      "actionId": "40000000-0000-4000-8000-000000000001",
      "deviceSequence": "41",
      "wrappedKey": "base64url-wrapped-content-key",
      "nonce": "base64url-nonce",
      "ciphertext": "base64url-encrypted-evidence",
      "signature": "base64url-device-signature"
    }
  ]
}
```

Include the original signed grant, actor, opening, command, immutable fingerprint, chain manifest and relevant business evidence inside the sealed payload.

Include prepared-but-uncertain financial attempts and incomplete handoff facts.

Use the ordinary batch and size limits.

**Processing.**

1. Enforce bounded requests and rate limits.
2. Authenticate the sealed envelope and verify the signed historical grant, issuer and audience without tenant-data access.
3. Resolve tenant and original branch solely from verified claims. Reject routing mismatches.
4. Enter `withTenantTransaction(systemTenant(tenantId, reason))` for protected recovery before the first tenant-data read. Keep all remaining reads and writes inside it.
5. Load the enrollment and grant by tenant, branch and original identities. Never read by ID alone on a privileged connection.
6. Verify grant digest, installation, retained key, historical actor, command signatures and original content.
7. Verify the installation signature and consume the bound upload challenge once under lock.
8. Compare permanent action identities and immutable evidence.
9. Register interrupted cash protection under settlement §6. Never create a sale or order during intake.
10. Insert or recover the action, review, history and opaque receipt atomically.
11. Return an opaque durable receipt.

A revoked installation key proves historical provenance only.

Ordinary user permissions cannot be obtained through evidence intake.

**Response.** 202.

```json
{
  "receipts": [
    {
      "actionId": "40000000-0000-4000-8000-000000000001",
      "receipt": "signed-opaque-intake-receipt",
      "received": true
    }
  ]
}
```

**Errors.** 400 for malformed input. 403 for rejected proof. 413 for size. 429 for rate limiting. 503 for unavailable durable storage.

**Idempotency.** Matching evidence returns the original receipt. Changed evidence cannot replace an existing action.

An intake receipt never authorizes a wipe by itself.

## 5. Reauthorize expired work

`POST /api/pos/offline/reauthorize`

**Permission.** Fresh online authentication of the original company cashier on the original active installation.

**Request.**

```json
{
  "originalGrantId": "30000000-0000-4000-8000-000000000001",
  "currentGrantId": "30000000-0000-4000-8000-000000000002",
  "deviceId": "20000000-0000-4000-8000-000000000001",
  "actionIds": [
    "40000000-0000-4000-8000-000000000001"
  ],
  "challengeId": "50000000-0000-4000-8000-000000000001",
  "deviceProof": "base64url-signature"
}
```

Verify:

- Original signed evidence and action digest.
- Fresh current company authentication and grant.
- Same tenant, activity, branch, device, cashier and membership.
- Active original installation.
- Current effective operation authority.
- Complete authorized snapshot and applicable business prerequisites.
- No competing manager decision.

Release only expiry-related work whose original user and scope can be reauthorized.

Preserve the historical grant ID and original action. Add a recovery-authorization event binding the new authority to those identities.

Do not issue a new original command or payment key.

A revoked device, changed membership, inactive cashier or incompatible scope remains quarantined.

A closed opening requires §9 for unpaid work or §11 for verified money.

An uncertain physical payment still requires explicit disposition.

**Response.** 200 with per-action `released`, `already_confirmed` or `manager_review_required`.

**Errors.** 403 for inactive or foreign authority. 409 for unresolved prerequisites.

**Idempotency.** Matching reauthorization returns the same recorded outcomes. Reauthorization never extends the original historical grant.

## 6. Read reviews and reconciliation queues

### List

`GET /api/pos/offline/reviews`

Supported filters:

```text
branchId
category
state
terminalMatchState
terminalReference
flagged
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

**Permission.** Effective `manageSales` and access to the original branch.

Apply tenant and branch filters before counts, monetary totals and pagination. Match `terminalReference` by exact normalized reference. Preserve leading zeros. Restrict results to authorized original branches.

Return up to 100 cases in stable server-receipt and case-ID order.

Include:

- Original actor, installation, register and opening.
- Bill, receipt and confirmed invoice.
- Capture and server receipt time.
- Review revision, current category and reason.
- Original, posted and unresolved amounts.
- Applicable terminal, report coverage and match status.
- Unmatched flag and age.
- Original kitchen disposition and outstanding delivery.
- Permitted decisions.

The terminal reconciliation queue includes every unverified attempt until matched. A matched approval requiring a further posting remains visible in the applicable outstanding review.

Unmatched and inconsistent cases have a persistent manager flag.

### Detail

`GET /api/pos/offline/reviews/{reviewId}`

Return the original action, authorized chain, confirmed business state, signed financial evidence, relevant history and current revision.

Display original and current prices, bill versions, inventory conflict, financial amounts and original kitchen evidence where applicable.

Return 404 for inaccessible records.

Both operations are read only.

## 7. Confirm a terminal report

`POST /api/pos/offline/terminal-reports`

A manually reviewed standalone terminal report is sufficient for the pilot.

**Permission.** Effective `manageSales` and access to the original branch.

**Request.**

```json
{
  "decisionId": "60000000-0000-4000-8000-000000000001",
  "branchId": "70000000-0000-4000-8000-000000000001",
  "terminalId": "TERM01",
  "businessDate": "2026-12-12",
  "reportReference": "TERM01-20261212-CLOSE",
  "coverageFrom": "2026-12-12T05:00:00.000Z",
  "coverageTo": "2026-12-12T21:00:00.000Z",
  "completeCoverageConfirmed": true,
  "reviews": [
    {
      "reviewId": "80000000-0000-4000-8000-000000000001",
      "expectedReviewVersion": "2"
    }
  ],
  "entries": [
    {
      "reference": "000042",
      "method": "knet",
      "amount": "4.750",
      "currency": "KWD",
      "outcome": "approved"
    }
  ],
  "reason": "Reviewed the closing report for TERM01"
}
```

Require the terminal identity, original business date, complete coverage interval, reviewer confirmation, current revisions and original transaction facts.

Use the first durable server receipt of the synced attempt (`pos_offline_actions.received_at`) as the coverage instant. Freeze it on first intake, including quarantine. Interpret report bounds in the original tenant time zone. Require explicit offsets. Compare instants in `[coverageFrom, coverageTo)`. Retries cannot move the instant.

Require the same tenant, branch and terminal. Use the terminal business date as a secondary key. Require exact date agreement with the report, including across midnight. Use a fixed five-minute tolerance only to flag near misses. A receipt in the five minutes before the start or in `[coverageTo, coverageTo + 5 minutes)` needs manager review if no exact interval covers it. Never widen automatic coverage. Outside that window await a covering or supplementary report. Conflicting dates or overlapping candidates require review.

Keep device capture time for audit only. Record suspected clock skew, including capture more than five minutes ahead of receipt. Offline delay alone does not prove skew. Never shift coverage, dates or financial attribution using the device clock. Hold uncertain evidence. A missing reference cannot establish a match.

Preserve the display reference and compare its canonical normalized form.

Do not retain card data, provider credentials or raw report images.

### Processing

1. Validate effective authority and original branch.
2. Resolve the decision identity and report fingerprint.
3. Serialize confirmation for the tenant, terminal, business date and report identity.
4. Read every outstanding attempt within the confirmed coverage.
5. Check the complete current review set and revisions.
6. Reject a stale or incomplete submitted review set.
7. Compare transaction identity, method, exact amount and currency.
8. Record coverage and the reviewed normalized facts.
9. Record the outcome for each covered action.
10. Flag every missing, inconsistent or ambiguous result.
11. Preserve all unresolved payment guards.
12. Record the original complete decision response and audit.

A single report may cover many attempts. An empty report is valid only when the authorized reviewer explicitly confirms complete coverage.

Use an immutable bounded report event. Preserve enough reviewed facts to re-evaluate a later upload.

Check a later upload against these same retained intervals and keys. Flag covered missing or inconsistent entries immediately. A report for the same date alone cannot establish coverage.

Use the same terminal coverage lock for report finalization and late attempt registration.

### Outcomes

| Outcome | Required result |
|---|---|
| Approved match | Reserve the unique terminal transaction for the original action. Permit settlement once. |
| Explicit decline | Leave the bill unpaid. Release its protected attempt after confirmed disposition. |
| Missing transaction | `unmatched`, flagged to a manager. |
| Inconsistent or ambiguous transaction | `inconsistent`, flagged to a manager. |
| Near miss without exact coverage | `inconsistent`. Flag for manager review. |
| No covering report and no near miss | `awaiting_report`. |
| No covering interval, but a report for the attempt's terminal business date was already reviewed and finalized | `unmatched`, flagged to a manager at once (delayed upload after a completed business date, FR-044a). Never auto-cancelled. A later supplementary report may still match it through manager review. |
| Approved transaction with a closed opening | `matched_approved` plus late-sale review. |
| Approved transaction with an existing different sale | Additional-money reconciliation. |

**Response.** 200 with report identity, coverage, reviewed count, matched approvals, verified declines, unmatched cases, inconsistent cases, current review revisions and outstanding follow-up.

**Errors.** 409 for stale coverage, changed case set, competing confirmation or terminal assignment. 422 for inconsistent report content.

**Idempotency.** Replay the original decision result. Reuse of the report identity with different evidence requires an explicit audited corrective report decision.

No report confirmation initiates a terminal charge.

No unmatched case is cancelled automatically.

## 8. Resolve terminal evidence

`POST /api/pos/offline/reviews/{reviewId}/verify-payment`

**Permission.** Effective `manageSales` in the original branch.

**Request.** Decision ID, expected review version, original verified report event, transaction reference, method, amount, currency, proposed matched outcome and reason.

Require verified report evidence. A manager's unsupported declaration cannot manufacture approval.

Lock the original restaurant parent and affected review.

Check original terminal identity and unique assignment before settlement.

For an approval:

1. Recover any matching existing original settlement.
2. Confirm the approved terminal assignment.
3. Use the original protected attempt.
4. Submit through the existing financial operation once when the opening remains open. Route a closed opening through section 11.
5. Preserve the original tender reference.
6. Clear the pending pointer only with the confirmed business outcome.

For a decline, record the matched decline and release the bill without received funds.

For missing or conflicting evidence, preserve the protected pending state.

A later corrected or supplementary report can resolve a flagged case. Preserve both reports and their review history.

**Response.** Original attempt, match result, applicable sale or late-sale review and new revision.

**Errors.** Common decision errors and 409 for competing original settlement or assignment.

**Idempotency.** A repeated approval returns the original result. It cannot create another posting.

## 9. Resolve a restaurant conflict

`POST /api/pos/offline/reviews/{reviewId}/resolve`

**Permission.** Effective `manageSales` and original branch responsibility. Require existing additional authority for a separate protected business correction.

**Request.**

```json
{
  "decisionId": "90000000-0000-4000-8000-000000000001",
  "expectedReviewVersion": "3",
  "decision": "correct_association",
  "association": {
    "tableId": "a0000000-0000-4000-8000-000000000001"
  },
  "reason": "Verified the original guest table"
}
```

Allowed decisions:

- `accept_valid_action`.
- `correct_association`.
- `reject`.

Validate the reviewed confirmed version under the same business locks as the original operation.

Keep the original action and digest unchanged.

Record the resulting corrective operation and immutable decision.

Re-evaluate affected dependencies explicitly.

| Conflict | Automatic behaviour | Resolution |
|---|---|---|
| Verified price changed | Preserve ring-time price and audit both prices. | No approval required for the verified difference. |
| Price unprovable | Hold the action. | Verify authorized evidence or reject with disposition. |
| Item or modifier deactivated | Preserve quantities, payment and kitchen evidence. | Use an authorized valid correction or rejection. |
| Table already claimed | Preserve the first confirmed assignment. | Select an eligible association explicitly. |
| Bill changed | Show original and current values. | Apply a reviewed valid change without overwriting unrelated work. |
| Original settlement exists | Recover its sale. | Finish the original completion. |
| Different settlement exists | Refuse a second sale. | Reconcile additional money. |
| Completed or cancelled bill | Refuse automatic mutation. | Preserve evidence and record an explicit disposition. |
| Closed opening | Hold the complete unresolved chain. | Use the unpaid disposition below or §11 for verified money. |
| Credit exposure changed | Retain original reservation evidence. | Reconcile under current credit authority. |
| Stock shortage | Preserve the accepted local sale. | Resolve the applicable inventory exception. |
| Unknown kitchen handoff | Suppress another original instruction. | Confirm historic handoff or explicitly require delivery. |

Do not automatically merge bills, cancel an unmatched terminal attempt or assign late cash to another shift.

### Unpaid closed-opening disposition from 5.6b

Use the same `resolve` route, original-branch `manageSales`, applicable restaurant permissions, decision ID, reason, expected revision and complete chain digest. Lock and verify the original opening, order, dependencies and frozen kitchen facts. Recover a committed prefix. Reject incomplete evidence, competing changes and any paid or uncertain financial chain.

- `keep` preserves the unpaid bill and kitchen history against the original opening as a read-only record.
- `transfer` requires explicit manager approval and a target opening ID. Lock and verify the current open shift in the same tenant, activity and branch with a valid profile and table. Continue one unpaid bill under that shift. Retain the original opening, order and action identities in history.
- `cancel` records an audited cancellation under existing restaurant rules. Preserve prior preparation, withdrawal and handoff evidence.

Record the outcome for each action and replay the original decision without repeated effects. Keep unresolved delivery visible until explicitly disposed. Do not issue a second instruction. Apply to existing kitchen evidence in 5.6b and offline submissions in 5.6c. Create no sale, tender, drawer movement, ledger entry or late-sale event. Never alter the submitted closure.

## 10. Approve quarantine

`POST /api/pos/offline/reviews/{reviewId}/approve`

**Permission.** Effective `manageSales` in the original branch.

**Request.** Decision ID, expected review version, complete chain digest and reason.

### Reconciliation operation

Use a dedicated server-internal transaction-bound operation.

Its inputs distinguish:

```text
authenticatedReviewer
historicalCashier
originalMembership
originalDevice
originalOpening
originalProfile
originalBranch
originalAction
approvedDecision
```

Derive them from authenticated and stored records. Reject arbitrary client-supplied actor substitution.

Validate historical provenance and the original opening's cashier relationship.

Authenticate the current manager independently of the historical cashier.

The original cashier may be deactivated. Do not create or impersonate their login session.

Use the review decision as the authoritative authorization and idempotency owner.

Preserve historical cashier identity on the business attribution. Record the current reviewer separately on the decision and resulting audit history.

Use the same accepted restaurant projection, tender validation, inventory and GL implementation as ordinary settlement.

Ordinary `resolveShiftBranch` and `checkOpenShiftForCash` remain unchanged for connected cashier commands.

A manager-approved open-shift reconciliation validates the historical opening through its dedicated trusted context. It cannot be invoked as an ordinary sale request.

A closed opening requires §9 for unpaid work and §11 for verified money. Quarantine approval cannot bypass either disposition.

An existing matching sale is recovered. A competing sale requires money disposition.

**Response.** Original action outcome, confirmed business references, new review revision and remaining obligations.

**Errors.** Common review errors and applicable financial validation failures.

**Idempotency.** One manager decision and one original business effect.

## 11. Closed-opening reconciliation

`POST /api/pos/offline/reviews/{reviewId}/reconcile-late-sale`

Apply the PM's M1 decision to late cash, on-account sales and standalone card/KNET verified after close.

**Permission.** Effective `manageSales` for the original branch.

**Request.**

```json
{
  "decisionId": "b0000000-0000-4000-8000-000000000001",
  "expectedReviewVersion": "4",
  "chainDigest": "sha256-hex",
  "openingEntryId": "c0000000-0000-4000-8000-000000000001",
  "closingEntryId": "d0000000-0000-4000-8000-000000000001",
  "cashAlreadyCounted": "4.750",
  "cashReceivedSeparately": "0.000",
  "currency": "KWD",
  "evidenceReference": "Drawer reconciliation 42",
  "reason": "The original count included this late sale"
}
```

Derive the sale amount and tender from the verified original action.

Require both cash fields to be zero for a non-cash operation.

The client cannot choose the auto-post setting, GL accounts, posting result or voucher identity.

### Scope and original order creation

Detect closure before the first ordinary order mutation.

Keep the complete unresolved order chain available for review. Validate its manifest and original action sequence.

Use a historical-opening resolver inside the approved operation.

A closed-opening chain that carries a card/KNET attempt is handled before any parent exists: register the terminal attempt on the review case, keyed by the original client order identity and protected by it (no second collection for that identity). Match it against the terminal report on the review case. Only after the match (or the manager's explicit decision) does the approved M1 operation create the historical parent and bind the verified attempt and its reconciliation to it, in one transaction.

Validate:

- Exact original tenant, activity and branch.
- Original cashier and register assignment evidence.
- Original opening, profile and warehouse relationship.
- Actual submitted original closing record.
- Confirmed financial evidence.
- Existing order and payment association.
- Current manager authority.

Allow the approved creation operation to derive the branch from that verified historical opening even when its current status is closed.

Do not fall back to another opening or the default branch.

Apply unresolved creation, line and kitchen operations in their original order with their permanent identities.

Recover any already committed prefix.

### Financial processing

Use one atomic reviewed financial operation.

1. Lock the affected review, opening, closure and restaurant records in the approved financial order.
2. Validate current accepted prices, quantities, credit or terminal evidence.
3. Calculate exact retained money.
4. Validate counted and separately received cash evidence.
5. Create or recover the original sale and its business effects.
6. Resolve the tenant's accounting settings within the transaction.
7. Apply the shared posting operation and require its applicable result.
8. Append the immutable `late_sale_reconciled` event with the original shift, closure, sale, amount, reviewer and posting outcome.
9. Record the original decision response and audit.
10. Commit.

Never modify the original closed shift, submitted closure, expected amount, actual amount or recorded variance.

Do not reopen the shift.

### Shared accounting operation

Use the prerequisite `src/lib/accounting/post-if-enabled.ts`.

Its contract is:

```text
postIfEnabled<T>(settings | null, post)
  -> { autoPostSales, result }
```

The posting function lives in `src/lib/accounting/auto-post.ts`.

Use the shared helper's decision. Do not introduce another posting rule.

When auto-post is off:

- Complete the approved sale and business effects.
- Append the reconciliation with `autoPostSales: false`.
- Create no late-sale GL entries.
- Return a null adjustment voucher.

When auto-post is on:

- Require the applicable sale and reconciliation posting exactly once.
- Preserve the confirmed posting references.
- Use a dedicated late-sale voucher identity for an applicable adjustment.
- Link the adjustment to the original closing reference.
- Preserve the original closing voucher and its entries.

A null required posting result raises `PostingRequiredError`.

The reviewed operation must roll back on that error. The original evidence and outstanding review remain available.

Do not repeat an ordinary sale posting that already belongs to the same reviewed transaction.

### Counted cash

For the retained sale amount `T`:

```text
T = already counted cash + separately received cash
```

Record each component in the approved reconciliation.

The sale supplies the ordinary retained cash effect.

With auto-post on, where the original closing GL already recognized the counted portion, debit Cash Over/Short and credit Cash by that evidenced amount.

This removes duplicate cash recognition attributable to the original closing posting.

With auto-post off, record the same evidence without a GL correction.

For separately received cash, preserve the ordinary cash effect and its physical receipt evidence.

Do not reverse cash that the original closing GL never recognized.

Account for cumulative earlier late decisions under the closing lock. No original counted amount or financial evidence may be assigned twice.

### Variance report

Keep the original submitted expected amount, actual amount and counted variance.

Show a separate “late sales” line in the original shift's variance report.

For example:

```text
Submitted expected                 KWD 20.000
Submitted actual                   KWD 24.750
Counted variance                   KWD  4.750
Late sales                         KWD  4.750
```

The counted variance remains KWD 4.750 after approval.

The late-sales line links to the approved sale, original tender, retained amount, cash evidence and reconciliation.

Show the applicable GL references and whether auto-post was enabled.

Aggregate confirmed late events once. Keep outstanding review amounts distinguishable from approved late sales.

Do not calculate a replacement variance. Do not add late sales to the submitted actual or expected figures.

### Non-cash work

A late on-account sale records its original receivable and consumes its original allocation once.

A card or KNET transaction verified after close records the confirmed electronic tender once.

Both use the historical opening and manager-approved late-sale reconciliation.

Apply `postIfEnabled` to the applicable financial posting. With auto-post off, preserve the business result and reconciliation without GL entries.

Cash retained, already counted cash and separately received cash are zero.

Do not adjust drawer cash for either operation.

Include both tenders in the separate “late sales” line. Preserve their individual tender identities.

### Failure

Unresolved inventory, incompatible credit evidence or an unverified terminal outcome leaves the review open.

When auto-post is enabled, missing required ledger configuration, a closed posting period, a null required result or another posting failure leaves the review open.

When auto-post is disabled, the absence of a GL posting is the expected outcome.

Do not acknowledge a successful late sale when a required financial effect failed.

**Response.** Confirmed original sale and invoice, append-only reconciliation identity, original opening and closing references, accepted amount, tender, effective auto-post setting, applicable posting references, unchanged submitted figures, separate late-sales amount and new revision.

**Errors.** Common review errors. A required posting failure returns a financial failure with no accepted reconciliation. Preserve the existing error handling for `PostingRequiredError`.

**Idempotency.** Unique accepted reconciliation per sale. A repeated approval returns its recorded outcome, including the original auto-post setting. It cannot post another adjustment or change a previously accepted reconciliation when settings later change.

## 12. Reject evidence and dispose money

### Reject

`POST /api/pos/offline/reviews/{reviewId}/reject`

**Permission.** Effective `manageSales` in the original branch.

Require decision ID, expected version and reason.

A rejection without outstanding money may resolve the business action.

A rejection with received or uncertain money enters `awaiting_money_disposition`.

A generic rejection cannot close an unmatched terminal attempt.

Preserve original kitchen evidence and any required delivery disposition.

### Money disposition

`POST /api/pos/offline/reviews/{reviewId}/money-disposition`

Require:

- Decision ID and current review version.
- Exact amount and currency.
- Verified resulting financial reference.
- Disposition type and manager reason.

Allowed results include:

- Verified original settlement.
- Verified absence of funds for an interrupted prepared collection.
- Confirmed terminal decline through the report operation.
- Authorized existing return or refund reference.
- Approved late-sale reconciliation.

A note alone cannot establish a money movement.

An absent terminal report entry cannot establish absence of funds.

Validate current financial authority, original tenant, branch, resulting records and remaining undisposed amount.

Apply a financial reference once. Reduce the outstanding amount only by a confirmed disposition.

**Response.** Original amount, confirmed disposed amount, remaining amount, resulting references and review state.

**Errors.** Common review errors and 409 for incomplete or incompatible evidence.

**Idempotency.** Recover the original decision result.

## 13. Resolve an interrupted prepared payment

`POST /api/pos/offline/reviews/{reviewId}/resolve-preparation`

**Permission.** Effective `manageSales` in the original branch.

Require the immutable original payment preparation, expected revision, physical evidence and reason. Require the decision ID and original action ID. For terminal recovery retain the requested amount, method, currency, terminal and business date. Record known reference, actual amount, approval code if shown and evidence source. Mark missing facts unknown. Append evidence without changing the preparation. Keep incomplete attempts protected. Complete evidence still requires a report. Never operate the terminal again.

Allowed outcomes:

| Outcome | Effect |
|---|---|
| Cash received | Confirm original amount and continue original settlement or late-sale reconciliation. |
| No cash received | Record verified no-money disposition and release the protected unpaid bill. |
| Terminal operated | Preserve original terminal identity and enter report matching. |
| Still uncertain | Keep the payment protected and outstanding. |

Never create a new original payment identity.

An uncertain electronic attempt cannot become an approved sale through this endpoint.

Record the manager independently of the historical cashier. Apply settlement §6 under the parent lock. Release only the matching cash guard after verified final disposition. A received amount awaiting M1 remains protected.

## 14. Final acknowledgement and reset

`POST /api/pos/offline/quarantine/status`

**Permission.** Enrolled installation proof and original opaque intake receipts. No business-session disclosure.

**Request.** Supply the original device, sealed routing proof, opaque receipts, evidence digests and installation signature over a fresh `quarantine_ack` challenge from device §3.

Verify the historical signed grant before tenant reads. Within the §4 tenant boundary verify original enrollment, grant, receipts, payload digest and signature. Consume this purpose-bound challenge atomically once. Never accept an upload challenge here.

**Response.** Return only original action IDs and signed acknowledgement states:

```text
received
review_pending
final_disposition_confirmed
```

A final acknowledgement binds the original tenant, device, action, digest, final decision identity and server time.

Do not return customer, tender, sale or reviewer detail to a revoked installation.

Retry a lost response with the same receipts and a fresh acknowledgement challenge.

The endpoint cannot authorize selling or expose ordinary tenant data.

### Controlled reset

Require:

1. Confirmed durable transfer of every outstanding command and uncertain preparation.
2. A final reviewed disposition for every affected record.
3. Zero undisposed money.
4. No outstanding delivery obligation requiring retained evidence.
5. Confirmed allocation reconciliation.
6. Verified signed final acknowledgements.
7. Current authorized original-branch manager confirmation of the installation.

Clear the encrypted partition and obsolete key material only when all conditions hold.

A sign-out, update or company switch cannot perform this operation implicitly.

## 15. Audit and search

`GET /api/pos/offline/audit`

Require current company authentication, effective `manageSales` and original branch access. Apply §6 filters including `terminalReference`, both receipt references and the server receipt range. Require a matching review only for review-specific filters. Return 401 without authentication, 403 without permission and 404 for concealed references.

Start from permanent actions. Include all synced and recovered work and delayed direct submissions. Use recorded submission and recovery history, never a device clock comparison, to identify late work. Include direct confirmations with no review. Include offline and recovered actions regardless of clock skew. Join authorized reviews optionally. Group events by action. Return one result per original action, including its ordered history, optional review, final outcome and distinct unresolved and posted amounts. Count each sale once. Apply scope before filters, totals and cursor pagination. Order by `received_at` and action ID. Limit to 100. This read has no business effects.

Append every original late receipt, retry, recovered result, conflict, quarantine, report review, unmatched flag, financial decision and final disposition.

Preserve:

- Original tenant, activity, branch, device and register.
- Historical cashier, opening and membership.
- Current reviewer and actual authorization.
- Device-reported capture and server receipt times.
- Original action, key, digest and order identity.
- Original and accepted monetary values.
- Original offline receipt and final invoice.
- Kitchen batch, handoff revision and delivery outcome.
- Terminal identity, applicable report and coverage.
- Decision identity, reason, revision and durable response.
- Applicable financial and adjustment records.
- Original submitted closing reference and effective auto-post outcome for late sales.

Permit authorized search by branch, shift, cashier, device, order, receipt and terminal reference.

Apply current scope before search, counts and totals.

Only committed business changes produce ordinary restaurant or financial events.
