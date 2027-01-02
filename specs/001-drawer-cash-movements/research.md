# Station 3.5 research and decisions

**Baseline** `81a84728` on `drawer-cash-3-5`, 2026-12-12. Local evidence only. Product decisions follow [Q1–Q7](spec.md#clarifications). The [constitution](../../.specify/memory/constitution.md) and the [Shifts & cash scope](../../docs/pospay/MULTITENANT_POS_SPEC.md) require open-shift custody, reconciliation, Z and ledger posting.

## 1. What already represents a handover?

**Evidence.** A case-sensitive search of `src` for `cash_in`, `cashMovement`, `pos_cash`, `payIn`, `cash_out`, `pettyCash` and `safeDrop` returned no matching implementation. A broader search found drawer text, a petty cash test label and Z terminology. The opening balances and closing reconciliation in `src/lib/db/schema.ts` represent counts. Sales payments, refunds and commission payouts have other owners.

**Decision.** Give each physical handover its own immutable record. Keep gross flows by original kind and show compensating movements separately. A net of zero still represents activity.

**Rationale and alternatives.** Inserting a tender changes sales attribution. Editing float destroys the opening count. A single running total cannot identify an actor, reproduce a previous close or distinguish retries from identical legitimate drops.

## 2. What constitutes cash in this shift?

**Evidence.** [F3](../../docs/pospay/specs/f3-shift-expected-cash.md) defines kept money, including change, customer credit and legacy header handling. [Station 3.4](../../docs/pospay/specs/station-3.4-split-payment.md) and `resolveReconciledMethods` extend the older opening-only method list to include eligible activity. `src/lib/pos/open-shift.ts` can return a successful null shift for a first-use branch. This outcome cannot identify a drawer.

The requested `docs/pospay/specs/station-qa-shift-prefill.md` is absent at this HEAD. Read from the local `pospay/pay-shift-prefill` ref at `0858bffa`, PR #139 (station-qa-shift-prefill). Its dated owner decisions A and B override the earlier draft paragraph on later collection. The ref also changes the shared drawer reader, detail and close. This is integration evidence, with no assumption of merge.

**Decision.** Require the named open shift and matching register. Apply movement totals once after F3 computes trade. Preserve payment-level attribution to the collecting shift and legacy null fallback. Keep refunds on the current returning shift and preserve the pending return exclusion. Reconcile cash on any movement including a net-zero pair.

**Rationale and alternatives.** A cash collection is already a payment. Treating it as a pay-in duplicates it. On this HEAD, opening detail calls `computeShiftKeptByMethod` separately and close reconstructs expected from opening and kept. Updating only `expectedCash` would fix refund capacity while leaving the counted figure wrong. Integrate against the shared reader in the prefill work and keep its closing cutoff.

## 3. How should a close remain reproducible?

**Evidence.** The close route locks the opening row before counting. The opening PUT checks sales before cancellation. The closing PUT in `src/app/api/pos-closing-entries/[id]/route.ts` currently catches a variance reversal error and deletes reconciliation rows. The closing GET already reads reconciliation directly to avoid numeric precision loss. No dedicated Z screen was identified.

**Decision.** Serialise movement, reversal, refund, close and cancellation on the same opening row. Number movements consecutively inside the lock. Save the highest included sequence at close, retain the associated reconciliation for new closes and read by closing ID. Recheck a stale preview even when later movements net to zero. Fail the whole reopen when an existing variance voucher cannot be reversed.

**Rationale and alternatives.** Time alone cannot distinguish equal timestamps or transaction start order. A sequence cutoff plus immutable rows provides the exact included list without a second movement copy. Recomputing Z from today's sales would also pick up later collections. Leave already missing historical evidence unavailable.

## 4. Which accounting rules can be reused?

**Evidence.** In `src/lib/accounting/auto-post.ts`, cash tender resolution can prefer a mode account while `postPosShiftVarianceToGL` uses the default cash account and can skip posting. `validate-config.ts` allows disabled auto-posting. The voucher index on `gl_entries` is not unique. `src/lib/accounting/gl.ts` validates and persists double entries but accepts numeric legs and uses number conversions during posting and reversal.

**Decision.** Q5 B samples `accounting_settings.auto_post_sales` once for each new movement under the opening lock. The existing settings reader returns null when no row exists. Treat absence as OFF and abort on a failed read. OFF still counts the immutable movement in expected cash. Skip all GL dependencies. ON requires the effective cash account to match the closing default, the applicable counter-account, an open period and one balanced voucher immediately in the same transaction. A skipped or missing journal aborts all writes. Keep exact text through debit, credit, account balance, variance and cancellation.

**Reversals.** Apply the switch anew. ON swaps verified original legs when the original posted, or inverts current mappings for a deliberately drawer-only original. OFF affects only the drawer. A change of mode can leave exactly one journal across the pair. Preserve both mode snapshots to explain that result. Never repair it by posting at close or replay.

**Rationale and alternatives.** Blocking handovers would exclude tenants without accounting. A handover completes in one step, with no outstanding lifecycle stage to balance. A separate switch or deferred job would complicate reconciliation. Q5 B's narrow deviation from Principle II is recorded in [Complexity Tracking](plan.md#complexity-tracking). Q2–Q4 keep account selection with finance and separate transfer clearing, minor expense and safe custody.

## 5. Which client and money boundaries need attention?

**Evidence.** The tenant POS mounts `ProductGrid`, `ShiftStatus` and `ShiftCloseModal`. The legacy dashboard POS fetches the current shift. The reconciliation controls and opening/closing responses have numeric paths. `src/lib/money/currencies.ts` defines three minor digits for KWD, BHD and OMR and two for SAR, AED and QAR.

**Decision.** Use the existing shift actions and a shared exact-text contract. Always return three places on new money fields. Validate user precision in the company currency before zero-padding. For a two-place currency, strip a redundant third zero from canonical stored text before strict input parsing. Reject a nonzero third digit. Format without a floating-point round trip. Keep legacy response fields for existing consumers.

**Rationale and alternatives.** Silent rounding loses the cashier's intent. Feeding exact values through a numeric field and formatting them back to three places can change a fil. A separate storefront or reporting engine would duplicate shift and permission logic.

## 6. Who can move and approve cash?

**Evidence.** In `src/lib/auth/roles.ts`, `createSales` includes roles outside Q1 and `managePOS` includes cashiers. The accounting settings route can create a settings row and the schema defaults automatic sales posting to true on insertion.

**Decision.** Require `recordDrawerCash` alongside sales rights. Store `tenants.drawer_cash_approval_limit` independently of accounting so changing the limit cannot enable GL. Option A defaults to 0.000. Only a cashier or POS user making an original pay-out or safe drop strictly above the current limit needs a distinct, active, scoped manager or owner with `managePOS` to authenticate at confirmation. A manager or owner can record alone. Reject explicit self-approval. Snapshot the recorder role with the movement and audit the actor, applicable limit, approver ID and server approval time atomically. Both approval fields stay null for exempt movements. Reject absent or invalid approval with `DRAWER_APPROVAL_REQUIRED` in [both languages](contracts/drawer-cash.md#ui-and-print).

**Rationale.** A permission check alone would allow self-approval. Inline confirmation avoids pending cash, expiry rules and a second shift transition. Q6 already requires a supervisor for reversals. Q7 preserves saved figures by starting with new handovers only.
