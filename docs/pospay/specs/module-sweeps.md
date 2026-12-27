# Module sweeps P2.6–P2.19: three parallel groups
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Owner decision, 2026-12-04: after P2.4a and P2.4b merge, the module sweeps run in three sessions in
parallel, each in its own worktree. This file is the split and the shared checklist. The scope of
each slice is the "Module sweeps" table in `docs/pospay/specs/design-system-phase2.md`.

## The three groups

Page counts are `page.tsx` files under `src/app/c/[slug]/`. "Est." is the sum of the spec's file
estimates. Each group owns its globs alone; nobody else edits them.

| Group | Slices | Pages | Est. files | Owner |
|---|---|---:|---:|---|
| A: money back office | P2.9 Accounting, P2.10 HR, P2.16 My Portal | 83 | 89–134 | new session |
| B: selling and stock | P2.6 Selling and POS, P2.7 Stock, P2.8 Buying, P2.11 Reports and activity log, P2.17 Barcode, P2.18 Dashboard, P2.19 unmapped routes | 54 | 61–145 | design session (adds the lint guard first) |
| C: settings and verticals | P2.12 Settings and files, P2.13 Restaurant, P2.14 Auto Service, P2.15 Dealership | 70 | 78–153 | new session |

Group A is mostly accounting reports that repeat one pattern; B carries the register and the
lint-guard setup; C has the most varied screens.

### Globs each group owns

Routes are under `src/app/c/[slug]/`; components under `src/components/`.

**Group A**
- Routes: `accounting/**`, `hr/**`, `my/**`.
- Components: `workspace/**` (used by the accounting reports and the dashboard; group B asks A for
  changes), `modals/MatchBankTransactionModal.tsx`, `modals/PaymentModal.tsx`,
  `modals/StaffFormModal.tsx`.

**Group B**
- Routes: `page.tsx` (tenant root), `pos/**`, `sales/**`, `sales-orders/**`, `selling/**`,
  `customers/**`, `layaways/**`, `items/**`, `categories/**`, `serial-numbers/**`, `stock/**`,
  `stock-movements/**`, `stock-takes/**`, `stock-transfers/**`, `buying/**`, `purchases/**`,
  `purchase-orders/**`, `purchase-requisitions/**`, `supplier-quotations/**`, `suppliers/**`,
  `reports/**`, `activity-log/**`, `barcode/**`, `dashboard/**`, `chat/**`, `forgot-password/**`,
  `locked/**`, `login/**`, `setup/**`.
- Components: `pos/**`, `labels/**`, `print/**`, `reports/**`, `dashboard/**`, `import-export/**`,
  `chat/**`, `auth/**`, `notifications/**`, `ai/**`, and in `modals/`: `AIConsentModal`,
  `BugReportModal`, `CancellationReasonModal`, `CategoryFormModal`, `CategoryModal`,
  `ContactModal`, `CreateLayawayModal`, `CreatePurchaseInvoiceModal`, `CreateSalesInvoiceModal`,
  `CustomerFormModal`, `ItemFormModal`, `ItemModal`, `POSProfileFormModal`, `ReceiveItemsModal`,
  `StockAdjustmentModal`, `StockTransferDetailModal`, `StockTransferFormModal`,
  `SupplierFormModal`, `SupplierModal`, `WarehouseFormModal`, plus `modals/index.ts`.

**Group C**
- Routes: `settings/**`, `files/**`, `restaurant/**`, `auto-service/**`, `work-orders/**`,
  `insurance-companies/**`, `insurance-estimates/**`, `vehicles/**`, `service-types/**`,
  `appointments/**`, `dealership/**`.
- Components: `restaurant/**`, `estimate/**`, `estimates/**`, `inspection/**`, `work-order/**`,
  `appointments/**`, `files/**`, `documents/**`, `viewers/**`, and in `modals/`:
  `FinancingOptionFormModal`, `InsuranceCompanyFormModal`, `ServiceTypeFormModal`,
  `ServiceTypeModal`, `TestDriveFormModal`, `TradeInFormModal`, `VehicleFormModal`,
  `VehicleInventoryFormModal`, `VehicleMakeModal`, `VehicleModal`, `VehicleModelModal`,
  `VehicleTypeFormModal`.

A `src/app/(dashboard)/...` page belongs to the group whose `c/[slug]` route re-exports it, and its path goes in
that group's swept list (PM decision, 2026-12-04): B owns the `sales`, `sales-orders`, `purchases` and
`purchase-orders` ones, C the `appointments` one. `(dashboard)` copies that no `c/[slug]` route uses are not swept.

A component not listed here belongs to the group whose screens import it most; check with
`git grep` and tell the design session before editing it. Nobody edits a file another group owns:
ask its owner instead.

### Shared files: one owner each

| File or area | Owner | Others |
|---|---|---|
| `src/components/ui/**` | design session (group B) | Report a bug; do not edit. P2.4b converts `editable-grid`, `document-comments`, `detail-page-actions` and `document-viewer*` before the sweeps start. |
| `src/app/pospay-theme.css`, `src/app/globals.css` | design session | Ask for a token or utility; add nothing yourself. |
| `src/components/layout/**`, `src/components/pospay/**`, `src/lib/navigation/**` | design session | Shell and navigation do not change in a sweep. |
| `eslint.config.mjs`, `eslint-rules/no-raw-palette.js` | design session | Each group edits only its own path list (below). |
| `docs/pospay/DESIGN_SYSTEM.md` | design session | Send changes; do not edit. |
| `src/lib/money/**`, `src/lib/db/**`, `drizzle/**`, API routes | money session / PM | A sweep changes no money logic, schema, migration or API. |

## Lint guard

The design session adds it in one small PR before the sweeps start, so all three groups use the
same rule:

- `eslint-rules/no-raw-palette.js`: reports class strings with raw palette utilities
  (`bg-white`, `bg-black`, `{bg,text,border,ring,divide,from,to,via,fill,stroke}-{gray,slate,zinc,neutral,stone,red,orange,amber,yellow,lime,green,emerald,teal,cyan,sky,blue,indigo,violet,purple,fuchsia,pink,rose}-<n>`,
  their `dark:` and state variants) and physical direction utilities (`ml-`, `mr-`, `pl-`, `pr-`,
  `left-`, `right-`, `text-left`, `text-right`, `border-l`, `border-r`, `rounded-l`, `rounded-r`).
- `eslint-rules/swept-paths/group-a.mjs`, `group-b.mjs`, `group-c.mjs`: each exports an array of
  globs. `eslint.config.mjs` applies the rule as `error` to the union. A group adds a glob to its
  own file in the same PR that sweeps that path, so a swept path can never regain a raw class.
- Print templates that need fixed colours mark the line with
  `// eslint-disable-next-line custom-rules/no-raw-palette -- print colour` and the PR says why.

## How to sweep one module

1. **Branch** from `pospay/main` in your own worktree (`F:\Dev\Worktrees\POSPAY_NEW\<slice>`), one
   PR per slice. Rebase before the gates, before pushing and before asking for a merge.
2. **Inventory**: list every page and owned component of the slice with
   `git grep -c -E "bg-white|bg-gray-|text-gray-|border-gray-|bg-blue-|text-blue-|dark:"` and keep the
   before counts. Open every page, including zero-match ones, for other palette families, inline
   `style` colours, physical directions and overflow.
3. **Colours**: replace raw colours with semantic `pp` roles (`bg-pp-surface`, `bg-pp-surface-2`,
   `text-pp-fg`, `text-pp-fg-soft`, `text-pp-fg-muted`, `border-pp-border`, `border-pp-border-strong`,
   `bg-pp-primary` / `text-pp-primary-fg`, `text-pp-danger` / `bg-pp-danger-soft`,
   `text-pp-success`, `text-pp-warning`, `bg-pp-info-soft`, `bg-pp-accent-soft`,
   `rounded-pp-sm|md|lg`, `shadow-pp-md`, `text-pp-xs|sm`). Drop `dark:` pairs: the tokens already
   switch. Status colours keep their meaning (a refund stays red, a paid badge stays green).
   Need a role that does not exist? Ask the design session; do not invent a token.
4. **Directions**: logical utilities only (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`,
   `text-start`, `text-end`, `border-s`, `border-e`, `rounded-s`, `rounded-e`). Flip only icons that
   point a way (arrows, chevrons) with `rtl:-scale-x-100`. Wrap codes, SKUs, phone numbers and
   amounts in `<bdi>`; keep the currency outside the amount's isolate.
5. **Responsive** (`docs/pospay/DESIGN_SYSTEM.md`, "Responsive"): mobile first; no sideways page
   scroll at any width; tables keep every column and scroll inside their own box on phones (never a
   card list); touch targets ≥44px below `xl`; `dvh`, not `vh`, for full-height areas.
6. **Components**: use the ui parts (`Modal`, `Button`, `FormInput`, `LinkField`, `PageHeader`,
   ...) instead of hand-written markup where the screen is touched anyway. Do not change a ui part;
   report a missing feature to the design session.
7. **Behaviour stays**: no change to money calculations, totals, rounding, payloads, permissions,
   routes or queries. Moving markup must not change tab order or form submission.
8. **Lint**: add the slice's globs to your group's `swept-paths` file. `npx eslint <paths>` must
   pass with the rule on.
9. **Tests**: add or update a test only where behaviour changes, not one per class change. Keep
   existing tests green.
10. **Gates**: `npx tsc --noEmit --incremental false -p .`, `npx eslint .`,
    `npm run validate:migrations`, `npx jest --ci`. One clean full jest run is enough.
11. **Browser**: on the local throwaway tenant, check the main screens of the slice at 390px and
    1440px in the direction most affected (usually RTL), `scrollWidth <= clientWidth`, light and
    dark. Money slices also compare one document's totals before and after on the same data.
12. **Review**: at most 2 rounds for a UI-only slice. Money, auth, tenancy or migration work keeps
    the full pipeline (`docs/pospay/PIPELINE.md`).
13. **PR body**: the "ui-sdk:" line, the before/after counts per page, the widths and directions
    checked, a "Behaviour changes" section (or "none"), and a "Not verified" line.

## Order

1. P2.4a (PR #24) and P2.4b merge.
2. The design session opens the lint-guard PR (empty path lists) and merges it.
3. The three groups start. Inside a group, the slices go in the order of the table above.
