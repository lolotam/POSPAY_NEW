# 4.11 research and decisions

**Date** 2026-12-17 · **Source** Owner decisions in [spec.md](spec.md#session-2026-12-17) and repository inspection on `feat/salon-4-11`. Provider references below describe external capabilities. No live requests or merchant credentials were used.

## Gateway target

**Decision** — Add a typed deposit FK alongside the existing sale FK and route on the persisted target. Reuse the tenant connection and checkout machinery.

**Evidence** — `src/lib/db/schema.ts` and `drizzle/0146_tenant_online_payments.sql` require a sale for tenant rows. The pending sale index cannot deduplicate null sale IDs. `src/app/api/sales/[id]/payment-link/route.ts` reserves under a lock, calls the provider separately, and uses a 24-hour link lifetime. `src/lib/payments/gateways/tenant-sale-payment.ts` requires a sale to apply money. Neither a dummy invoice nor a nullable sale without a constrained target is acceptable. Sale and platform paths keep their current shape and behaviour.

**Identity** — `providerRef` carries a charge for Tap, an invoice for MyFatoorah and an attempt for UPayments. `providerSessionId` can span attempts. Preserve these lookup keys. Add a distinct verified payment ID for durable deduplication. In particular, extend MyFatoorah normalization to correlate signed `Transaction.PaymentId` with the successful transaction in the provider inquiry. Invoice ID alone cannot identify that payment.

## Refund capability at this checkout

All module names below are under `src/lib/payments/gateways/`. The interface in `types.ts` has no operation to initiate a refund. Reading an event does not issue a refund.

| Provider | Existing code | 4.11 boundary |
| --- | --- | --- |
| Tap | `tap.ts` verifies refund events and `resolveRefundReference` reads the refund and original charge. `fetchRefundStatus` throws. | Preserve existing lookup and review only. |
| MyFatoorah | `myfatoorah.ts` verifies `REFUND_STATUS_CHANGED` and implements `fetchRefundStatus` via `/GetRefundStatus`. | Preserve status reading only. |
| UPayments | `upayments.ts` recognises `REFUND` and implements `resolveRefundReference` via a track lookup. `fetchRefundStatus` throws. Do not depend on receiving a refund notification. | Preserve reference mapping only. |

**PM-approved decision (2026-12-17)** — All deposit payouts are manual. Keep provider refund-status mapping read-only and preserve existing review handling. A refund signal cannot settle an instruction. No connector, job, schema field or UI action for outbound provider refunds. DEPOSIT-GATEWAY-REFUND (later, owner card).

## Wamd and bank transfer evidence

Read-only inspection of this branch covered TypeScript and TSX in `src/lib`, `src/app/api` and `src/components/pos`, and SQL under `drizzle`. This is a source and seed finding. No live tenant rows were inspected.

| Finding | Evidence and decision |
| --- | --- |
| Wamd absent | No matches for `wamd` or `ومض` in that scope. Introduce a deposit-only method key, checked text on the new tables and a typed tenant setting. Keep the shared sale enum unchanged. |
| Bank transfer exists | `src/lib/db/schema.ts:18–19` includes `bank_transfer` in the enum and type. See also `src/lib/validation/schemas/common.ts:337–343`, `src/lib/sales/tenders.ts:31`, `src/components/pos/POSPaymentModal.tsx:28–38`, `src/app/api/sales/[id]/payments/route.ts:668` and `src/lib/accounting/auto-post.ts`. Reuse for payouts. No additional inbound bank method requested. |
| Keyed mode support exists | `drizzle/0118_modes_of_payment_method_key.sql` maps historical bank labels and adds partial uniqueness. `src/lib/setup/create-seed-data.ts:1211` seeds a bank mode keyed `bank_transfer`. The mode schema uses a varchar key and a bank type. |
| Mapping can be missing or unsuitable | `src/app/api/accounting/setup/route.ts:110–137` leaves Bank Transfer's key undefined and may assign group 1120. `auto-post.ts` has generic fallbacks to cash or receivable. Never assume an existing usable mapping or fall back for 4.11 transfers. Bind an existing unkeyed mode only after explicit identification. |
| KNET precedent | `src/lib/accounting/knet-method.ts` normalises method strings. `modes-of-payment.ts` supplies `readBankAccountId`, `ensureKnetModeOfPayment` and the partial-index conflict pattern. Reuse bank validation, preserving operator-selected accounts and rejecting non-postable accounts. Use distinct `wamd` and `bank_transfer` keys. |
| Tenant setting | `src/app/api/tenant/route.ts` reads country and currency and gates settings writes with `manageSettings`. A dedicated nullable `tenants.salon_wamd_mobile` keeps the eligibility CHECK on the same row and the Wamd number independent of the general phone. |

## Sale return boundary

**Existing rule** — In `src/lib/sales/tenders.ts`, `computeTenderChannels` and `computeRefundableTenders` account for voids, change, credited overpayment and prior refunds. `computeReturnRefundPlan` separates the monetary part. `splitRefundByTender` constructs proportional shares. `validateRefundSplit` (lines 938–1033) rejects unknown or repeated methods, amounts over the remaining method cap (`REFUND_SPLIT_OVER_CAP`) and totals differing from the money due. `src/app/api/sales/route.ts:3924–3968` applies the same validation to explicit and computed splits.

**Decision (2026-12-17)** — Leave D3/D4 unchanged. Cancellation and no-show payouts release an unapplied advance. The collecting tender identifies the source of funds but does not constrain reception's payout method. Apply the [deposit controls](spec.md#deposit-refunds-and-sale-returns) and separate deposit writer. Do not call or relax the sale split validator for these payouts.

**Owner decision (2026-12-18)** — D3/D4 stay unchanged for the money that no deposit funded, and the 3.4 split validator still governs that share. The deposit share of a returned sale leaves the sale through the station 3.4 plan but never reaches the drawer: it goes back to the deposit through `unapply` events, one per funding receipt, and the deposit waits in `refund_due` with a request of purpose `return` for an explicit staff choice of a payout method or customer credit. A posted receipt reverses its Customer Advances account and an unposted receipt returns to the account it was collected in. The application of the deposit is reversed, not preserved, and no credit is ever automatic.

## Settlement and booking

**Decision** — Use a deposit subledger. `payments` and `refunds` serve sales. Reusing them before checkout would require an invented sale. `src/lib/accounting/auto-post.ts` accepts `creditAllocations` and `creditAmount` on sale posting. Reuse the captured advance account allocation without consuming spendable credit twice. Only an explicit credit choice increases `customers.balance` and writes `customer_credit_transactions`. The shift engine in `src/lib/pos/shift-drawer-cash.ts` has a paid-total fallback that must exclude applied advances even on a fully prepaid invoice.

**Decision** — Reuse 4.10's `service_appointments`, versioned history, staff locks and calendar. The status enum already has `no_show`, but `service_appointment_events_kind` in migration 0178 excludes it. Extend the check. Derive dashboard attention from overdue active appointments and unresolved missed deposits to avoid a second scheduler changing attendance.

## Delivery and implementation boundaries

**Decision** — Use operation-linked durable work following [1.11](../../docs/pospay/specs/platform-foundation.md). This checkout has 1.10 idempotency but no shared `outbox_events` migration or worker in `server.ts`. Plan a station-owned queue in 0181, substituting the shared implementation if it lands before schema freeze. Never run two dispatchers for one intent. Existing `notifications/{sms,email}/send.ts` wrappers log content. Add redacted logging for deposit links while retaining provider configuration, quotas, language selection and delivery evidence. WhatsApp remains a device action.

**Planning choices** — Use the sale-link lifetime as the initial maximum. The verified webhook must win before expiry. Keep external captures after closure for review. Link excess is a manual cash, Wamd or bank refund or an explicit credit. Keep cash or credit for other excess. No automatic fee or credit.
