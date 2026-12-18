# Stage 3 payments and POS — handover

Owner of the lane: payments + POS lead session. Status on 2026-12-18: code-complete.

## What shipped

### #335 — money (merged as 6652b84f), heavy tier

Spec: `specs/017-payments-stage3-money/`.

- **Terminal protection for ordinary (non-split) sales.** Card and KNET payments are protected before the terminal is charged, in the new table `pos_payment_attempts` (migration `drizzle/0180_pos_payment_attempts.sql`: tenant FKs, state CHECK, RLS ENABLE + FORCE with a tenant policy and a RESTRICTIVE `branch_scope_policy`, column-level UPDATE grant, SECURITY INVOKER guards). `POST /api/pos/payment-attempts` covers protect, terminal evidence and the manager decision.
  - `protect_payment` prices the loyalty redemption (minimum and pre-tip cap) before it accepts, so the terminal is never charged for a sale the server would refuse.
  - A manager `verified_approved` creates the sale from the request snapshot stored at protect time, with Idempotency-Key = attemptKey; the sale is recorded for the cashier. It needs `createSales` (403 otherwise). An unsellable snapshot goes back to review or compensation, so shift close always has a way out.
  - Crash after the approval commits: the same decision or the POS finish replays the sale once. Proven by PGlite tests and a real-PG double-retry test with `pg_blocking_pids` (`src/lib/pos/__tests__/pos-attempt-double-retry.pg.test.ts`).
  - The settled-attempt shortcut in `POST /api/sales` runs inside `runIdempotentWrite`, after the branch, membership and request-hash checks.
- **Loyalty.** Minimum redemption (`loyalty_programs.min_redemption_points`, 0 = none) and the pre-tip cap. Returns restore points and refund money in proportion to the goods value including exclusive tax and, on the last line, the delivery fee; rounding is cumulative, so all partial returns add up to the original exactly. Restored points use the new `loyalty_transactions` type `restore`. A full return leaves the customer balance as it was before the sale.
- **Gift cards (owner confirmed 2026-12-18).** A new gift card is bought with real money only: cash, KNET, card or bank transfer. Store credit, advances and gift-card balance get 400 `GIFT_CARD_TENDER_IS_LIABILITY` and nothing is written. Card, KNET and bank tenders post Dr bank, and a gift card sold by card no longer needs a cash account.
- **KNET.** `normalizeMethodKey` (trim incl. NBSP, lower case) in JS and the same rule in SQL; disabled modes of payment are ignored everywhere, including `ensureKnetModeOfPayment`.
- **F2 lock order.** The deadlock harness was stale, not the route. Return vs payment proves its wait on the shared sale row (`src/__tests__/deadlock/f2-*.pg.test.ts`), following `docs/pospay/LOCK_ORDER.md`.

### #342 — UI and messages (merged as 500e9935), medium tier

- KNET refused for a missing bank account shows "link a bank account to the KNET mode of payment" on every checkout path (POS sale, return, resend, terminal dialog, offline review, bill split, restaurant order drawer); the server marks the refusal with `setting: 'knet_bank_account'`.
- 403 `PROFILE_USER_MISSING` tells the user to assign the cashier to a POS register, instead of "session expired".
- Payment modal quick amounts use decimal-string money in the company currency (3 decimals for KWD), based on the remainder of the active tender; misplaced separators such as "12,50" are refused, never read as 1250.
- POS payment modal and sales Add Payment dialog are on the ui-sdk Dialog: focus inside, Escape closes, close blocked while sending, every target at least 44 px at 390/820/1024. QA browser check: PR #342 comment 7835508306 and re-check PASS.
- The sales pending count is the server total of the list's own pending filter. `usePaginatedData` gained `enabled` (default `true`).

## Open and follow-ups

- NON-SPLIT-TERMINAL-PROTECTION: closed, shipped in #335. SALE-VOID-STOCK-LOOP-ORDER: done in #350 (the void locks `items` FOR KEY SHARE, then `warehouse_stock`, in id order before any insert).
- Open P3s: SALE-TOTAL-MISMATCH-CODE; PG-HARNESS-HEAD-SNAPSHOT (`setupDatabase` in `src/lib/appointments/booking/test-support/postgres.ts` needs `drizzle/meta/<head>_snapshot.json`, and 0180 has none).
- **PURCHASE-PAY-AT-CREATE**: skipped in #335 (backlog feature, PM decision).
- **Pending Payments card** on the sales dashboard counts today's pending sales only (`/api/sales/dashboard-stats`); left as is, different concept from the list count. Ticket if the owner wants all pending.
- **Journal tag**: migration 0180 sits at journal idx 180 with tag `0180_pos_payment_attempts`; numbering 0000–0180 has the known gap warning only.
- **Local tooling**: the content security policy has no dev `'unsafe-eval'`, so `next dev --webpack` does not hydrate without a browser CSP bypass, and Turbopack refuses a `node_modules` junction. Use QA's seeded local stack for browser checks.
- **Implementer note**: Codex sol refused large briefs in this lane on 2026-12-18 (zero tool calls); MiniMax M4 via mcode implemented the rest, Carbon reviewed.
