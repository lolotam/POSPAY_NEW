// Cascade delete all tenant data in FK-safe order
// Shared between company DELETE route and enforce-subscriptions cron

import { db } from '@/lib/db'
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
} from '@/lib/db/schema'
import { eq, sql } from 'drizzle-orm'
import { assertNoUnsettledOnlinePayments } from '@/lib/payments/gateways/tenant-online-payments'

export async function cascadeDeleteTenant(tenantId: string): Promise<void> {
  await db.transaction(async (tx) => {
    // The lock order of the billing paths is
    //   accounts -> subscriptions -> tenants -> pending_companies ->
    //   gateway_transactions -> payment_deposits
    // The subscription and the tenant come before the money records, so the
    // detach of the card payments and the deposits below cannot cross the
    // confirmation of a payment or the approval of a deposit.
    await tx.execute(sql`SELECT id FROM subscriptions WHERE tenant_id = ${tenantId} FOR UPDATE`)
    await tx.execute(sql`SELECT id FROM tenants WHERE id = ${tenantId} FOR UPDATE`)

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
    // TEMPORARY: the three tables are created by the draft of the station
    // (docs/pospay/specs/salon-4-5-migration.draft.sql), which is not numbered
    // yet. A database that has not run it has no such table, and there is
    // nothing of the company to delete there. The guard goes away when the PM
    // assigns the number, exactly like the guard of station 4.4 did.
    //
    // The guard reads the tables that are really there instead of counting
    // them: a draft that stopped halfway (one table created, the next one
    // missing) used to answer a count below three, and the ledger of the
    // company was then left behind while the rules, the sales and the people
    // it points at were deleted. Every table that exists is emptied, in the
    // order of the foreign keys.
    const salonCommissionTables = await tx.execute(sql`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN (
          'salon_commission_entries',
          'salon_commission_periods',
          'salon_commission_activations'
        )
    `)
    const salonCommissionRows = (salonCommissionTables as unknown as {
      rows?: Array<{ table_name?: unknown }>
    }).rows
    const salonCommissionTableNames = new Set(
      (salonCommissionRows ?? []).map((row) => String(row.table_name)),
    )
    if (salonCommissionTableNames.has('salon_commission_entries')) {
      await tx.delete(salonCommissionEntries).where(eq(salonCommissionEntries.tenantId, tenantId))
    }
    if (salonCommissionTableNames.has('salon_commission_periods')) {
      await tx.delete(salonCommissionPeriods).where(eq(salonCommissionPeriods.tenantId, tenantId))
    }
    if (salonCommissionTableNames.has('salon_commission_activations')) {
      await tx.delete(salonCommissionActivations).where(eq(salonCommissionActivations.tenantId, tenantId))
    }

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
    await tx.delete(kitchenOrderItems).where(eq(kitchenOrderItems.tenantId, tenantId))
    await tx.delete(kitchenOrders).where(eq(kitchenOrders.tenantId, tenantId))
    await tx.delete(restaurantOrderItems).where(eq(restaurantOrderItems.tenantId, tenantId))
    await tx.delete(restaurantOrders).where(eq(restaurantOrders.tenantId, tenantId))
    await tx.delete(modifiers).where(eq(modifiers.tenantId, tenantId))
    await tx.delete(modifierGroups).where(eq(modifierGroups.tenantId, tenantId))
    await tx.delete(restaurantTables).where(eq(restaurantTables.tenantId, tenantId))

    // 8. Day end sessions
    await tx.delete(dayEndSessions).where(eq(dayEndSessions.tenantId, tenantId))

    // 9. Purchases & Suppliers
    await tx.delete(purchaseItems).where(eq(purchaseItems.tenantId, tenantId))
    await tx.delete(purchases).where(eq(purchases.tenantId, tenantId))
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

    // 12. Work order data
    await tx.delete(workOrderAssignmentHistory).where(eq(workOrderAssignmentHistory.tenantId, tenantId))
    await tx.delete(workOrderParts).where(eq(workOrderParts.tenantId, tenantId))
    await tx.delete(workOrderServices).where(eq(workOrderServices.tenantId, tenantId))
    await tx.delete(workOrders).where(eq(workOrders.tenantId, tenantId))

    // 13. Core returns
    await tx.delete(coreReturns).where(eq(coreReturns.tenantId, tenantId))

    // 14. Vehicles
    await tx.delete(vehicleOwnershipHistory).where(eq(vehicleOwnershipHistory.tenantId, tenantId))
    await tx.delete(vehicles).where(eq(vehicles.tenantId, tenantId))
    await tx.delete(vehicleTypeDiagramViews).where(
      sql`${vehicleTypeDiagramViews.vehicleTypeId} IN (SELECT id FROM ${vehicleTypes} WHERE tenant_id = ${tenantId})`
    )
    await tx.delete(vehicleTypes).where(eq(vehicleTypes.tenantId, tenantId))

    // 15. Appointments
    await tx.delete(appointments).where(eq(appointments.tenantId, tenantId))

    // 16. Services
    await tx.delete(laborGuides).where(eq(laborGuides.tenantId, tenantId))
    await tx.delete(serviceTypes).where(eq(serviceTypes.tenantId, tenantId))
    await tx.delete(serviceTypeGroups).where(eq(serviceTypeGroups.tenantId, tenantId))

    // 17. Items & Categories
    await tx.delete(partCompatibility).where(eq(partCompatibility.tenantId, tenantId))
    await tx.delete(stockMovements).where(eq(stockMovements.tenantId, tenantId))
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

    // 21. Users
    await tx.delete(users).where(eq(users.tenantId, tenantId))

    // 22. Tenant usage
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
}
