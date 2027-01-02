# Drawer cash interface contract

Station 3.5 additions. All paths are relative to the application. Existing authentication, request validation, quota and branch restrictions apply.

## Access

| Operation | Effective permission and scope |
| --- | --- |
| Record an original | `createSales` and `recordDrawerCash`, own open shift, matching assigned register. Eligible recorder roles are `cashier`, `pos_user`, `manager`, `owner`. |
| Read movement history and Z | Shift holder with POS read access to that shift, or in-scope `manager` or `owner` with `managePOS`. Apply the same check to each Z selection, detail page and reprint. Resolve the holder from the opening, even when another user closed it. |
| Reverse | In-scope `manager` or `owner` with `managePOS` on that open shift. The supervisor is the actor. |
| Approve at confirmation | Different active `manager` or `owner` with `managePOS` and access to this tenant, business, branch and register. The cashier or POS user remains the actor. A manager or owner recording on their own shift needs no second person. |
| Configure accounts or approval limit | Company-wide `viewAccounting` for settings reads and `manageAccounting` for writes. The POS exposes only the applicable limit to authorised recorders. |
| Close or reopen | Existing close and cancellation rules. A right to close does not grant movement creation. |

Enforce current effective permissions, tenant, business, branch and profile before any response, including replays. For the requesting actor, scope denial and absent objects have the same 404 response. Only after that check can an approver refusal return the generic 403 below. Do not expand access through existing list endpoints, logs or notifications.

## Approval at confirmation

For original `pay_out` and `safe_drop` commands compare the positive amount to the tenant limit in exact minor units. Default `0.000` (option A). Require approval only for a strict excess by `cashier` or `pos_user` in either posting mode. Determine the role from current tenant membership. A `manager` or `owner` records without a prompt, even above the limit. Pay-ins, petty expenses and reversals never request approval.

1. Show the recorder, shift, register, kind, amount, currency, limit and reason. When required, a second person reviews these facts and enters their own sign-in details in the approval prompt. Send conditional `approval` (approver login and password) only in the original confirmation over a protected connection. Never accept an approver ID or approval flag as proof.
2. Verify the approver through the normal authentication checks, including throttling, without switching the recorder session. Verify current membership, distinct identity, role and scope server-side for that exact command. Discard credentials immediately. Exclude them from drafts, retry storage, logs, audit, responses and broadcasts. Clear the prompt on edits or cancellation.
3. Recheck role and limit under the opening lock. Reject supplied self-approval even for an exempt recorder. Missing required approval or any invalid, inactive or out-of-scope approval returns HTTP 403 `DRAWER_APPROVAL_REQUIRED`. Local decline displays the same message and cancels submission. Discard a valid distinct approval when the current role or amount does not require it. Never reserve cash or create a pending row. Audit server refusals separately with tenant, branch, shift, actor, time and outcome code only.
4. Commit the movement and [success audit row](../data-model.md#audit-trail) together. Both identify the recorder and role and preserve the applicable limit. For approved commands, `approvedById` and `approvedAt` identify the different approver and server approval instant. Otherwise both are null. A failed audit write rolls back all effects.
5. Recheck actor access before resolving an identical replay. Return committed evidence without credentials or re-evaluating settings. If no movement committed, a fresh approval is required whenever the current role and amount require it.

## Commands and reads

| Method and path | Input | Result |
| --- | --- | --- |
| POST `/api/pos-opening-entries/[id]/cash-movements` | Required UUID `Idempotency-Key` header, `posProfileId`, `kind`, `amount` text, `reason`, conditional `approval` object (`login`, `password`) | 201 with the confirmed movement, 200 with the same movement on replay |
| POST `/api/pos-opening-entries/[id]/cash-movements/[movementId]/reverse` | Same header with a fresh key, `posProfileId`, correction `reason` only | 201 with the compensating movement, 200 on replay |
| GET `/api/pos-opening-entries/[id]/cash-movements` | Optional `beforeSequence` exclusive, `limit` 1–100, default 50 | 200 with newest first, next cursor or null and full authorised shift summary |
| GET `/api/pos-opening-entries/[id]` | Existing shift ID | Add exact `drawer` and `reconciledMethods` for authorised readers. Follow live or active closing status. Include current `drawerCashApprovalLimit` for authorised recorders on open shifts. |
| POST `/api/pos-opening-entries/[id]/close` | Existing profile, notes and actuals by method, plus `movementThroughSequence` from preview | Validate against locked state. Return closing ID and exact snapshot. Missing sequence accepted only for a shift without movements. |
| GET `/api/pos-closing-entries` | Existing status, branch and pagination filters | Limit Z selection to authorised closings, including cancelled references for reprint. Exclude cancelled closings from active totals. |
| GET `/api/pos-closing-entries/[id]` | Closing ID, optional movement cursor as above | Add saved `drawer`, exact reconciliation and bounded movement history through that specific close. Print every page, including status. |
| GET and PUT `/api/pos/drawer-cash-settings` | PUT requires `drawerCashApprovalLimit` as nonnegative decimal text in company currency. Reject null, exponent, numeric JSON, excess precision and overflow with 400. | 200 with three-place limit, default `0.000`. Audit changes. Never create accounting settings or change automatic posting. |
| GET and PUT `/api/accounting/settings` | Three account references in [the model](../data-model.md#accounts-and-vouchers). Omission preserves a field and null clears it. | Use existing settings response and authorisation. Validate combined mappings server-side. |

All IDs are UUIDs except the integer sequence and human-readable shift numbers. Reject unexpected command fields, including tenant, branch, actor, role, approval evidence, GL account, sign, totals, currency, dates and client-supplied reversal amounts. Validate `kind` against the four original kinds. Require the trimmed reason to contain 1–250 characters. Reject numeric JSON movement amounts, exponent notation, negative or zero amounts, excess precision and overflow. Only server-derived direction affects balances.

A movement returns `id`, `openingEntryId`, `sequence`, `kind`, `direction` (in or out), positive `amount`, `currency`, `reason`, `actorId`, `actorRole`, display name, `postedAt`, `reversalOfId`, `approvalLimit`, `approvedById`, `approvedAt`, `autoPostSales` and `voucherId`. Apply the [movement nullability rules](../data-model.md#drawer-movement). `autoPostSales` is the immutable server snapshot for this operation. ON returns the movement ID as `voucherId` only after the balanced journal commits. OFF returns `voucherId: null` and performs no GL validation or writes. Both modes affect expected cash once. Never return internal retry keys. A retry returns immutable facts. Refresh the live drawer separately.

The exact `drawer` includes `currency`, `movementThroughSequence`, `movementCount`, original totals `byKind`, `correctionsIn`, `correctionsOut`, `grossIn`, `grossOut`, signed `net`, `openingByMethod`, trade-only `keptByMethod`, `expectedByMethod`, `expectedCash`, sales and returns totals, net sales and sales count. At close include `actualByMethod`, `differenceByMethod` and `totalVariance`. New money fields are plain three-place decimal strings such as `7.625` and `-0.025`. Preserve legacy consumer fields separately. Dates use ISO instants with offset and company-local display.

At reversal, sample the switch again. ON swaps verified original legs or inverts current mappings if the original was recorded OFF. OFF needs no voucher and changes no ledger balances. Never regenerate a missing ON journal as a drawer-only entry.

## Failure and recovery

Use stable machine codes for new failures. Preserve existing shift and refund error fields, including `reason` where already used. Map them to localised messages.

| HTTP | Condition or code | Result |
| --- | --- | --- |
| 400 | Invalid input, `INVALID_AMOUNT`, `OPEN_SHIFT_REQUIRED` | Keep draft. Identify the field or offer opening a shift. |
| 401 / 403 / 404 | No session, insufficient permission on a visible object, missing or hidden object | No movement details. |
| 403 | `DRAWER_APPROVAL_REQUIRED` | Use the bilingual refusal below for missing, declined, invalid, self or out-of-scope approval. Do not identify the approver on failure. |
| 409 | `SHIFT_NOT_OPEN`, `PROFILE_MISMATCH`, `DRAWER_CHANGED` | Refresh shift and require reconfirmation or recount. Never redirect a pending attempt. |
| 409 | `INSUFFICIENT_DRAWER_CASH` | Return current exact available cash to the authorised actor. Keep existing `REFUND_CASH_EXCEEDS_DRAWER` for returns. |
| 409 | `IDEMPOTENCY_CONFLICT`, `ALREADY_REVERSED`, `SHIFT_HAS_MOVEMENTS` | Explain the conflict, refresh history and leave financial state unchanged. |
| 409 | `GL_ACCOUNTS_MISSING`, `DRAWER_ACCOUNT_INVALID`, `POSTING_PERIOD_CLOSED` | ON only. Show corrective guidance without exposing account details to cashiers. |
| 409 | `DRAWER_JOURNAL_REQUIRED` | ON only. Required journal missing, skipped or incomplete. Roll back movement, approval, GL and balances. |
| 5xx or lost response | Outcome unconfirmed | Retry the same business fields and key without stored credentials. Never issue a fresh handover automatically. |

## UI and print

From active shift actions, choose the kind, enter amount and reason, review direction, currency and register, then confirm once. Announce success and show the reference. Persist only the key and business fields of an unresolved attempt across refresh scoped to actor, company and shift. Disable repeat confirmation while submitting. Require a new confirmation after definitive rejection or edits. Never auto-submit after opening a different shift.

Show the recorder, role, applied limit, approver ID and approval time when applicable, and journal reference or drawer-only status in history and Z. Show linked corrections and restrict the reversal action to authorised supervisors. Expose Z immediately after close and from scoped closing history by reference. Include the fields in FR-008, show a clear cancelled label, repeat column headings across printed pages and exclude interactive controls from print. Never print only the first page of movement history.

| English | Modern Standard Arabic |
| --- | --- |
| Drawer cash movements | حركات النقد في الدرج |
| Pay-in | إيداع نقدي |
| Pay-out | سحب نقدي |
| Petty cash expense | مصروف نثري |
| Safe drop | تحويل إلى الخزنة |
| Amount / Reason | المبلغ / السبب |
| Approval limit | حد الموافقة |
| Approve movement | الموافقة على الحركة |
| Manager approval is required for this movement. | تتطلب هذه الحركة موافقة المدير. |
| Drawer only | الدرج فقط |
| Confirm movement | تأكيد الحركة |
| Reverse movement | عكس الحركة |
| Expected cash / Counted cash | النقد المتوقع / النقد المعدود |
| Shift closing report (Z) | تقرير إقفال الوردية (Z) |
| Open a shift on this register first. | افتح وردية على نقطة البيع هذه أولًا. |
| Insufficient cash in the drawer. | النقد المتاح في الدرج غير كافٍ. |
| Cash movements changed. Count again. | تغيّرت حركات النقد. أعد العدّ. |
| Posting failed. Check accounting settings. | تعذّر الترحيل. راجع إعدادات المحاسبة. |
