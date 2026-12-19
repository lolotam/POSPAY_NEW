## Verdict — REWORK

**Stage 3 · Heavy tier · Station 6.1 · `018-units-of-measure`**

Reviewed against HEAD `51fc437c3078e8750fc9409739e5cecf36cfe59b`. The difference from the plan’s inspected revision is confined to specification documents.

The owner’s Q1–Q7 decisions are correctly recorded. Implementation should wait for the following technical corrections.

## Mandatory GL account verification

| Area | Actual implementation |
|---|---|
| `5000 Expenses` | Exists as the common expense group in `src/lib/accounting/default-coa.ts:76`. |
| `5900 Round Off` | Exists as a system expense leaf with account type `round_off` at `default-coa.ts:92`. Shared across business types. |
| `5910 Stock rounding differences` | **Does not exist** in the chart seed or current posting implementation. |
| Default mapping | `SYSTEM_ACCOUNT_DEFAULTS.defaultRoundOffAccountId = '5900'` at `default-coa.ts:270`. |
| Tenant provisioning | `src/lib/setup/create-seed-data.ts:1160–1176` translates configured account numbers into UUIDs and supports overrides. `src/app/api/accounting/setup/route.ts:90–106` performs equivalent default mapping. |
| Existing tenants | Accounting setup skips already populated charts at `accounting/setup/route.ts:44–50`. Changing the seed alone will not provision existing tenants. |
| Accounting settings | `src/lib/db/schema.ts:7353` contains nullable `defaultRoundOffAccountId` with a single-column account FK. No `defaultStockRoundingDifferencesAccountId` exists. |
| Posting | `src/lib/accounting/auto-post.ts:53–82` loads `defaultRoundOffAccountId`. No posting helper currently consumes that mapping for stock rounding. |
| Existing fallback precedent | Delivery revenue resolves explicit mapping, then tenant-scoped active income leaves `4130` or `4300`, then default income at `auto-post.ts:423–437`. Purchase posting uses configured Stock or COGS at `:1112`. Neither establishes a generic account-number fallback. |
| Account-number uniqueness | `schema.ts:7293–7294` defines a non-unique tenant/account-number index and a unique tenant/account-ID constraint. An account number alone cannot establish identity. |

**Required change to the 6.2 handoff**

Keep Q7-B posting outside 6.1, as agreed. Expand `plan.md:1009–1013` and `tasks.md:838–847` to specify:

- Add the `5910` system expense leaf and `SYSTEM_ACCOUNT_DEFAULTS` mapping for newly provisioned charts.
- Add the nullable tenant setting with a composite tenant/account FK, following `drizzle/0179_restaurant_delivery_split.sql:1–6`. Include settings validation, API, UI, audit and accounting configuration.
- Preserve existing tenant mappings. Define collision-safe provisioning for existing charts without rerunning destructive setup.
- Resolve `defaultStockRoundingDifferencesAccountId` first. Only when unset, resolve the tenant’s mapped `defaultRoundOffAccountId`, which may point to a custom account instead of `5900`.
- Validate tenant ownership, active status, expense classification and posting-leaf eligibility. Reject invalid explicit mappings and unusable required fallbacks with `400 GL_ACCOUNTS_MISSING`.
- Include both posting accounts in the GL lock declaration before the first ledger write. Preserve Q7-B independently of `autoPostSales` and `autoPostPurchases`.

No new GL mapping or journal implementation belongs in station 6.1.

## Findings

Paths below are repository-relative. `plan.md`, `spec.md` and `tasks.md` refer to `specs/018-units-of-measure/`.

| ID | Severity | File:line | Finding | Required fix |
|---|---|---|---|---|
| H01 | High | `plan.md:457–469,1031,1431` · `src/lib/db/schema.ts:2746–2776` · `src/app/api/sales/route.ts:3460–3461,4997–5002` | Ordinary sale lines have no historical COGS snapshot. Returns currently obtain the item’s current cost. The proposed conversion snapshot cannot reproduce original cost after a subsequent purchase changes valuation. | Persist original line COGS and actual returned cost allocations. Use them for reversals, historical reporting and remaining entitlement. Test a cost change between sale and partial return. |
| H02 | High | `plan.md:503–507` · `src/lib/pos/restaurant-bill-split-apply.ts:63` · `src/lib/pos/restaurant-bill-split.ts:116–137` | Split cost currently derives from commercial quantity and distributes by commercial weights. Q4 permits equal monetary shares owning unequal physical quantities. Preserving the existing cost allocation produces incorrect per-bill COGS. | Allocate inventory cost using physical ownership independently of commercial shares. Test two versus three pieces, equal revenue, unequal COGS, partial refund and reissue. |
| H03 | High | `tasks.md:303–305` · `src/app/api/restaurant-orders/[id]/route.ts:1270–1287,1324–1410,1517–1531` | Ordinary restaurant settlement independently calculates COGS, inserts sales and deducts stock. Its ingredient error handler swallows most failures. T126 explicitly assigns the complete lock integration only to `sales/route.ts`. | Assign this second settlement writer explicitly. Preplan inventory before inserts, use physical quantities and propagate conversion or deduction failures through transactional rollback. |
| H04 | High | `plan.md:1752` · `src/app/api/sales/[id]/route.ts:1353–1377,1422` · `src/lib/pos/restaurant-bill-void-split.ts:72–75,133` | Split void performs GL reversals before locking replacement bill parts and inserting tracked replacement rows. This contradicts positions 4, 12 and 13 of the proposed order. | Lock split ancestry before the invoice, prepare replacement rows before GL, and execute all ledger reversals last. Add a split-void versus reissue concurrency test. |
| H05 | High | `plan.md:1695–1708` · `src/lib/sales/sale-finalisation.ts:144–158` · `src/app/api/stock-transfers/[id]/route.ts:633–664` · `src/app/api/stock-adjustments/bulk/route.ts:77–97` | Existing independent stock writers lock warehouse stock first, then insert movements whose item FK requires key-share. Checkout takes item `FOR UPDATE` first. The proposed ordering leaves an opposite-lock cycle. | Specify compatible item lock modes or coordinate deterministic prelocking in competing writers. Add checkout versus transfer, adjustment and stock-take races. Avoid broadening their commercial-unit functionality. |
| H06 | High | `tasks.md:345–346` · `src/app/(dashboard)/purchase-orders/[id]/page.tsx:622–673,707–731` | The page performs receiving and invoicing through separate requests, reconstructs quantities, rounds tax to two decimals and treats null received quantity as zero. The invoice modal only invokes a callback. | Assign both page handlers explicitly. Use one atomic keyed command for combined receiving and billing. Submit accepted source IDs and exact decimal amounts. Test invoice failure after receipt preparation. |
| H07 | High | `plan.md:469,1371` · `src/lib/idempotency/server.ts:203–214` · `src/app/api/cron/cleanup-idempotency-keys/route.ts:24–27` | Existing idempotency returns `422` for changed payloads and deletes evidence after seven days. FR-028 requires `400 UOM_SNAPSHOT_INVALID`. A delayed partial-invoice retry could become a fresh valid claim. | Define a PO-specific error adapter and durable duplicate identity or explicit expiry enforcement. Test changed payloads, delayed replay, cancellation and rebilling with distinct commands. |
| H08 | High | `plan.md:1323,1369–1373` · `src/app/api/purchase-orders/[id]/create-invoice/route.ts:226–238` · `src/app/api/purchases/[id]/route.ts:600–645` | Existing invoice and purchase submission paths rebuild amounts from quantity × projected unit price and can replace accepted tax with current template calculations. Receipt design stores aggregate values without specifying component-level persistence. | Define authoritative accepted subtotal, tax breakdown, discounts and eligible cost allocations. Prevent later recalculation from rounded projections. Test changed tax templates, inclusive taxes and cumulative residuals. |
| H09 | High | `plan.md:1384–1392` · `src/app/api/purchases/[id]/route.ts:1068–1104,1165–1176,1236–1252` | Purchase DELETE permits pending documents, reconstructs reversal from document-level movements and deletes historical evidence. New lineage FKs can also block this path. | Explicitly cover DELETE. Restrict physical deletion to eligible unposted drafts. Route posted or source-linked documents through evidence-preserving cancellation, including billing allocation release. |
| H10 | High | `plan.md:636` · `src/app/api/items/[id]/warehouse-stock/route.ts:32–65` · `src/app/api/purchase-orders/[id]/create-invoice/route.ts:103–138,285,325,366–372` · `src/app/api/purchase-receipts/[id]/route.ts:193–223` | Several named integration paths still rely on RLS or ID-only conditions. T020’s explicit predicate tests concentrate on imports, barcode and AI. | Add tenant predicates to all affected reads, joins, subqueries and mutations. Extend SQL-capture tests to receiving, invoice creation, cancellation and warehouse availability under two tenants and restricted branch scope. |
| H11 | High | `plan.md:477–486,658–676` · `src/lib/db/schema.ts:5233` | Existing receipt-to-PO-line references use a single-column FK. Immediately validating new composite references can abort startup migration on inconsistent legacy ownership or item relationships. The migration sequence lacks a specific preflight and disposition. | Add scoped integrity preflight, explicit failure/reporting policy and populated legacy corruption fixtures. Never silently repair or reassign historical ownership. |
| H12 | High | `plan.md:1824–1828` · `src/lib/billing/delete-tenant.ts:118–130,266,360–375,402–403` | Current tenant teardown deletes receipt, PO and sales-order lines before purchase and sale lines, and stock movements afterward. Proposed source FKs reverse several existing dependencies. | Specify the revised complete deletion dependency order. T009 must populate movement-to-line, invoice-to-receipt, fulfilment, return, serial and cost-history references before exercising teardown. |
| H13 | High | `plan.md:1508–1535,2024–2032` · `src/app/api/work-orders/route.ts:33–83,366,453` · `src/app/api/insurance-estimates/[id]/convert/route.ts:251–268,546–565` | Missing reservation writers. Work-order creation checks draft work orders only. Estimate conversion reads physical stock directly and creates work-order parts. Both can disagree with a 24-piece hold. | Add both routes to T071 and the lock matrix. Reuse scoped availability and own-commitment rules. Test 30 physical pieces with 24 held and a competing seven-piece request. |
| H14 | High | `plan.md:1009–1013` · `src/lib/accounting/validate-config.ts:54–65,123–137` · `src/lib/accounting/auto-post.ts:1105–1119,1475–1504,1765–1775` | Deferred GL design lacks executable mapping and enablement rules. Existing validation can skip operations when settings or automatic posting are absent. Purchase posting can fall back to COGS when Inventory is absent. | Apply the GL handoff corrections above. Require explicit Inventory eligibility for movement rounding, independent enablement and tests covering missing settings, disabled auto-posting and custom mapped accounts. |
| M01 | Medium | `plan.md:672,747–766` · `drizzle/0098_fix_storage_table_scope.sql:20–41,251–258` · `drizzle/0165_salon_staff_documents.sql:389–409` | Backfill precedes storage-trigger registration. Existing full storage calculation counts tenant tables dynamically, while incremental tracking uses per-row estimates. Existing tenants can acquire uncounted rows. | Define matching byte estimates, reconcile incremental versus recalculated usage after backfill, and test repeated migration without double charging. |
| M02 | Medium | `plan.md:1966,2085–2089` · `tasks.md:251` | Both return-preview routes are absent but appear under modification or existing integration manifests. The sales preview also has conflicting implementation ownership. | Classify both as new files. Assign the sales preview to one owner and include branch-scope registration and refusal tests. |
| M03 | Medium | `plan.md:2120–2124` · `src/lib/pos/split-terminal.ts:100–112` · `src/lib/pos/split-issuance.ts:229,249–276,308–313` | The terminal-protection caller is missing from the manifest. Serial reservation checks read commercial parent quantity, which can differ from physical device count. | Include `split-terminal.ts` in integration verification. Test protected payment, serial availability, approval, issue and retry using a multi-device carton. |
| M04 | Medium | `tasks.md:127,383` · `.specify/memory/constitution.md:104–116` | T044 and T147 prescribe tenant-query remediation across every import entity and every AI/export query, exceeding the unit-sensitive change boundary. | Keep corrections to affected queries and shared helpers required by UOM. Record unrelated remediation separately. |

## Review disposition

**14 high findings, 4 medium findings.**

Retain the two-table model, exact arithmetic strategy, three-decimal physical inventory boundary and Q7-B deferral. Resolve the findings in the plan and task assignments, then rerun `/speckit-analyze` before implementation.

Read-only review completed. No files edited, migrations executed, or runtime tests run.
