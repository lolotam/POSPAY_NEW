import { and, eq, isNull, sql } from 'drizzle-orm'
import { getChecklistForBodyType } from '@/lib/data/default-checklists'
import { defaultVehicleTypes } from '@/lib/data/default-vehicle-types'
import {
  inspectionCategories,
  inspectionChecklistItems,
  inspectionTemplates,
  vehicleTypes,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

// A raw (non-tenant) db handle. Only `execute` and `transaction` are used.
type SystemSeedDb = Pick<TenantDb, 'execute' | 'transaction'>

export interface SystemVehicleSeedResult {
  seeded: boolean
}

/**
 * Seeds the global vehicle types, inspection templates, categories and checklist items
 * (rows with tenant_id NULL, visible to every tenant).
 *
 * Tenant sessions can only read these rows (see drizzle/0123_shared_row_write_policies.sql),
 * so this must run on a privileged connection (superuser or BYPASSRLS), never inside
 * withTenant. It is idempotent: it does nothing when global defaults already exist.
 */
export async function seedSystemVehicleDefaults(executor: SystemSeedDb): Promise<SystemVehicleSeedResult> {
  const privilege = await executor.execute(
    sql`SELECT rolsuper OR rolbypassrls AS privileged FROM pg_roles WHERE rolname = current_user`
  )
  const privilegeRow = privilege.rows[0] as { privileged?: boolean } | undefined
  if (privilegeRow?.privileged !== true) {
    throw new Error('seedSystemVehicleDefaults must run on a privileged connection (superuser or BYPASSRLS)')
  }

  return executor.transaction(async (tx) => {
    const existing = await tx
      .select({ id: vehicleTypes.id })
      .from(vehicleTypes)
      .where(and(eq(vehicleTypes.isSystemDefault, true), isNull(vehicleTypes.tenantId)))
      .limit(1)
    if (existing.length > 0) {
      return { seeded: false }
    }

    // No diagrams: tenants upload their own images.
    for (const typeData of defaultVehicleTypes) {
      const [newType] = await tx.insert(vehicleTypes).values({
        tenantId: null,
        name: typeData.name,
        bodyType: typeData.bodyType,
        description: typeData.description,
        wheelCount: typeData.wheelCount,
        isSystemDefault: true,
        isActive: true,
      }).returning()

      const checklist = getChecklistForBodyType(typeData.bodyType)

      const [newTemplate] = await tx.insert(inspectionTemplates).values({
        tenantId: null,
        vehicleTypeId: newType.id,
        name: checklist.name,
        description: checklist.description,
        inspectionType: 'check_in',
        isDefault: true,
        isActive: true,
      }).returning()

      for (let catIndex = 0; catIndex < checklist.categories.length; catIndex++) {
        const category = checklist.categories[catIndex]

        const [newCategory] = await tx.insert(inspectionCategories).values({
          tenantId: null,
          templateId: newTemplate.id,
          name: category.name,
          sortOrder: catIndex,
        }).returning()

        for (let itemIndex = 0; itemIndex < category.items.length; itemIndex++) {
          const item = category.items[itemIndex]

          await tx.insert(inspectionChecklistItems).values({
            tenantId: null,
            categoryId: newCategory.id,
            itemName: item.itemName,
            itemType: item.itemType,
            options: item.options || [],
            isRequired: item.isRequired,
            sortOrder: itemIndex,
          })
        }
      }
    }

    return { seeded: true }
  })
}
