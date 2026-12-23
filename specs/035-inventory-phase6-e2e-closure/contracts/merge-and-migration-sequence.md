# Merge and migration sequence

**Authority**. The PM owns the queue and numbers. The lead owns the scoped PR. Every transition records base SHA, candidate SHA, released decisions, affected shared files, migration disposition, verification receipts and next eligible station. A changed base invalidates stale assumptions. This document grants no write authority.

## Dependency and delivery order

Strict inventory merge order is **6.1-B → 6.2 → 6.3 → 6.4 → 6.5 → 6.6 → 6.7**. Testing independent fixtures early does not advance merge eligibility. Each row is one station or a sequence of scoped parts. NNNN is a descriptive unassigned number.

| Station | Proposed migration stem | Entry and exit proof |
| --- | --- | --- |
| 6.1-B / 018 | Reuse 0183 and 0184 | Recover all tracked and untracked dependencies. Verify A without reimplementation. Keep 018 T067 frozen, 018 T051 isolated and PM70 separate. No gate is waived by an MVP demonstration. |
| 6.2 / 025 | NNNN_stock_ledger.sql | Verify integrated 018 and close F01 review before 025 T002. Reconcile openings including zero, source references, all writers, audit and 5910 pairs. |
| 6.3 / 026 | NNNN_batches_expiry.sql | Require 018 and 025. Prove lot activation, FEFO, serial, override and aggregate consistency. |
| 6.4 / 027 | NNNN_waste_stock.sql | Require 018 and 025–026. Reconcile 5500 and physical 5910, kitchen portions and returns. |
| 6.5 / 028 | NNNN_fifo_cogs.sql | Require 018 and 025–027. Run preflight before activation, fence incompatible writers and verify boundaries, deficits and monetary corrections. |
| 6.6 / 029 | NNNN_production_service_materials.sql | Require 018, 025–028, actual 019 and dated answers closing C1/U1. Reconcile production issues, holds and disposition. |
| 6.7 / 030 | NNNN_variants_price_lists.sql | Functional prerequisites 018, 025–028 and 019, plus 006 alignment and C12/C14 decisions. Independent of 029 behavior. Queue after 6.6 for coordinated integration. |
| 6.8 / 031 | NNNN_customer_credit_tags_block.sql | Independent slot. After 031 T001 owner decisions, require Neon 1 draft ORM/SQL parity and Neon 2–4 and 6–9 candidate checks (035 T100) before requesting allocation. Follow step 1 for PM assignment of the number and predecessor, then complete steps 2–3 and sign off Neon 1 against the final snapshot and journal (035 T101). Close Neon 5 with dedicated policy delivery and generic-write refusal (035 T102). Require all nine fixes and independent review for standalone acceptance. Retest after 018, 025–028 and actual 019, then verify all consumers in Track 9. |

At baseline 0184 means `0184_uom_legacy_lines_unguarded`. Reject assumed service-charge readiness in 029/030/031. Inspect the eventual 019 migration and actual service_charge and lineKind discrimination. Exclude non-stock service lines from quantity, valuation and variant paths and prove customer totals still agree. Preserve the conditional first claim of 019 to 0185, then 032. Do not preassign either or infer a number for inventory. Retire provisional `0185_customer_credit_tags_block.sql` and `0185_snapshot.json` from future integration. Preserve their original evidence privately. Never rename a migration that has already been applied.

## Allocation protocol

1. PM serializes schema and journal ownership. Inspect the current target tail in `drizzle/meta/_journal.json` and corresponding snapshots immediately before assignment. Baseline idx 184, tag 0184_uom_legacy_lines_unguarded, when 1797671665395. Version 7 snapshot id 5b0c1f90-0190-4c3e-9a1e-a1b2c3d4e5f6 points via prevId to a29011b3-89eb-492a-b38d-9820b7f1d5b6.
2. Use exactly the next contiguous idx and matching zero-padded filename/tag. Set when strictly greater than the previous value. Produce one complete matching snapshot with fresh unique id and prevId equal to the immediate predecessor's id. Keep the established version and metadata convention. Preserve intervening station objects. Resolve collisions by regenerating the unmerged change against the new tail.
3. Compare SQL, `src/lib/db/schema.ts`, snapshot and actual isolated catalog, including columns, nullability, defaults, generated expressions, PKs, unique constraints, indexes and predicates, checks, composite FKs, grants, policies, functions and triggers. Compare semantic definitions and counts. Verify clean and upgraded fixtures, rerun-safe data movement, failure rollback and expected refusal of corrupt input.
4. Pending migrations run automatically at startup in one transaction. No transaction-level BEGIN/COMMIT, manual production SQL, standalone scripts or incompatible operations. Use deterministic additive work, check existing definitions and fail on conflicts. Keep applied history immutable and use reviewed forward correction. If incompatible writers cannot be fenced, block activation.
5. Include **Data change** in the PR for existing-data effects. List scoped tables, population, predicates, defaults, backfill algorithm, expected and observed counts, unchanged balances, legacy exceptions, rollback behavior and forward remedy. Disclose explicit absence of changes where relevant. Real cleanup or purge needs current owner approval.
6. Repeat the [verification gates](verification-review-and-qa-gates.md) at the new head. PM merges only after CI, required reviews, findings and queue dependencies clear. Ops reports read-only post-deploy evidence before claiming operational closure.
