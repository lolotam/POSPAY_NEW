import { deleteServiceAppointments } from '@/lib/appointments/booking/cleanup'
import { leaveTables, prepareLeaveDeletion } from '@/lib/leave/cleanup'
import { attendanceAudits, attendanceReceipts, attendanceTables, missingAttendanceControlsTables } from '@/lib/attendance/cleanup'
// Cascade delete all tenant data in FK-safe order
// Shared between company DELETE route and enforce-subscriptions cron

import { db } from '@/lib/db'
import { setTenantContextInTransaction, type TenantDb } from '@/lib/db/tenant-context'
import { invalidateStorageCache } from '@/lib/db/storage-quota'
import { logError } from '@/lib/ai/error-logger'
import { collectStaffDocumentKeys, deleteTenantFileKeys } from '@/lib/files/storage'
import {
  gatewayTransactions,
  tenants, accountTenants, subscriptions, users, tenantUsage,
  inspectionPhotos, inspectionDamageMarks, inspectionResponses, vehicleInspections,
  inspectionChecklistItems, inspectionCategories, inspectionTemplates,
  insuranceEstimateAttachments, insuranceEstimateRevisions, insuranceEstimateItems, insuranceEstimates,
  insuranceAssessors, insuranceCompanies,
  activityLogs, estimateTemplates,
  commissions, commissionRates, commissionPayouts,
  commissionServiceOverrides, commissionPlanVersions, commissionPlans,
  salonCommissionEntries, salonCommissionPeriods, salonCommissionActivations,
  salonStatementLines,
  loyaltyTransactions, loyaltyTiers, giftCardTransactions, giftCards,
  layawayPayments, layawayItems, layaways,
  reservations, kitchenOrderItems, kitchenOrders, restaurantOrderItems, restaurantOrders,
  modifiers, modifierGroups, restaurantTables,
  dayEndSessions,
  purchaseItems, purchases, suppliers,
  heldSales,
  payments, saleItems, sales,
  workOrderAssignmentHistory, workOrderParts, workOrderServices, workOrders,
  coreReturns,
  vehicleOwnershipHistory, vehicles, vehicleTypeDiagramViews, vehicleTypes,
  appointments,
  laborGuides, serviceTypes, serviceTypeGroups,
  partCompatibility, stockMovements, items, categories,
  customerCreditTransactions, customers,
  settings,
  lockoutEvents, storageAlerts,
  staffDocuments, staffDocumentReminders,
} from '@/lib/db/schema'
import { eq, sql } from 'drizzle-orm'
import { assertNoUnsettledOnlinePayments } from '@/lib/payments/gateways/tenant-online-payments'

/**
 * What the erasure of a company does with the objects of its staff file.
 */
export interface CascadeDeleteTenantOptions {
  /**
   * True when the objects of the staff file of the company are removed from
   * the bucket as well.
   *
   * Owner decision of 2026-12-14: the rows of the staff file are always
   * deleted, but the OBJECTS of the bucket are kept by default. The erasure
   * of a company is a change of the database, and the retention of the
   * objects of a company is a decision of the owner of the product. A caller
   * that asks for the removal gets it, and only the objects of the staff file
   * of THIS company are removed: the other objects of the company are never
   * touched by this path.
   */
  deleteStaffDocuments?: boolean
}

const POS_HISTORY_TABLES = ['mobile_print_jobs', 'mobile_print_destinations', 'restaurant_bill_part_lines', 'restaurant_bill_parts', 'mobile_management_results', 'mobile_operations', 'pos_payment_attempts'] as const

/**
 * Tenant tables that name a member of the staff (or one of the tables below)
 * through a NOT deferrable NO ACTION foreign key, and that no earlier step of
 * this helper removes. They are deleted first, children before parents, so
 * the explicit steps that follow (and the removal of the users) find no row
 * that still points at them. Generated from the catalogue of the migrated
 * schema; the guard test delete-tenant-fk-coverage.pglite.test.ts keeps it
 * honest. Guarded tables (immutable ledgers, the salon performer shares) are
 * never listed here.
 */
export const EARLY_TENANT_TABLES = [
  ...leaveTables,
  ...attendanceTables,
  'advance_recovery_records',
  'ai_chat_messages',
  'ai_error_logs',
  'collections',
  'dealer_payments',
  'dealer_allocations',
  'dealership_inspections',
  'document_comments',
  'dunnings',
  'employee_advances',
  'salary_slips',
  'payroll_runs',
  'file_audit_logs',
  'file_versions',
  'files',
  'item_batches',
  'item_cost_history',
  'serial_number_movements',
  'item_serial_numbers',
  'item_supplier_costs',
  'label_templates',
  'notification_logs',
  'notification_templates',
  'pos_closing_entries',
  'pos_closing_reconciliation',
  'pos_opening_balances',
  'refunds',
  'test_drives',
  'vehicle_sale_details',
  'trade_in_vehicles',
  'vehicle_warranties',
  'vehicle_documents',
  'vehicle_imports',
  'vehicle_expenses',
  'vehicle_inventory',
  'pos_profile_item_groups',
  'pos_profile_payment_methods',
  'pos_profile_users',
  'purchase_payments',
  'recurring_journal_templates',
  ...POS_HISTORY_TABLES,
  'restaurant_order_item_voids',
  'table_group_members',
  'saved_reports',
  'staff_chat_conversations',
  'staff_chat_messages',
  'staff_chat_participants',
  'stock_take_items',
  'stock_takes',
  'stock_transfer_items',
  'stock_transfers',
  'supplier_balance_audit',
  'user_warehouses',
  'waste_log',
  'workspace_configs',
  'warehouse_stock',
] as const

/**
 * The register shift and its profile: the opening entry is named by the
 * sales and the payments, and the profile by the opening entry, so they go
 * right after the sales, and before the customers that a profile names as
 * its default customer.
 */
export const SHIFT_AND_PROFILE_TABLES = [
  'pos_opening_entries',
  'pos_profiles',
  'table_groups',
] as const

/** A file of the company is linked from another company: erasing it would cascade into that company. */
export class CrossTenantFileLinkError extends Error {
  constructor(tenantId: string) {
    super('Files of company ' + tenantId + ' are linked from another company')
    this.name = 'CrossTenantFileLinkError'
  }
}

async function deleteTenantRows(tx: { execute: (query: ReturnType<typeof sql>) => Promise<unknown> }, tables: readonly string[], tenantId: string) {
  for (const table of tables) {
    await tx.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE tenant_id = ${tenantId}`)
  }
}

/** Historical replays can predate a later station's table; skip it when absent. */
async function deleteTenantTableIfExists(
  tx: { execute: (query: ReturnType<typeof sql>) => Promise<unknown> },
  table: string,
  tenantId: string,
): Promise<void> {
  const present = await tx.execute(
    sql`SELECT to_regclass(${'public.' + table}) IS NOT NULL AS present`,
  ) as unknown as { rows: Array<{ present: boolean }> }
  if (present.rows[0]?.present === true) {
    await tx.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE tenant_id = ${tenantId}`)
  }
}

async function tenantColumnExists(
  tx: { execute: (query: ReturnType<typeof sql>) => Promise<unknown> },
  table: string,
  column: string,
): Promise<boolean> {
  const result = await tx.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}
    ) AS present`) as unknown as { rows: Array<{ present: boolean }> }
  return result.rows[0]?.present === true
}

export async function cascadeDeleteTenant(
  tenantId: string,
  options: CascadeDeleteTenantOptions = {},
): Promise<void> {
  const deleteStaffDocuments = options.deleteStaffDocuments === true

  // The objects of the staff file of the company are listed BEFORE the
  // transaction: the objects of the staff file live under the identifier of
  // the company ('private/staff-documents/{tenantId}/'), never under a
  // business code, and the listing takes the objects of THIS company only.
  //
  // Station 4.13, T072 (decision of the platform lead, 2026-12-13): the
  // erasure of a company through this path removes the objects of its staff
  // file ONLY, and only when the caller asks for it. The other objects of the
  // company (its logo, its public and private files, its images) are NOT
  // removed here: the retention of the objects of a company is reserved to the
  // owner of the product. The removal of the whole set stays with the path
  // that the owner of the company triggers (the DELETE of the company in the
  // account page, which keeps the full listing of the platform).
  let staffDocumentKeys: string[] = []
  if (deleteStaffDocuments) {
    try {
      staffDocumentKeys = await collectStaffDocumentKeys(tenantId)
    } catch (listError) {
      logError('billing/delete-tenant', listError, { tenantId })
      // The listing failed: the company is deleted anyway, and its objects
      // stay in the bucket until the cleanup of the bucket removes them.
    }
  }

  await db.transaction(async (tx) => {
    // The lock order of the billing paths is
    //   accounts -> subscriptions -> tenants -> pending_companies ->
    //   gateway_transactions -> payment_deposits
    // The subscription and the tenant come before the money records, so the
    // detach of the card payments and the deposits below cannot cross the
    // confirmation of a payment or the approval of a deposit.
    await tx.execute(sql`SELECT id FROM subscriptions WHERE tenant_id = ${tenantId} FOR UPDATE`)
    await tx
      .select({ slug: tenants.slug })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for('update')

    // The rows of the gateway of the company are locked before they are
    // counted: a payment that is applied while the company is being deleted
    // waits for the lock, and it finds no row when the delete is done. The
    // count is then made on the locked rows, and a row that waits for a
    // person blocks the deletion until a person settled it.
    await tx.execute(
      sql`SELECT id FROM gateway_transactions WHERE tenant_id = ${tenantId} AND owner_scope = 'tenant' FOR UPDATE`,
    )

    // A company that took money on the page of a provider and that could not
    // apply it to a sale is not deleted: the money of the customer would
    // disappear with the company. The rows that wait for a person block the
    // deletion until a person settled them.
    await assertNoUnsettledOnlinePayments(tx, tenantId)

    // The context of the company is set before the first delete: several of
    // the tables below carry a FORCED policy, and a statement without the
    // context of the company would remove nothing and then trip a foreign key.
    const scopedTx = tx as unknown as TenantDb
    await setTenantContextInTransaction(scopedTx, tenantId)

    // A file of the company that another company links (a version, an audit
    // row, an inspection photo, a collection member, or a file that names it
    // as its latest version, original or folder) would be removed or unlinked
    // in that company by the ON DELETE rules of the files. The guard of the
    // files (migration 0161) locks each file of the company and reads the
    // links of every company, so a link added meanwhile waits for the lock;
    // the erasure is refused instead.
    const linked = await tx.execute(sql`
      SELECT 1 FROM files f
       WHERE f.tenant_id = ${tenantId} AND public.pospay_file_row_has_foreign_dependencies(f.id)
       LIMIT 1`)
    if ((linked as unknown as { rows: unknown[] }).rows.length > 0) throw new CrossTenantFileLinkError(tenantId)

    await tx.execute(sql`DELETE FROM idempotency_keys WHERE tenant_id = ${tenantId}
      AND scope = ANY(${sql.param(attendanceReceipts)}::text[])`)
    await tx.execute(sql`DELETE FROM activity_logs WHERE tenant_id = ${tenantId}
      AND entity_type = ANY(${sql.param(attendanceAudits)}::text[])`)

    // 0. The rows that name the staff, children before parents. The members of
    // a collection carry no tenant column: they go through their collection.
    await tx.execute(sql`DELETE FROM collection_files WHERE collection_id IN (SELECT id FROM collections WHERE tenant_id = ${tenantId})`)
    const missing = await missingAttendanceControlsTables(tx)
    // Historical tenant deletions can run before POS history tables exist.
    const missingPosHistoryTables = await tx.execute<{ name: string }>(sql`
      SELECT name FROM unnest(${sql.param(POS_HISTORY_TABLES)}::text[]) AS t(name)
      WHERE to_regclass('public.' || name) IS NULL`)
    for (const { name } of missingPosHistoryTables.rows) missing.add(name)
    for (const table of [
      'customer_source_reviews', 'customer_order_operations', 'pos_offline_policy_receipts',
      'customer_tag_links', 'customer_tags', 'customer_policy_events',
    ]) await deleteTenantTableIfExists(tx, table, tenantId)
    await deleteServiceAppointments(tx, tenantId)
    for (const table of await prepareLeaveDeletion(tx, tenantId)) missing.add(table)
    await tx.delete(stockMovements).where(eq(stockMovements.tenantId, tenantId))
    await deleteTenantTableIfExists(tx, 'salon_payroll_allocations', tenantId)
    await deleteTenantRows(tx, EARLY_TENANT_TABLES.filter(table => !missing.has(table)), tenantId)

    // 1. Inspection data
    await tx.delete(inspectionPhotos).where(
      sql`${inspectionPhotos.inspectionId} IN (SELECT id FROM ${vehicleInspections} WHERE tenant_id = ${tenantId})`
    )
    await tx.delete(inspectionDamageMarks).where(
      sql`${inspectionDamageMarks.inspectionId} IN (SELECT id FROM ${vehicleInspections} WHERE tenant_id = ${tenantId})`
    )
    await tx.delete(inspectionResponses).where(
      sql`${inspectionResponses.inspectionId} IN (SELECT id FROM ${vehicleInspections} WHERE tenant_id = ${tenantId})`
    )
    await tx.delete(vehicleInspections).where(eq(vehicleInspections.tenantId, tenantId))
    await tx.delete(inspectionChecklistItems).where(
      sql`${inspectionChecklistItems.categoryId} IN (SELECT id FROM ${inspectionCategories} WHERE template_id IN (SELECT id FROM ${inspectionTemplates} WHERE tenant_id = ${tenantId}))`
    )
    await tx.delete(inspectionCategories).where(
      sql`${inspectionCategories.templateId} IN (SELECT id FROM ${inspectionTemplates} WHERE tenant_id = ${tenantId})`
    )
    await tx.delete(inspectionTemplates).where(eq(inspectionTemplates.tenantId, tenantId))

    // 2. Insurance estimates
    await tx.delete(insuranceEstimateAttachments).where(eq(insuranceEstimateAttachments.tenantId, tenantId))
    await tx.delete(insuranceEstimateRevisions).where(eq(insuranceEstimateRevisions.tenantId, tenantId))
    await tx.delete(insuranceEstimateItems).where(eq(insuranceEstimateItems.tenantId, tenantId))
    await tx.delete(insuranceEstimates).where(eq(insuranceEstimates.tenantId, tenantId))
    await tx.delete(insuranceAssessors).where(eq(insuranceAssessors.tenantId, tenantId))
    await tx.delete(insuranceCompanies).where(eq(insuranceCompanies.tenantId, tenantId))

    // 3. Activity logs & templates
    await tx.delete(activityLogs).where(eq(activityLogs.tenantId, tenantId))
    await tx.delete(estimateTemplates).where(eq(estimateTemplates.tenantId, tenantId))

    // 4. Commissions
    //
    // Station 4.6: the membership of the salon commission statements names the
    // statement headers and the immutable ledger entries, so it goes before
    // both. This is the controlled privileged erasure the guards of
    // drizzle/0160_salon_commission_statements.sql allow for claimed evidence.
    await tx.delete(salonStatementLines).where(eq(salonStatementLines.tenantId, tenantId))
    await tx.delete(commissions).where(eq(commissions.tenantId, tenantId))
    await tx.delete(commissionRates).where(eq(commissionRates.tenantId, tenantId))
    await tx.delete(commissionPayouts).where(eq(commissionPayouts.tenantId, tenantId))

    // The automatic commission of the salon (station 4.5): the entries name
    // the periods, the versions, the overrides, the performers and the sales
    // of the company, so they go first; the periods name the people and the
    // activation record names the company. They are deleted in that order,
    // and before the rules, the services, the sales and the staff members
    // they point at.
    //
    // The three tables are always there: migration 0158 creates them, so a
    // database that has the schema of the product has them too.
    await tx.delete(salonCommissionEntries).where(eq(salonCommissionEntries.tenantId, tenantId))
    await tx.delete(salonCommissionPeriods).where(eq(salonCommissionPeriods.tenantId, tenantId))
    await deleteTenantRows(tx, ['employee_profiles'], tenantId)
    await tx.delete(salonCommissionActivations).where(eq(salonCommissionActivations.tenantId, tenantId))

    // The commission rules of the salon (station 4.4): the overrides name
    // the services and the staff members, the versions name the plans and
    // the staff members, and the plans name the company. They are deleted
    // in that order, and before the services and the staff members they
    // point at.
    //
    // The three tables are always there: migration 0153 creates them, so a
    // database that has the schema of the product has them too.
    await tx.delete(commissionServiceOverrides).where(eq(commissionServiceOverrides.tenantId, tenantId))
    await tx.delete(commissionPlanVersions).where(eq(commissionPlanVersions.tenantId, tenantId))
    await tx.delete(commissionPlans).where(eq(commissionPlans.tenantId, tenantId))

    // 5. Loyalty & Gift cards
    await tx.delete(loyaltyTransactions).where(eq(loyaltyTransactions.tenantId, tenantId))
    await tx.delete(loyaltyTiers).where(eq(loyaltyTiers.tenantId, tenantId))
    await tx.delete(giftCardTransactions).where(eq(giftCardTransactions.tenantId, tenantId))
    await tx.delete(giftCards).where(eq(giftCards.tenantId, tenantId))

    // 6. Layaways
    await tx.delete(layawayPayments).where(eq(layawayPayments.tenantId, tenantId))
    await tx.delete(layawayItems).where(eq(layawayItems.tenantId, tenantId))
    await tx.delete(layaways).where(eq(layaways.tenantId, tenantId))

    // 7. Restaurant data
    await tx.delete(reservations).where(eq(reservations.tenantId, tenantId))
    for (const table of [
      'restaurant_customer_collection_items',
      'restaurant_customer_collections',
      'restaurant_customer_display_readiness',
      'restaurant_customer_displays',
      'restaurant_customer_display_policies',
    ]) {
      await deleteTenantTableIfExists(tx, table, tenantId)
    }
    await tx.delete(kitchenOrderItems).where(eq(kitchenOrderItems.tenantId, tenantId))
    if (await tenantColumnExists(tx, 'branches', 'kitchen_stations_enabled')) {
      await tx.execute(sql`UPDATE branches SET kitchen_stations_enabled=false WHERE tenant_id=${tenantId} AND kitchen_stations_enabled`)
      await deleteTenantTableIfExists(tx, 'kitchen_station_portions', tenantId)
      await deleteTenantTableIfExists(tx, 'kitchen_station_assignments', tenantId)
      await deleteTenantTableIfExists(tx, 'kitchen_stations', tenantId)
    }
    await tx.delete(kitchenOrders).where(eq(kitchenOrders.tenantId, tenantId))
    await tx.delete(restaurantOrderItems).where(eq(restaurantOrderItems.tenantId, tenantId))
    // Station 5.8 (023): the financial statements of the delivery platforms name
    // the platform orders, their invoices and the lines of those invoices. A
    // historical database can predate the station, so the columns of the
    // statements are asked for first. The returns go first: they name the
    // collections they come from. This is the controlled privileged erasure the
    // guards of drizzle/0192_restaurant_delivery_platforms.sql allow for.
    if (await tenantColumnExists(tx, 'restaurant_platform_financial_lines', 'original_sale_item_id')) {
      await tx.execute(sql`DELETE FROM restaurant_platform_financial_lines WHERE tenant_id = ${tenantId} AND original_sale_item_id IS NOT NULL`)
    }
    await deleteTenantTableIfExists(tx, 'restaurant_platform_financial_lines', tenantId)
    if (await tenantColumnExists(tx, 'restaurant_platform_financials', 'original_sale_id')) {
      await tx.execute(sql`DELETE FROM restaurant_platform_financials WHERE tenant_id = ${tenantId} AND original_sale_id IS NOT NULL`)
    }
    await deleteTenantTableIfExists(tx, 'restaurant_platform_financials', tenantId)
    await tx.delete(restaurantOrders).where(eq(restaurantOrders.tenantId, tenantId))
    // Delivery configuration rows go after the orders that name an area and
    // before the branches and users their foreign keys reference.
    for (const table of [
      'restaurant_delivery_calendar_exceptions',
      'restaurant_delivery_areas',
      'restaurant_delivery_policies',
    ]) {
      await deleteTenantTableIfExists(tx, table, tenantId)
    }
    await tx.delete(modifiers).where(eq(modifiers.tenantId, tenantId))
    await tx.delete(modifierGroups).where(eq(modifierGroups.tenantId, tenantId))
    await tx.delete(restaurantTables).where(eq(restaurantTables.tenantId, tenantId))

    // 8. Day end sessions
    await tx.delete(dayEndSessions).where(eq(dayEndSessions.tenantId, tenantId))

    // 9. Purchases, receipts, purchase orders, quotations and requisitions. Child first:
    // stock movements, serial movements and cost history went before their posting lines.
    // Supplier-return lines go before the original purchase lines, then the purchase headers.
    if (await tenantColumnExists(tx, 'purchase_items', 'original_purchase_item_id')) {
      await tx.execute(sql`DELETE FROM purchase_items WHERE tenant_id = ${tenantId} AND original_purchase_item_id IS NOT NULL`)
    }
    await tx.delete(purchaseItems).where(eq(purchaseItems.tenantId, tenantId))
    await tx.delete(purchases).where(eq(purchases.tenantId, tenantId))
    for (const table of [
      'purchase_receipt_items', 'purchase_receipts',
      'supplier_quotation_items', 'supplier_quotations',
      'purchase_order_items', 'purchase_orders',
      'purchase_requisition_items', 'purchase_requisitions',
    ]) {
      await deleteTenantTableIfExists(tx, table, tenantId)
    }
    await tx.delete(suppliers).where(eq(suppliers.tenantId, tenantId))

    // 10. Held sales
    await tx.delete(heldSales).where(eq(heldSales.tenantId, tenantId))

    // 11. The online payments of the company, then the payments, the sale
    // items and the sales.
    //
    // The rows of the gateway come first: they name the sale and the payment
    // they belong to, so the sale cannot go before them.
    await tx.delete(gatewayTransactions).where(eq(gatewayTransactions.tenantId, tenantId))
    await tx.delete(payments).where(eq(payments.tenantId, tenantId))
    await tx.delete(saleItems).where(eq(saleItems.tenantId, tenantId))
    await tx.delete(sales).where(eq(sales.tenantId, tenantId))
    // Station 5.8 (023): the delivery platforms and their terms name the orders
    // and the invoices that were removed above, the people of the company and
    // the branches. The terms go first: they name the platforms. A historical
    // database can predate the station.
    await deleteTenantTableIfExists(tx, 'restaurant_delivery_platform_branches', tenantId)
    await deleteTenantTableIfExists(tx, 'restaurant_delivery_platforms', tenantId)
    await deleteTenantRows(tx, SHIFT_AND_PROFILE_TABLES, tenantId)
    await deleteTenantTableIfExists(tx, 'sales_order_items', tenantId)
    await deleteTenantTableIfExists(tx, 'sales_orders', tenantId)

    // 12. Work order data. The core returns and the appointments name the
    // work orders (and the appointments the vehicles), so they go first.
    await tx.delete(coreReturns).where(eq(coreReturns.tenantId, tenantId))
    await tx.delete(appointments).where(eq(appointments.tenantId, tenantId))
    await tx.delete(workOrderAssignmentHistory).where(eq(workOrderAssignmentHistory.tenantId, tenantId))
    await tx.delete(workOrderParts).where(eq(workOrderParts.tenantId, tenantId))
    await tx.delete(workOrderServices).where(eq(workOrderServices.tenantId, tenantId))
    await tx.delete(workOrders).where(eq(workOrders.tenantId, tenantId))

    // 14. Vehicles
    await tx.delete(vehicleOwnershipHistory).where(eq(vehicleOwnershipHistory.tenantId, tenantId))
    await tx.delete(vehicles).where(eq(vehicles.tenantId, tenantId))
    await tx.delete(vehicleTypeDiagramViews).where(
      sql`${vehicleTypeDiagramViews.vehicleTypeId} IN (SELECT id FROM ${vehicleTypes} WHERE tenant_id = ${tenantId})`
    )
    await tx.delete(vehicleTypes).where(eq(vehicleTypes.tenantId, tenantId))

    // 16. Services
    await tx.delete(laborGuides).where(eq(laborGuides.tenantId, tenantId))
    await tx.delete(serviceTypes).where(eq(serviceTypes.tenantId, tenantId))
    await tx.delete(serviceTypeGroups).where(eq(serviceTypeGroups.tenantId, tenantId))

    // 17. Items & Categories
    await tx.delete(partCompatibility).where(eq(partCompatibility.tenantId, tenantId))
    for (const table of ['recipe_ingredients', 'recipes', 'item_units', 'units_of_measure']) {
      await deleteTenantTableIfExists(tx, table, tenantId)
    }
    await tx.delete(items).where(eq(items.tenantId, tenantId))
    await tx.delete(categories).where(eq(categories.tenantId, tenantId))

    // 18. Customers
    await tx.delete(customerCreditTransactions).where(eq(customerCreditTransactions.tenantId, tenantId))
    await tx.delete(customers).where(eq(customers.tenantId, tenantId))

    // 19. Settings
    await tx.delete(settings).where(eq(settings.tenantId, tenantId))

    // 20. Storage alerts & lockout events
    await tx.delete(storageAlerts).where(eq(storageAlerts.tenantId, tenantId))
    await tx.delete(lockoutEvents).where(eq(lockoutEvents.tenantId, tenantId))

    // 21. The staff file of the company (station 4.13, T072).
    //
    // The rows of the staff file name the members of the staff of the
    // company, so they go before the members themselves. The context of the
    // company is set first, inside the transaction that is already open: the
    // rows of the staff file carry a FORCED policy, and a statement without
    // the context of the company would remove nothing.
    //
    // The claims of the reminders and the inbox records they published go
    // with them: the cleanup trigger of the station removes the inbox record
    // of a claim, and the guard of the individual removal is never called
    // here (the erasure of a company is not the removal of a document).
    // The context of the company was set at the start of the transaction.
    await tx.delete(staffDocumentReminders).where(eq(staffDocumentReminders.tenantId, tenantId))
    await tx.delete(staffDocuments).where(eq(staffDocuments.tenantId, tenantId))

    // 22. Users
    await tx.delete(users).where(eq(users.tenantId, tenantId))

    // The dealers (named by the users, removed above) name a warehouse; the
    // warehouses are named by the stock, the movements, the sales and the
    // register profiles, all removed above.
    await tx.execute(sql`DELETE FROM dealers WHERE tenant_id = ${tenantId}`)
    await tx.execute(sql`DELETE FROM warehouses WHERE tenant_id = ${tenantId}`)

    // 23. Tenant usage
    await tx.delete(tenantUsage).where(eq(tenantUsage.tenantId, tenantId))

    // 23. Account-level money records (wallet ledger, deposits, card payments) outlive the
    // company: detach them from its subscription instead of deleting them
    // (the same statements as detachBillingHistory, for every subscription of the tenant)
    const tenantSubscriptionIds = sql`(SELECT id FROM subscriptions WHERE tenant_id = ${tenantId})`
    await tx.execute(sql`UPDATE payhere_transactions SET subscription_id = NULL, status = CASE WHEN status = 'pending' THEN 'cancelled'::payhere_transaction_status ELSE status END, status_message = CASE WHEN status = 'pending' THEN 'Cancelled: the company was deleted' ELSE status_message END, updated_at = now() WHERE subscription_id IN ${tenantSubscriptionIds}`)
    await tx.execute(sql`UPDATE gateway_transactions SET subscription_id = NULL, status = CASE WHEN status = 'pending' THEN 'cancelled'::gateway_transaction_status ELSE status END, updated_at = now() WHERE subscription_id IN ${tenantSubscriptionIds}`)
    await tx.execute(sql`UPDATE credit_transactions SET subscription_id = NULL WHERE subscription_id IN ${tenantSubscriptionIds}`)
    await tx.execute(sql`UPDATE payment_deposits SET subscription_id = NULL WHERE subscription_id IN ${tenantSubscriptionIds}`)

    // 24. Subscriptions
    await tx.delete(subscriptions).where(eq(subscriptions.tenantId, tenantId))

    // 25. Account-tenant memberships
    await tx.delete(accountTenants).where(eq(accountTenants.tenantId, tenantId))

    // 26. Finally delete the tenant
    await tx.delete(tenants).where(eq(tenants.id, tenantId))
  })

  // Everything below happens AFTER the commit: the counter of the company is
  // forgotten by the cache, and the objects of the staff file that the listing
  // returned are removed (only when the caller asked for it). A failure of the
  // removal never brings the company back: the cleanup of the bucket finds the
  // objects that are left.
  invalidateStorageCache(tenantId)

  if (staffDocumentKeys.length > 0) {
    try {
      await deleteTenantFileKeys(staffDocumentKeys)
    } catch (r2Error) {
      logError('billing/delete-tenant', r2Error, { tenantId })
    }
  }
}
