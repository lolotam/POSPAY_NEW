# 016 — Payments stage 3 money closure

Owner of the station: payments lead. Tier: heavy. Brief: PM 2026-12-18.

## Scope

### A. NON-SPLIT-TERMINAL-PROTECTION
A normal (non-split) POS card or KNET sale that the server refuses after the terminal approved the
charge has only client-side attempt recovery today. The split-bill parts already have a server-side
protected attempt (`src/lib/pos/split-terminal.ts`: `protect_payment` → `record_terminal_evidence`
→ `resolve_terminal_payment`).

- FR-A1: New table `pos_payment_attempts` (migration 0181; renumber on rebase, journal contiguous):
  tenant_id, branch_id, id, attempt_key (unique per tenant), actor, terms jsonb, amount, currency,
  state, results jsonb, sale_id nullable, resolved_by, resolved_at, version, created_at, updated_at.
  Composite tenant keys (tenant_id, id) and (tenant_id, sale_id) → sales. RLS ENABLE + FORCE on the
  app.tenant_id policy. app_user: SELECT, INSERT, and column-limited UPDATE (state, results, sale_id,
  resolved_by, resolved_at, updated_at, version) only. No SECURITY DEFINER.
- FR-A2: An INVOKER BEFORE UPDATE trigger refuses illegal state transitions (negative test).
- FR-A3: The state machine, evidence and resolve logic of `split-terminal.ts` is reused over the new
  row (extract shared core; no second rule set). Before the terminal is charged, the POS protects the
  attempt; a refused-after-approval sale keeps it open; a manager resolves it.
- FR-A4: Same attempt key never records or charges twice.
- FR-A5: Shift close shows open attempts as it does for split parts.
- FR-A6: Lock order per PR #332 LOCK_ORDER; the attempt row is locked before the sale row.
  split parts.

### B. LOYALTY-ORDINARY-D2 (owner card 2026-12-16, option B)
- FR-B1: A redemption below the program's stored `min_redemption_points` is refused (default 100;
  a stored 0 means no minimum). Redeeming 0 points means no redemption.
- FR-B2: Points whose value exceeds the pre-tip amount are refused (400, one error code). The split
  path changes from clamp to the same refusal (owner D2 = B: split follows the ordinary path).
- FR-B3: Rounding of the points value stays floor (R2).
- FR-B4: Bill split inherits the same rules through the same helper (`priceRedemption`).

### C. F2-PG-TIMEOUT
- FR-C1: Reproduce `f2-payment-overpayment-order.pg.test` against a throwaway PG18.
- FR-C2: If it reproduces, find the lock cycle and make every path in it follow the global order of
  PR #332 (shift row → feature advisory → work_order → sale → users → customers).
- FR-C3: Add a real-PG test that runs the two paths concurrently and finishes without 57014/40P01.

### D. R36b leftovers
- FR-D1: One shared helper normalises a payment method key (trim + lower case); every KNET
  comparison uses it (modes of payment, refusal helper, posting).
- FR-D2: Payment-entry submit (`accounting/payment-entries/[id]/submit`) refuses a KNET entry whose
  resolved account is not a bank account (R36 refusal code).
- FR-D3: `resolveTenderAccount` / `resolveRefundAccount` match KNET through the helper in both sale
  tender and return/refund tender paths; KNET never falls to cash.
- FR-D4: Supplier KNET payment (`purchases/[id]/payments`) no longer requires a cash account; it posts
  bank-only.
- FR-D5: Gift-card sale through the unified payments path refuses a tender account equal to the
  gift-card liability account (no Dr = Cr posting).
- FR-D6: The two weak R36 tests ("cash payment without a cash account", "payout to another tenant")
  are rewritten so they fail without the fix.
- FR-D7: Commission custom method keys are trimmed (via the helper).
Each item is verified on main first; already-fixed items are reported, not redone.
- FR-D8 (PM 2026-12-18, behaviour change): a gift card sold or reloaded by card or bank_transfer posts
  Dr the method's mapped bank account, Cr gift-card liability; 400 when the payment account equals the
  liability account. Called out in the PR body.

### E. R2-REDEEM-RETURN (owner card 2026-12-18, option A)
- FR-E1: A full return restores the redeemed points, reverses the earned points, and refunds only
  money actually received.
- FR-E2: A partial return restores redeemed points in proportion to the returned value, floored.
- FR-E3: When reversing earned points would make the balance negative (points spent elsewhere), the
  existing reversal rule applies; the test states the outcome.

### Out of scope
PURCHASE-PAY-AT-CREATE (backlog feature, PM 2026-12-18).

## Acceptance
Real-PG tests (`*.pg.test.ts`, throwaway PG18) plus PGlite tests, each with negatives:
refused-after-approval attempt survives and resolves; duplicate attempt key; min redemption 99
refused / 100 accepted; cap at pre-tip; split inherits; concurrent F2 paths finish; KNET upper case
refused to a cash account; manual entry KNET → cash refused.
