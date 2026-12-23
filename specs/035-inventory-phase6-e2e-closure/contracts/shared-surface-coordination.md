# Shared-surface coordination

Maintain one inventory writer. The PM records writer, base, paths, intended behavior, consumer tests, head and release for each handoff. A consumer supplies expected behavior and failing cases while the assigned writer edits. Stop on unowned drift and reconcile intent against current main before transferring ownership. Never resolve by wholesale replacement. Re-run both consumers on the resulting diff.

## Shared authorities

| Surface | Writer and release condition |
| --- | --- |
| `src/lib/db/schema.ts`, `drizzle/meta/_journal.json`, numbered SQL and snapshot | PM-assigned migration writer only. Require current tail, complete parity and [sequence contract](merge-and-migration-sequence.md). |
| `src/lib/billing/delete-tenant.ts`, `src/app/api/account/companies/route.ts` | Schema writer integrates child-first erasure and verifies both privileged paths for two tenants. Include generated FKs and retention guards. |
| `src/lib/branches/scope-coverage.ts`, `src/lib/storage/table-modules.ts` | Same writer adds classifications and storage mapping with one matching trigger per tracked relation. Prove authorized and refused scopes. |
| `docs/pospay/LOCK_ORDER.md` | Integration lead reconciles the complete lock graph, including implicit FK, advisory, storage-trigger, accounting, period and fiscal-year locks. Verify deterministic key order, absent keys and post-lock rechecks before release. |
| `src/lib/sales/stock-reservations.ts`, `src/lib/inventory/available-serial-stock.ts`, `src/lib/inventory/serial-numbers.ts` | 018 owns unified availability until 025 integration. Later stations add qualified demand once. Test owner totals, repeated lines, serial location and cancellation. |
| `src/lib/customers/credit-limit.ts`, `src/lib/pos/offline/credit-server.ts` | 031 owns exposure and notice evidence with 006. Revalidate customer, device, branch and source under lock. |
| `src/lib/reports/inventory.ts` | Ledger writer integrates visibility and original costs, then hands off to lot, waste and FIFO writers. Reconcile export against visible records. |

The restaurant lead remains sole writer of `src/app/api/sales/route.ts`. Inventory, pricing and customer leads supply contracts and failure cases. Validate the live order in the lock guide. In its stock segment, take namespace keys, sorted items, sorted vocabulary and mappings, stock by item and warehouse, then serials. The first tracked insert or delete can lock tenant_usage. Keep that after stock and before ledger locks. Include fiscal-year checks before account locks and verify each new station's additional ordering under contention.

## Seven direct 018/031 overlaps

| Exact path | Integration responsibility |
| --- | --- |
| `src/__tests__/branch-writers-ratchet.test.ts` | Lead retains both writer inventories and refuses unexplained exceptions. |
| `src/app/api/import/preview/route.ts` | Import writer preserves unit validation and rejects policy fields in both preview and execute. |
| `src/app/api/sales-orders/[id]/create-invoice/route.ts` | 018 integrates source fulfilment. 031 adds credit substitution. Accounting verifies posting and inverse on the same invoice. |
| `src/app/api/work-orders/[id]/invoice/route.ts` | Workshop writer combines part availability, invoice authority and credit recheck. Authenticate once. |
| `src/lib/branches/scope-coverage.ts` | Schema writer classifies both surfaces without widening company-only access. |
| `src/lib/import-export/entity-config.ts` | Import writer preserves unit mappings and excludes policy mutation. |
| `src/lib/validation/schemas/sales.ts` | Validation writer composes accepted quantity, source binding and customer request checks. |

## Nine lay-cash intersections

Preserve existing tax, deposit, advance and post-if-enabled protections. Treat the obsolete 0160/0161 as historical evidence only. The named writer must compare the specific behavior below against current main and the recovered 018 change.

| Path | Owner and proof |
| --- | --- |
| `src/app/api/layaways/route.ts` | Layaway writer verifies snapshot before completion, deposit, tax and totals. |
| `src/lib/validation/schemas/layaways.ts` | Validation writer retains accepted terms and unit precision. |
| `src/app/api/layaways/[id]/route.ts` | Layaway writer verifies edit, cancellation and refund rights. |
| `src/app/api/layaways/[id]/complete/route.ts` | Layaway writer verifies retained factor, cost and one settlement. |
| `src/app/api/sales/[id]/route.ts` | Sales writer verifies reversal, return idempotency and tender caps. |
| `src/__tests__/branch-writers-ratchet.test.ts` | Lead reconciles writer expectations without weakening guards. |
| `src/lib/accounting/auto-post.ts` | Accounting writer verifies posting policy, advances and exact tax. |
| `src/lib/setup/create-seed-data.ts` | Setup writer checks seeded mappings without destructive reseed. |
| `src/lib/validation/helpers.ts` | Validation writer preserves normalized errors and scoped references. |

## Purchase and receivable handoffs

- Purchase writer protects #400 (122) and #401 (178). Compare purchasePaymentState against current direct payments, pending unreconcile and `src/lib/accounting/payment-entry.ts` submit, cancel and reconcile behavior. Trace UI, print and report differences to concrete cases. Coordinate `src/lib/validation/schemas/purchases.ts` and `src/lib/accounting/auto-post.ts` with 018. Discard superseded intent only after comparison. Preserve #402 (179) on returns.
- PM70 belongs to accounting/payments. Trace `src/app/api/sales-orders/[id]/create-invoice/route.ts` into `src/lib/accounting/post-if-enabled.ts`, `src/lib/accounting/auto-post.ts`, `src/lib/accounting/gl.ts` and the void path. Establish the missing original posting before evaluating reversal. Require exactly one enabled posting and one inverse, at most one original in every mode. Avoid introducing a duplicate direct call. Keep physical and receivables assertions in separate fixtures as specified in [research](../research.md).
- Only 025 changes `src/lib/accounting/default-coa.ts` for 5910. 027 uses the existing 5500 mapping. 028 keeps monetary corrections separate. Recheck the complete account set before the first ledger write.
- Do not edit a ratchet merely to hide a new writer. Verify `src/__tests__/branch-writers-ratchet.test.ts`, `src/__tests__/branch-scope-ratchet.test.ts`, `src/__tests__/company-only-ratchet.test.ts` and `src/__tests__/invoice-writers-ratchet.test.ts` against actual route access, two-tenant refusal and authorized success. Review the integration diff after each shared handoff.
