// Group B (selling and stock) paths already swept: the no-raw-palette rule applies to them.
// Only group B edits this file; add a glob in the PR that sweeps that path.
// See docs/pospay/specs/module-sweeps.md.
const sweptPaths = [
  // P2.4b ui parts (design session)
  'src/components/ui/editable-grid.tsx',
  'src/components/ui/document-comments.tsx',
  'src/components/ui/detail-page-actions.tsx',
  'src/components/ui/document-viewer.tsx',
  'src/components/ui/document-viewer-context.tsx',
  'src/components/ui/modal.tsx',
  'src/components/pospay/PageTabs.tsx',
  // P2.6 selling (POS, sales, customers, layaways)
  'src/app/c/\\[slug\\]/pos/**',
  'src/app/c/\\[slug\\]/sales/**',
  'src/app/c/\\[slug\\]/sales-orders/**',
  'src/app/c/\\[slug\\]/selling/**',
  'src/app/c/\\[slug\\]/customers/**',
  'src/app/c/\\[slug\\]/layaways/**',
  'src/app/\\(dashboard\\)/sales/\\[id\\]/**',
  'src/app/\\(dashboard\\)/sales-orders/**',
  'src/components/pos/**',
  'src/components/modals/CreateLayawayModal.tsx',
  'src/components/modals/CreateSalesInvoiceModal.tsx',
  'src/components/modals/CustomerFormModal.tsx',
  'src/components/modals/POSProfileFormModal.tsx',
  'src/components/modals/CancellationReasonModal.tsx',
  'src/components/modals/ContactModal.tsx',
  // P2.7 stock (items, categories, serial numbers, stock, takes, transfers)
  'src/app/c/\\[slug\\]/items/**',
  'src/app/c/\\[slug\\]/categories/**',
  'src/app/c/\\[slug\\]/serial-numbers/**',
  'src/app/c/\\[slug\\]/stock/**',
  'src/app/c/\\[slug\\]/stock-movements/**',
  'src/app/c/\\[slug\\]/stock-takes/**',
  'src/app/c/\\[slug\\]/stock-transfers/**',
  'src/components/modals/CategoryFormModal.tsx',
  'src/components/modals/CategoryModal.tsx',
  'src/components/modals/ItemFormModal.tsx',
  'src/components/modals/ItemModal.tsx',
  'src/components/modals/StockAdjustmentModal.tsx',
  'src/components/modals/StockTransferDetailModal.tsx',
  'src/components/modals/StockTransferFormModal.tsx',
  'src/components/modals/WarehouseFormModal.tsx',
  'src/components/import-export/ExportDialog.tsx',
  'src/components/import-export/ImportWizard.tsx',
  'src/components/auth/PermissionGuard.tsx',
  'src/components/labels/PrintLabelsModal.tsx',
  'src/components/ai/SmartWarningBanner.tsx',
]

export default sweptPaths
