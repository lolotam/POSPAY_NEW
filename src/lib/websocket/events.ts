// WebSocket event type definitions

export type EntityType =
  | 'item'
  | 'unit-of-measure'
  | 'service'
  | 'service-type'
  | 'service-type-group'
  | 'category'
  | 'work-order'
  | 'sale'
  | 'appointment'
  | 'service-appointment'
  | 'customer'
  | 'vehicle'
  | 'estimate'
  | 'supplier'
  | 'purchase'
  | 'purchase-order'
  | 'purchase-receipt'
  | 'stock-take'
  | 'item-batch'
  | 'purchase-requisition'
  | 'supplier-quotation'
  | 'table'
  | 'reservation'
  | 'user'
  | 'vehicle-type'
  | 'inspection-template'
  | 'insurance-company'
  | 'insurance-assessor'
  | 'estimate-template'
  | 'held-sale'
  | 'settings'
  | 'tenant'
  | 'activity'
  | 'branch'
  | 'warehouse'
  | 'warehouse-stock'
  | 'stock-transfer'
  | 'pos-profile'
  | 'pos-shift'
  | 'pos-closing'
  | 'notification-template'
  | 'notification-log'
  | 'sms-settings'
  | 'email-settings'
  | 'loyalty-program'
  | 'file'
  | 'workspace'
  | 'gift-card'
  | 'layaway'
  | 'restaurant-order'
  | 'kitchen-order'
  | 'commission'
  | 'commission-rate'
  | 'commission-payout'
  | 'sales-order'
  | 'stock-movement'
  | 'recipe'
  | 'waste-log'
  | 'labor-guide'
  | 'account'
  | 'accounting-settings'
  | 'gl-entry'
  | 'journal-entry'
  | 'fiscal-year'
  | 'bank-account'
  | 'bank-transaction'
  | 'budget'
  | 'tax-template'
  | 'cost-center'
  | 'period-closing'
  | 'payment-entry'
  | 'payment-term'
  | 'payment-terms-template'
  | 'mode-of-payment'
  | 'payment-request'
  | 'dunning'
  | 'dunning-type'
  | 'ai-alert'
  | 'ai-error'
  | 'audit-progress'
  | 'employee-profile'
  | 'salary-component'
  | 'salary-structure'
  | 'salary-slip'
  | 'payroll-run'
  | 'employee-advance'
  | 'module-access'
  | 'letter-head'
  | 'print-template'
  | 'staff-chat'
  | 'recurring-entry'
  | 'modifier-group'
  | 'table-group'
  | 'serial-number'
  | 'vehicle-inventory'
  | 'test-drive'
  | 'trade-in'
  | 'financing-option'
  | 'vehicle-warranty'
  | 'vehicle-sale'
  | 'vehicle-import'
  | 'vehicle-inspection'
  | 'vehicle-document'
  | 'dealer-allocation'
  | 'dealer-payment'
  | 'dealer'
  | 'vehicle-expense'
  | 'saved-report'
  | 'collection'
  | 'vehicle-make'
  | 'vehicle-model'
  | 'staff-invite'
  | 'import-job'
  | 'item-supplier-cost'
  | 'item-cost-history'
  | 'label-template'
  // Account-level entity types (not tenant-scoped)
  | 'account-notification'
  | 'account-wallet'
  | 'account-message'
  | 'account-subscription'
  | 'account-site'
  | 'account-billing'
  | 'account-usage'

export type ActionType = 'created' | 'updated' | 'deleted'

export interface DataChangeEvent {
  restaurantOrderId?: string
  type: EntityType
  action: ActionType
  tenantId?: string  // optional for account-level events
  userId?: string    // target user for account-level events
  id: string
  data?: Record<string, unknown>
  timestamp: number
}

/**
 * The entity types whose rows belong to a branch (station 1.9b.ii, B17).
 *
 * An event of one of these types is delivered to a scoped connection only when
 * the publish call carried `branchIds` and one of them is inside the scope of
 * the connection. An event of these types without `branchIds` is dropped for a
 * scoped connection (fail closed): the server never guesses the branch of a row
 * it was not told about. A company-wide connection receives everything, as today.
 *
 * The 13 branch-stamped types come first, then the child types whose rows reach
 * a branch through a parent row or a warehouse.
 */
export const BRANCH_ENTITY_TYPES: ReadonlySet<EntityType> = new Set<EntityType>([
  // Branch-stamped tables
  'sale',
  'held-sale',
  'pos-shift',
  'pos-closing',
  'work-order',
  'appointment',
  'service-appointment',
  'purchase',
  'purchase-order',
  'stock-transfer',
  'stock-movement',
  'restaurant-order',
  'pos-profile',
  'warehouse',
  // Child tables (branch through a parent or a warehouse)
  'kitchen-order',
  'warehouse-stock',
  'estimate',
  'stock-take',
  'item-batch',
  'serial-number',
  'sales-order',
  'purchase-receipt',
  'vehicle-sale',
  'vehicle-inventory',
  'commission',
  'dealer-payment',
  'dealer-allocation',
  'reservation',
  'table',
  'layaway',
  'gift-card',
  'purchase-requisition',
  'supplier-quotation',
  'payment-entry',
  'dunning',
  'commission-payout',
  // Master data whose events are published by an operation of a branch
  // (station 1.9c.i, QA-041, OD-D2 option 1). The row itself carries no branch,
  // but every operational publish site names the branch it came from, so a
  // scoped POS keeps its item grid, its stock screens and its dashboard live
  // for the changes of its own branches. An `item` event without `branchIds`
  // (a master-data edit of a company-only handler) is dropped for a scoped
  // connection (B17, fail closed).
  'item',
])

/**
 * The entity types whose events only a company-wide connection may receive
 * (station 1.9b, Codex final review P1 #1).
 *
 * A ledger event carries the id of the voucher behind it, and the voucher may
 * be a sale of any branch: the event tells a branch-limited listener that a
 * document of another branch exists, even when the payload is stripped. Such
 * an event is delivered to a connection whose scope was loaded and is company
 * wide, and to no other connection (fail closed).
 */
export const COMPANY_ONLY_ENTITY_TYPES: ReadonlySet<EntityType> = new Set<EntityType>([
  'gl-entry',
  // Station 1.9c.i (QA-041, OD-D1 option 1): a chart-of-accounts event tells a
  // branch-limited listener that a ledger account of the company changed, the
  // row carries no branch, and every screen behind it is disposition C. The
  // account channel (`account-*` events addressed to the person's own account)
  // is another type and stays untouched (R-D4).
  'account',
])

export interface PresenceEvent {
  type: 'presence'
  action: 'joined' | 'left' | 'editing'
  userId: string
  userName: string
  resource: string // e.g., 'work-order:123'
  timestamp: number
}

export interface SubscribeMessage {
  type: 'subscribe'
  channels: string[]
}

export interface UnsubscribeMessage {
  type: 'unsubscribe'
  channels: string[]
}

export interface PingMessage {
  type: 'ping'
}

export interface PongMessage {
  type: 'pong'
}

export interface ErrorMessage {
  type: 'error'
  message: string
  code?: string
}

export interface AuthenticatedMessage {
  type: 'authenticated'
  tenantId?: string
  userId: string
  mode: 'tenant' | 'account'
}

export interface AuthenticateMessage {
  type: 'authenticate'
  token: string
}

export interface ScopeChangedMessage {
  type: 'scope-changed'
}

export type ClientMessage = SubscribeMessage | UnsubscribeMessage | PingMessage | AuthenticateMessage

export type ServerMessage =
  | DataChangeEvent
  | PresenceEvent
  | PongMessage
  | ErrorMessage
  | AuthenticatedMessage
  | ScopeChangedMessage

// Map database table names to entity types
export const tableToEntityMap: Record<string, EntityType> = {
  items: 'item',
  units_of_measure: 'unit-of-measure',
  service_types: 'service',
  service_type_groups: 'service-type-group',
  categories: 'category',
  work_orders: 'work-order',
  sales: 'sale',
  appointments: 'appointment',
  customers: 'customer',
  vehicles: 'vehicle',
  insurance_estimates: 'estimate',
  suppliers: 'supplier',
  purchases: 'purchase',
  purchase_orders: 'purchase-order',
  purchase_receipts: 'purchase-receipt',
  stock_takes: 'stock-take',
  item_batches: 'item-batch',
  restaurant_tables: 'table',
  reservations: 'reservation',
  users: 'user',
  vehicle_types: 'vehicle-type',
  inspection_templates: 'inspection-template',
  insurance_companies: 'insurance-company',
  insurance_assessors: 'insurance-assessor',
  estimate_templates: 'estimate-template',
  held_sales: 'held-sale',
  print_settings: 'settings',
  warehouses: 'warehouse',
  warehouse_stock: 'warehouse-stock',
  stock_transfers: 'stock-transfer',
  pos_profiles: 'pos-profile',
  pos_opening_entries: 'pos-shift',
  pos_closing_entries: 'pos-closing',
  notification_templates: 'notification-template',
  notification_logs: 'notification-log',
  sms_settings: 'sms-settings',
  email_settings: 'email-settings',
  loyalty_programs: 'loyalty-program',
  files: 'file',
  workspace_configs: 'workspace',
  gift_cards: 'gift-card',
  layaways: 'layaway',
  restaurant_orders: 'restaurant-order',
  kitchen_orders: 'kitchen-order',
  commissions: 'commission',
  commission_rates: 'commission-rate',
  commission_payouts: 'commission-payout',
  sales_orders: 'sales-order',
  stock_movements: 'stock-movement',
  recipes: 'recipe',
  waste_logs: 'waste-log',
  labor_guides: 'labor-guide',
  chart_of_accounts: 'account',
  gl_entries: 'gl-entry',
  journal_entries: 'journal-entry',
  fiscal_years: 'fiscal-year',
  bank_accounts: 'bank-account',
  bank_transactions: 'bank-transaction',
  budgets: 'budget',
  tax_templates: 'tax-template',
  cost_centers: 'cost-center',
  period_closing_vouchers: 'period-closing',
  payment_entries: 'payment-entry',
  payment_terms: 'payment-term',
  payment_terms_templates: 'payment-terms-template',
  modes_of_payment: 'mode-of-payment',
  payment_requests: 'payment-request',
  dunnings: 'dunning',
  dunning_types: 'dunning-type',
  ai_alerts: 'ai-alert',
  ai_error_logs: 'ai-error',
  employee_profiles: 'employee-profile',
  salary_components: 'salary-component',
  salary_structures: 'salary-structure',
  salary_slips: 'salary-slip',
  payroll_runs: 'payroll-run',
  employee_advances: 'employee-advance',
  module_access: 'module-access',
  staff_chat_messages: 'staff-chat',
  recurring_journal_templates: 'recurring-entry',
  purchase_requisitions: 'purchase-requisition',
  supplier_quotations: 'supplier-quotation',
  modifier_groups: 'modifier-group',
  table_groups: 'table-group',
  item_serial_numbers: 'serial-number',
  vehicle_inventory: 'vehicle-inventory',
  test_drives: 'test-drive',
  trade_in_valuations: 'trade-in',
  financing_options: 'financing-option',
  vehicle_warranties: 'vehicle-warranty',
  vehicle_sales: 'vehicle-sale',
  vehicle_imports: 'vehicle-import',
  dealership_inspections: 'vehicle-inspection',
  vehicle_documents: 'vehicle-document',
  dealer_allocations: 'dealer-allocation',
  dealer_payments: 'dealer-payment',
  dealers: 'dealer',
  vehicle_expenses: 'vehicle-expense',
  vehicle_makes: 'vehicle-make',
  vehicle_models: 'vehicle-model',
  staff_invites: 'staff-invite',
  tenants: 'tenant',
  activities: 'activity',
  branches: 'branch',
  accounting_settings: 'accounting-settings',
  letter_heads: 'letter-head',
  print_templates: 'print-template',
  saved_reports: 'saved-report',
  collections: 'collection',
  item_supplier_costs: 'item-supplier-cost',
  item_cost_history: 'item-cost-history',
  label_templates: 'label-template',
}
