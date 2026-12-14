import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { inspectionTemplates, vehicleTypes } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { equivalentVehicleTypeIds, type VehicleTypeIdentity } from './vehicle-type-identity'

/** The kind of inspection a template belongs to. */
export type InspectionTemplateType = (typeof inspectionTemplates.inspectionType.enumValues)[number]

/** The template a new inspection of a vehicle takes by default. */
export interface ResolvedInspectionTemplate {
  id: string
  /** The vehicle type the template names, or null when it names none. */
  vehicleTypeId: string | null
  /** The types that describe the same type as the type of the vehicle. */
  equivalentVehicleTypeIds: string[]
}

/** The vehicle types a company sees: its own rows and the system defaults. */
async function visibleVehicleTypes(
  db: TenantDb,
  tenantId: string,
): Promise<Array<typeof vehicleTypes.$inferSelect>> {
  return db.query.vehicleTypes.findMany({
    where: and(
      or(isNull(vehicleTypes.tenantId), eq(vehicleTypes.tenantId, tenantId)),
      eq(vehicleTypes.isActive, true),
    ),
    orderBy: (types, { asc }) => [asc(types.name)],
  })
}

/**
 * The default inspection template of a vehicle.
 *
 * The template of the type of the vehicle comes first. A vehicle of the copy
 * of a company takes the template of the row of the system defaults that
 * describes the same type, and a template that names no vehicle type applies
 * to every vehicle.
 */
export async function resolveDefaultInspectionTemplate(
  db: TenantDb,
  options: {
    vehicleType: VehicleTypeIdentity
    inspectionType: InspectionTemplateType
    tenantId: string
  },
): Promise<ResolvedInspectionTemplate | null> {
  const { vehicleType, inspectionType, tenantId } = options

  const visible = await visibleVehicleTypes(db, tenantId)
  const equivalents = equivalentVehicleTypeIds(vehicleType, visible)

  const usable = and(
    eq(inspectionTemplates.inspectionType, inspectionType),
    eq(inspectionTemplates.isDefault, true),
    eq(inspectionTemplates.isActive, true),
    or(isNull(inspectionTemplates.tenantId), eq(inspectionTemplates.tenantId, tenantId)),
  )

  // The template of the type of the vehicle itself.
  const exact = await db.query.inspectionTemplates.findFirst({
    where: and(usable, eq(inspectionTemplates.vehicleTypeId, vehicleType.id)),
  })
  if (exact) {
    return { id: exact.id, vehicleTypeId: exact.vehicleTypeId, equivalentVehicleTypeIds: equivalents }
  }

  // The template of the row of the system defaults that describes the same type.
  if (equivalents.length > 0) {
    const inherited = await db.query.inspectionTemplates.findFirst({
      where: and(usable, inArray(inspectionTemplates.vehicleTypeId, equivalents)),
      orderBy: (templates, { asc }) => [asc(templates.name)],
    })
    if (inherited) {
      return { id: inherited.id, vehicleTypeId: inherited.vehicleTypeId, equivalentVehicleTypeIds: equivalents }
    }
  }

  // A template that names no vehicle type applies to every vehicle. The
  // template of the company comes before the shared one.
  const own = await db.query.inspectionTemplates.findFirst({
    where: and(usable, isNull(inspectionTemplates.vehicleTypeId), eq(inspectionTemplates.tenantId, tenantId)),
    orderBy: (templates, { asc }) => [asc(templates.name)],
  })
  if (own) {
    return { id: own.id, vehicleTypeId: null, equivalentVehicleTypeIds: equivalents }
  }

  const sharedTemplate = await db.query.inspectionTemplates.findFirst({
    where: and(usable, isNull(inspectionTemplates.vehicleTypeId), isNull(inspectionTemplates.tenantId)),
    orderBy: (templates, { asc }) => [asc(templates.name)],
  })
  if (sharedTemplate) {
    return { id: sharedTemplate.id, vehicleTypeId: null, equivalentVehicleTypeIds: equivalents }
  }

  return null
}
