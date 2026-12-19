# Verdict — REWORK

**Stage 3, heavy tier.** Reviewed POSPAY_NEW at `f4b5cf0560640849ce71cccf063b2d61bc187d65` and the 6.1 dependency at `51fc437c3078e8750fc9409739e5cecf36cfe59b`.

The core ledger design is sound. Implementation should wait for resolution of the conflicting accounting contracts, incomplete reversal model, and lock-order gaps.

## Mandatory GL account verification

The real chart contains the following shared defaults across all business types.

| Account | Existing classification | Existing mapping |
|---|---|---|
| `1140 Inventory / Stock` | `asset/stock`, system leaf | `defaultStockAccountId` |
| `5000 Expenses` | `expense/expense_account`, non-system group | — |
| `5100 Cost of Goods Sold` | `expense/cost_of_goods_sold`, system leaf | `defaultCOGSAccountId` |
| `5500 Stock Adjustment` | `expense/expense_account`, system leaf | `defaultStockAdjustmentAccountId` |
| `5900 Round Off` | `expense/round_off`, system leaf | `defaultRoundOffAccountId` |
| `5910 Stock rounding differences` | **Absent** | **Absent** |

Verified in `src/lib/accounting/default-coa.ts:26-47,76-92,101-103,260-283` and `src/lib/db/schema.ts:7341-7369`.

**Current resolution behaviour**

- Both seed paths map account numbers to UUIDs through `SYSTEM_ACCOUNT_DEFAULTS`. The onboarding seed also accepts overrides.
- `auto-post.ts:53-85` reads tenant settings directly. `defaultRoundOffAccountId` is loaded but has no posting consumer in that module.
- Purchase posting falls back from Stock to COGS at `auto-post.ts:1111-1113`. Stock adjustments require Stock and Stock Adjustment at `:1496-1504`. Transfers require Stock at `:1772-1775`.
- Delivery revenue has an explicit, purpose-specific number lookup at `auto-post.ts:425-437`. There is no generic GL fallback mechanism for rounding accounts.
- Account numbers have a **non-unique** index in `schema.ts:7293`. The existing composite unique key covers `(tenant_id,id)`.

**The `5900` fallback exists in the separate 6.1 specification.** The current 6.2 specification expressly prohibits it.

| Contract | 6.1 dependency | 6.2 current plan |
|---|---|---|
| Setting | `defaultStockRoundingDifferencesAccountId` | `defaultStockRoundingAccountId` |
| Unset mapping | Mapped general Round Off, normally `5900` | Unique valid system `5910` |
| Missing account | `400 GL_ACCOUNTS_MISSING` | `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` |

Sources are `018/spec.md:1920,1937`, `018/plan.md:1011`, `025/spec.md:1401-1409` and `025/plan.md:491-495`.

**Recommendation:** retain 6.2's dedicated account design, reconcile the 6.1 handoff explicitly, and remove the conflicting acceptance case. Never silently substitute `5900`, `5500` or COGS. The owner selected residual posting. The account mechanics remain technical decisions under `025/spec.md:60`.

## Findings

Paths below use `025/` for `specs/025-stock-ledger/`, `018/` for the dependency specification, `api/` for `src/app/api/`, and `lib/` for `src/lib/`.

| ID | Severity | File:line | Finding | Required fix |
|---|---|---|---|---|
| F01 | **Blocker** | `018/plan.md:1011-1013`, `025/plan.md:379-381,491-495` | Conflicting mapping name, fallback and refusal contract. Both documents claim Q7 is resolved. | Establish one canonical contract across both stations before T002. Update acceptance cases and migration naming. |
| F02 | **Blocker** | `018/spec.md:1922-1937`, `025/plan.md:486-489`, `api/sales/route.ts:4997-5002`, `lib/accounting/auto-post.ts:918-933` | 6.1 requires a full-carton sale to debit COGS `10.000` and rounding `0.008`. Existing sales calculate COGS from stored cost, giving `10.008`. Adding another `0.008` stock credit would overstate the issue. 6.2's stored-cost rule instead produces zero difference. | Specify the authoritative issue basis and ordinary voucher amount together. Test receipt, full sale, `1+23` partial sales, return and final inventory GL balance end to end. Resolve the accounting behaviour without introducing FIFO. |
| F03 | **Blocker** | `025/plan.md:488-489,680-683`, `lib/db/schema.ts:5053-5067,5229-5241`, `api/purchase-orders/[id]/create-invoice/route.ts:180-207,275-279` | W13 constructs `purchaseOrderItemId`, but the current `purchase_items` schema has no such column. Invoice-only stock and prior GRN stock cannot reliably be attributed across repeated SKU lines. | Require durable tenant-scoped PO-line, invoice-line, receipt-line and movement associations. Define allocation for mixed posted/unposted receipts and invoice-only quantities. Verify the integrated 6.1 schema supplies these links. |
| F04 | **Blocker** | `025/plan.md:685-704`, `api/purchases/[id]/return/route.ts:354-405,433-475`, `api/purchases/[id]/route.ts:1099-1124,1165-1176` | Supplier returns are themselves unpaid `pending` purchase records with negative totals and outgoing movements. Existing deletion eligibility includes them. The proposed deletion algorithm handles incoming receipts only. | Define cancellation/deletion of a supplier return as compensation of its outgoing movement, including restoration of supplier and original rounding allocations. Test partial return, return deletion and subsequent original invoice deletion. |
| F05 | **High** | `lib/setup/create-seed-data.ts:1124-1167`, `api/accounting/setup/route.ts:31-76`, `drizzle/0130_gcc_currency_timezone_defaults.sql:33` | Onboarding deletes and recreates the chart on retry. Accounting setup skips populated charts, uses unqualified counts/deletes and omits currency, whose database default is KWD. Merely adding `5910` to the template cannot satisfy rerun and non-KWD acceptance. | Explicitly scope queries and deletes, supply company currency, validate overrides and preserve existing mappings. Use additive backfill for existing charts. Test SAR/AED charts, retries and collisions. |
| F06 | **High** | `025/plan.md:491-493`, `lib/accounting/gl.ts:149-161,418-438`, `api/accounting/settings/route.ts:54-55,108-109` | Locked GL rows omit currency, account number, parent and system identity. The planned locked validation cannot verify those fields. Settings also strip explicit nulls except delivery revenue. | Extend locked account projections and typed checks. Support explicit null clearing. Validate the effective stock, general rounding and dedicated rounding mappings together. Reject conflicting selections from either setting. |
| F07 | **High** | `025/tasks.md:121`, `lib/accounting/gl.ts:266-272,294-296,490-492`, `api/stock-transfers/[id]/route.ts:888,1070,1096` | GL plans are keyed by transaction-handle identity. Transfer loss posts through nested `tx`, while transfer posting uses outer `db`. Existing auto-post helpers also discover accounts internally. Declaring a union through one handle cannot cover these paths automatically. | Add concrete voucher-preparation tasks for ordinary auto-post helpers. Use one transaction handle for preparation and posting. Declare every fiscal year and account before the first GL write. Test concurrent closure and multi-voucher transfers. |
| F08 | **High** | `api/purchases/[id]/route.ts:259-269,655-666,1114-1124`, `api/purchases/[id]/return/route.ts:354,421,457`, `api/purchase-receipts/[id]/route.ts:159,198,281` | Purchase operations acquire supplier and stock locks in opposite orders. W14 takes a shared PO lock before subsequently updating the PO. Concurrent receipt cancellations can encounter lock upgrades. | Document purchase-specific parent, supplier, counter, stock and storage ordering. Acquire required PO write locks upfront. Race separate returns/cancellations sharing a supplier or PO. |
| F09 | **High** | `api/stock-transfers/[id]/route.ts:514-526,595-603,716-724,1188-1202`, `lib/pos/split-terminal.ts:108`, `lib/pos/split-issuance.ts:247-278` | W05 approval/release still needs explicit full-set reservation locking. Shipping checks status before locking and later updates by ID alone. The inventory omits the terminal reservation-check caller, which interleaves item and stock locks. | Include all W05 transitions and `partReservationIssue` callers in T003/T035. Claim shipment under lock before stock changes. Add ship-versus-cancel, duplicate shipment and opposing reservation races. |
| F10 | **High** | `api/sales/route.ts:2176-2210`, `lib/sales/sale-finalisation.ts:165-179`, `lib/sales/stock-reservations.ts:33-37,106-126` | The early sale check rejects shortages before the proposed authority resolution. Non-serial availability excludes materialized `reservedStock` from its calculation. The reservation snapshot contains work orders, estimates and holds. | Align preliminary and locked checks. Define reservation-source composition and ownership without double subtraction. Test ordinary sales against sales-order and transfer reservations, plus verified register authority. |
| F11 | **High** | `api/sales-orders/[id]/route.ts:267-330,388-424`, `lib/validation/schemas/sales.ts:339-353` | A single draft update can change warehouse/items and confirm. Existing reservation logic operates on the old warehouse and lines. A later shortage can also return an error after earlier reservation writes. | Prepare the effective final order, validate all lines before mutation and ensure failures roll back. Test edit-plus-confirm and failure on the last line. |
| F12 | **High** | `025/plan.md:336,383-398`, `drizzle/0073_rls_app_role.sql:20-24`, `drizzle/0138_tenant_login_and_app_user_grants.sql:96-99` | Pair validation covers GL inserts only. Existing broad privileges allow GL updates/deletes, so a committed rounding pair can lose or change a leg without revalidation. | Protect existing `stock_rounding` rows against ordinary updates, deletion and voucher reclassification. Preserve legitimate privileged erasure. Test post-commit mutations independently. |
| F13 | **High** | `025/tasks.md:88`, `lib/billing/delete-tenant.ts:118-143,266,402`, `api/account/companies/route.ts:779-842` | W20 omits the live company-deletion route. The explicit deletion helper removes receipt lines before movements, conflicting with the proposed receipt-line FK. | Cover both privileged erasure paths. Specify dependency-safe ordering for evidence, movements, receipts and GL references. Extend the existing FK-coverage tests without broadening deletion authority. |
| F14 | **High** | `025/tasks.md:116,186-187`, `lib/import-export/import-utils.ts:389-395`, `lib/import-export/run-import-job.ts:395-427`, `api/layaways/[id]/complete/route.ts:80-89` | T034 misses independent parsing boundaries. Imports convert decimals through `parseFloat`. Layaway completion parses and strips its own body. Batch import catches failed inserts without an explicit savepoint. | Preserve exact quantity text through import validation. Apply protected-field checks before stripping on every parser. Preallocate opening IDs and use savepoints or transaction-wide rollback for failed imports. |
| F15 | **High** | `025/tasks.md:212-215`, `lib/audit/accounting-audit.ts:403-418`, `lib/db/schema.ts:1949-1975` | Accounting audit queries nonexistent `items.inventory_account_id` and expects `stock_movement` vouchers. This can fail the entire accounting module and misclassify valid zero-difference movements. | Replace that check explicitly. Validate Q7 only where required, using tenant and movement identity, exact legs and signed amount. Run the complete accounting audit against migrated PGlite. |
| F16 | **High** | `lib/audit/runner.ts:103-130,153`, `lib/websocket/server.ts:953`, `api/ai/alerts/route.ts:25-73`, `api/audit/route.ts:48-99` | Audit progress is broadcast tenant-wide. Audit findings also enter generic AI alerts. Protecting only the two audit HTTP routes leaves alternate disclosure paths and inconsistent counts. | Restrict progress delivery to authorized company scope. Apply equivalent permission and tenant checks to stored findings and alternate readers. Persist complete counts independently of displayed alert rows. |
| F17 | **Medium** | `018/spec.md:143,370-371,408`, `025/spec.md:98,520,590`, `025/plan.md:449-450` | The same unrepresentable conversion receives two different refusal codes. Per-line validation could reject two `0.0025 kg` ingredient contributions that 6.1 requires to aggregate successfully. | Define conversion-error precedence and the aggregation boundary. Preserve legitimate independent document lines while aggregating eligible ingredient contributions before precision validation. |
| F18 | **Medium** | `025/plan.md:760`, `lib/ai/chat-tools.ts:317-341`, `lib/workspace/metrics.ts:844`, `api/warehouses/[id]/stock/route.ts:265-271,320-323,371` | Reader inventory misses AI movement totals, workspace movement-existence checks and whole-row stock responses affected by the new bigint field. | Exclude openings from operational summaries, scope existence checks explicitly, and serialize bigint positions as strings or omit them from unrelated responses. Add reader regressions. |

## Scope and test disposition

- **Paths:** The named existing W01–W20 writer files are present. `specs/018-units-of-measure/spec.md` is absent from this checkout and present on the separate dependency branch, consistent with pending integration.
- **Keep in scope:** Q7 mapping and posting, receipt attribution, immutable compensation, reconciliation and essential lock corrections.
- **Avoid expansion:** FIFO, new negative-stock entitlements, general accounting redesign, unrelated dashboard redesign and wholesale chart reseeding.
- **Additional migration tests:** Run the actual cumulative migration chain, including `0138` and `0179`, with non-KWD charts, populated custom mappings, duplicate account numbers, previously posted GL entries and both erasure paths.

**Gate recommendation:** Keep T001 open. Resolve F01–F04 before integration, incorporate the remaining required changes into the task inventory, then repeat `/speckit-analyze`.

Read-only review completed. No files edited. No tests, migrations or implementation gates executed.
