// Atomically creates seed data for a new company during setup wizard
import { eq, and, sql } from 'drizzle-orm'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import {
  tenants,
  warehouses,
  categories,
  items,
  posProfiles,
  posProfilePaymentMethods,
  posProfileUsers,
  userWarehouses,
  restaurantTables,
  serviceTypeGroups,
  serviceTypes,
  chartOfAccounts,
  accountingSettings,
  cancellationReasons,
  fiscalYears,
  costCenters,
  bankAccounts as bankAccountsTable,
  vehicleTypes,
  inspectionTemplates,
  inspectionCategories,
  inspectionChecklistItems,
  insuranceCompanies,
  letterHeads,
  printTemplates,
  modesOfPayment,
  salaryComponents,
} from '@/lib/db/schema'
import { getChartOfAccountsForBusinessType, SYSTEM_ACCOUNT_DEFAULTS, type AccountTemplate } from '@/lib/accounting/default-coa'
import type { AppLocale } from '@/i18n/config'
import type { TenantDb } from '@/lib/db/tenant-context'
import { lockRowsNamingUrl } from '@/lib/files/reuse-lock'
import { provisionSalonWamdMode, resolveBankAccountId } from '@/lib/accounting/modes-of-payment'
import enOnboarding from '../../../messages/en/onboarding.json'
import arOnboarding from '../../../messages/ar/onboarding.json'
import {
  getCancellationReasonsForBusinessType,
  defaultVehicleTypes,
  defaultInspectionTemplates,
  defaultInsuranceCompanies,
  printTemplateDocumentTypes,
  salonCategories,
  salonServices,
} from './seed-data'
import type { ServiceGroupSeed } from './seed-data'
import { categoryNameKey, dedupeCategoryNames, normalizeCategoryName } from './category-name'
import { isRealCalendarDate } from './fiscal-year'
import { getDefaultBranch, resolveBranchForNewProfile } from '@/lib/branches'
import { posProfileInsert, warehouseInsert } from '@/lib/branches/inserts'
import { COMPANY_SCOPE, requireBranchAccess } from '@/lib/branches/scope'
import { HierarchyConflictError } from '@/lib/branches/errors'
import { tenantNamespaceLockKey } from '@/lib/uom/locks'

export interface WarehouseInput {
  name: string
  code: string
  address?: string
  phone?: string
  email?: string
  isDefault: boolean
}

export interface BankAccountInput {
  accountName: string
  bankName?: string
  accountNumber?: string
  branchCode?: string
  isDefault: boolean
}

/**
 * The product-supplied initial values of a new company, in the language of
 * the setup screen that provisioned it.
 *
 * The letter head, the print templates and the footer are written once, when
 * the company is created, and they are tenant content afterwards: an edited
 * default keeps the text the company gave it.
 */
export interface SetupSeedDefaults {
  /** The name of the letter head a new company starts with. */
  letterHeadName: string
  /** The prefix of the name of every print template a new company starts with. */
  templatePrefix: string
  /** The sentence the footer of the letter head a new company starts with carries. */
  footerThankYou: string
  /** The name of a document type, in the language of the setup screen. */
  documentTypeName: (documentType: string, fallback: string) => string
}

/**
 * The initial values of a new company, in the given language.
 *
 * The language is the validated locale of the setup screen that provisioned
 * the company. Arabic is the product default, so a company provisioned
 * without a language starts in Arabic.
 */
export function setupSeedDefaults(locale: AppLocale = 'ar'): SetupSeedDefaults {
  const messages = locale === 'en' ? enOnboarding.seed : arOnboarding.seed
  const documentTypes = messages.documentTypes as Record<string, string>

  return {
    letterHeadName: messages.letterHeadName,
    templatePrefix: messages.templatePrefix,
    footerThankYou: messages.footerThankYou,
    documentTypeName: (documentType, fallback) => documentTypes[documentType] ?? fallback,
  }
}

export interface SetupWizardData {
  // Step 1: Business Profile
  taxRate?: number
  taxInclusive?: boolean
  logoUrl?: string
  timezone?: string
  // The unnumbered template was removed: it wrote a NULL account number
  // into a NOT NULL column. Only the numbered template is left.
  coaTemplate: 'numbered'
  fiscalYearStart?: string
  fiscalYearEnd?: string
  fiscalYearName?: string

  // Step 2: Business-type specific
  selectedCategories: string[]
  /** Set once the category lists offered their defaults, so a list the user emptied stays empty. */
  categoriesOffered?: boolean
  // Restaurant specific
  numberOfTables?: number
  tableAreas?: string[]
  // Auto service specific
  selectedServiceGroups?: ServiceGroupSeed[]
  defaultLaborRate?: number

  // Step 3: Warehouses (multiple)
  warehouses?: WarehouseInput[]
  // Backward compat: single warehouse name
  warehouseName?: string

  // Step 4: Cost Centers & Accounting
  costCenters?: string[]
  defaultCostCenter?: string        // Name of the cost center to mark as default
  bankAccounts?: BankAccountInput[] // Bank accounts to create during setup
  accountOverrides?: Record<string, string> // Maps setting key to account number (overrides SYSTEM_ACCOUNT_DEFAULTS)

  // Step 5: POS & Payments
  paymentMethods: string[]
  posProfileName: string
  receiptFormat: string
  posWarehouseName?: string          // Selected warehouse for POS profile
  posCostCenter?: string             // Selected cost center for POS profile

  // Step 6: Document Settings
  invoicePrefix?: string
  invoiceStartNumber?: number
  quotationPrefix?: string
  quotationStartNumber?: number
  defaultTerms?: string
  defaultNotes?: string

  // Step 7: Employees & HR
  employeeStructure?: 'basic' | 'advanced' | 'none'
  payrollCycle?: 'weekly' | 'biweekly' | 'monthly'
  leavePolicy?: 'minimal' | 'standard' | 'generous'
  defaultSalaryStructure?: 'fixed' | 'commission' | 'hybrid'

  // Step 8: Team Invites
  teamInvites?: Array<{
    email: string
    role: string
  }>

  // Step 9: Sales Commissions
  commissionEnabled?: boolean
  commissionStructure?: 'percentage' | 'fixed' | 'tiered'
  defaultCommissionRate?: number
  commissionCalculation?: 'revenue' | 'profit' | 'quantity'

  // Step 10: Loyalty Program
  enableLoyalty?: boolean
  loyaltyProgramName?: string
  loyaltyCollectionFactor?: number
  loyaltyConversionFactor?: number
  loyaltyMinRedemption?: number
  loyaltyExpire?: boolean
  loyaltyExpiryDays?: number

  // Step 11: Notifications
  enableNotifications?: boolean
  smsProvider?: string
  smsConfig?: Record<string, string>
  enabledNotificationTriggers?: string[]

  // Step 12: Users & Permissions
  users?: Array<{
    email: string
    role: string
    sendInvite: boolean
  }>

}

export async function createSeedData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  businessType: string,
  data: SetupWizardData,
  tenantCurrency?: string,
  ownerUserId?: string,
  // The language of the setup screen that provisioned the company. It decides
  // the language of the product-supplied initial values (the letter head, the
  // print templates and the footer) written below.
  locale?: AppLocale
) {
  // 1. Update tenant settings
  const tenantUpdate: Record<string, unknown> = {
    setupCompletedAt: new Date(),
    updatedAt: new Date(),
  }
  // The logo comes from the request body, so it is proven before the company
  // stores it: it has to be an address of the storage of this deployment that
  // a trusted row of this company names, and every row that names it is locked.
  // A URL no trusted row names is refused, so the setup can no longer plant a
  // row that later "proves" an object of another company.
  if (data.logoUrl) {
    const proven = await lockRowsNamingUrl(tx as unknown as TenantDb, tenantId, data.logoUrl)
    if (!proven) {
      throw new Error('INVALID_LOGO_URL')
    }
    tenantUpdate.logoUrl = proven
  }
  if (data.taxRate !== undefined) tenantUpdate.taxRate = String(data.taxRate)
  if (data.taxInclusive !== undefined) tenantUpdate.taxInclusive = data.taxInclusive
  if (data.timezone) tenantUpdate.timezone = data.timezone

  await tx.update(tenants).set(tenantUpdate).where(eq(tenants.id, tenantId))

  // 2. Create warehouses (multiple or single for backward compat)
  //    The seeded stock locations and registers join the default branch of the
  //    tenant, read under the hierarchy lock the caller holds.
  const defaultBranch = await getDefaultBranch(tx as unknown as TenantDb, tenantId)
  if (!defaultBranch || !defaultBranch.isActive) {
    // A NULL branch link would leave the seeded rows unlinked, and station
    // 1.8 refuses unlinked rows. The setup refuses the write instead.
    throw new HierarchyConflictError(
      'HIERARCHY_NOT_READY',
      'This company has no active default branch yet. Create one before completing the setup.'
    )
  }
  const defaultBranchId = defaultBranch.id
  // Station 0189: follow accounting_settings -> tenant_usage (slot 12) before
  // any tracked seed row is written, because seedChartOfAccounts removes and
  // recreates accounting_settings for this tenant.
  await tx.select({ id: accountingSettings.id })
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .for('update')
    .limit(1)
  const defaultWarehouse = await seedWarehouses(tx, tenantId, data, defaultBranchId)

  // 3. Create categories (deduplicated)
  //    A salon always gets its service categories, even when the setup step
  //    was skipped, so its catalog is never empty.
  const selectedCats = data.selectedCategories || []
  const cats =
    businessType === 'salon'
      ? [...salonCategories.filter(c => c.selected).map(c => c.name), ...selectedCats]
      : selectedCats
  //    The names are trimmed, the empty ones are dropped, and the rest are
  //    deduplicated whatever their case or spacing: the first spelling wins,
  //    so a salon's own default spelling is kept. The list is walked once, so
  //    a long list of names stays linear.
  const uniqueCats = dedupeCategoryNames(cats)
  const createdCategories: { id: string; name: string }[] = []
  if (uniqueCats.length > 0) {
    const rows = await tx.insert(categories).values(
      uniqueCats.map((name: string) => ({
        tenantId,
        name,
        isActive: true,
      }))
    ).returning()
    createdCategories.push(...rows.map((row: { id: string; name: string }) => ({ id: row.id, name: row.name })))
  }

  // 3a. Salon service catalog: the sample services are items without stock
  //     tracking. The service kind and duration arrive with station 4.2.
  if (businessType === 'salon') {
    await seedSalonServices(tx, tenantId, createdCategories)
  }

  // 4. Create POS profile linked to default warehouse
  // Station 1.9, K6: the seed runs as the company (the setup path), so every
  // branch of the company is writable for it.
  requireBranchAccess(COMPANY_SCOPE, defaultWarehouse.branchId ?? defaultBranchId)

  const [posProfile] = await tx.insert(posProfiles).values(posProfileInsert({
    tenantId,
    name: data.posProfileName || 'Default POS',
    code: 'DEFAULT',
    isDefault: true,
    warehouseId: defaultWarehouse.id,
    branchId: defaultWarehouse.branchId ?? defaultBranchId,
    receiptPrintFormat: data.receiptFormat || '80mm',
    status: 'active',
  })).returning()

  // 5. Create payment methods for POS profile
  const methods = data.paymentMethods || ['cash']
  if (methods.length > 0) {
    await tx.insert(posProfilePaymentMethods).values(
      methods.map((method: string, index: number) => ({
        tenantId,
        posProfileId: posProfile.id,
        paymentMethod: method,
        isDefault: index === 0,
        sortOrder: index,
      }))
    )
  }

  // 5b. Assign the owner to the POS profile and to the default warehouse
  if (ownerUserId) {
    await tx.insert(posProfileUsers).values({
      tenantId,
      posProfileId: posProfile.id,
      userId: ownerUserId,
      isDefault: true,
    })
    // QA (auto service): a screen that lists the warehouses of the person
    // (`userOnly`) found none for the owner of a new company.
    await tx.insert(userWarehouses).values({ tenantId, userId: ownerUserId, warehouseId: defaultWarehouse.id })
  }

  // 6. Business-type specific setup
  if (businessType === 'restaurant' && data.numberOfTables) {
    const clampedTables = Math.min(Math.max(1, data.numberOfTables), 200)
    // The areas that are given are cleaned up, and the default area is used
    // when none is left: an empty list of areas would seed no table at all.
    const areas = (data.tableAreas || []).map(area => area.trim()).filter(Boolean)
    const tableAreas = areas.length > 0 ? areas : ['Main Hall']
    await createRestaurantTables(tx, tenantId, clampedTables, tableAreas)
  }

  if (businessType === 'auto_service') {
    if (data.selectedServiceGroups) {
      await createAutoServiceTypes(tx, tenantId, data.selectedServiceGroups, data.defaultLaborRate)
    }
    // Seed vehicle types, inspection templates, insurance companies
    await seedAutoServiceDefaults(tx, tenantId)
  }

  if (businessType === 'dealership') {
    // Dealerships also need vehicle types + service center defaults
    await seedDealershipDefaults(tx, tenantId)
    // If service groups selected during setup, create service types
    if (data.selectedServiceGroups && data.selectedServiceGroups.length > 0) {
      await createAutoServiceTypes(tx, tenantId, data.selectedServiceGroups, data.defaultLaborRate)
    }
  }

  // 7. Chart of Accounts (always create chart of accounts)
  await seedChartOfAccounts(tx, tenantId, businessType, tenantCurrency || DEFAULT_CURRENCY_CODE, data.accountOverrides)

  // 7a. Modes of Payment (always created — Cash, Bank Transfer, Credit Card, Cheque)
  await seedModesOfPayment(tx, tenantId)

  // 8. Fiscal year (always created — defaults to Jan 1 – Dec 31 current year)
  await seedFiscalYear(tx, tenantId, data)

  // 9. Cost centers (always created — defaults to "Main" if none provided)
  const centers = (data.costCenters || []).map(n => n.trim()).filter(Boolean)
  const centersToCreate = centers.length > 0 ? centers : ['Main']
  const createdCostCenters = await seedCostCenters(tx, tenantId, centersToCreate)

  // 9a. Set default cost center in accounting_settings (always — first one if not specified)
  if (createdCostCenters.length > 0) {
    const defaultCC = (data.defaultCostCenter
      ? createdCostCenters.find(c => c.name.trim().toLowerCase() === data.defaultCostCenter!.trim().toLowerCase())
      : null) || createdCostCenters[0]
    if (defaultCC) {
      await tx.update(accountingSettings)
        .set({ defaultCostCenterId: defaultCC.id })
        .where(eq(accountingSettings.tenantId, tenantId))
    }
  }

  // 9b. Create bank accounts — each gets its own COA leaf under "Bank Accounts" group (#1120)
  if (data.bankAccounts && data.bankAccounts.length > 0) {
    // Find the "Bank Accounts" group (#1120)
    const bankGroup = await tx.query.chartOfAccounts.findFirst({
      where: and(
        eq(chartOfAccounts.tenantId, tenantId),
        eq(chartOfAccounts.accountNumber, '1120'),
        eq(chartOfAccounts.isGroup, true)
      ),
    })

    let nextAccountNum = 1121
    let defaultBankCoaId: string | null = null

    for (const ba of data.bankAccounts) {
      if (!ba.accountName?.trim()) continue

      let coaAccountId: string | null = null

      if (bankGroup) {
        // Create a COA leaf entry for this bank account
        const [coaEntry] = await tx.insert(chartOfAccounts).values({
          tenantId,
          name: ba.accountName.trim(),
          accountNumber: String(nextAccountNum),
          rootType: 'asset',
          accountType: 'bank',
          isGroup: false,
          isSystemAccount: false,
          parentId: bankGroup.id,
        }).returning()

        coaAccountId = coaEntry.id
        nextAccountNum++

        // Track the default bank's COA ID
        if (ba.isDefault || !defaultBankCoaId) {
          defaultBankCoaId = coaEntry.id
        }
      }

      await tx.insert(bankAccountsTable).values({
        tenantId,
        accountName: ba.accountName.trim(),
        bankName: ba.bankName?.trim() || null,
        accountNumber: ba.accountNumber?.trim() || null,
        branchCode: ba.branchCode?.trim() || null,
        accountId: coaAccountId,
        isDefault: ba.isDefault,
      })
    }

    // Set defaultBankAccountId in accounting settings
    if (defaultBankCoaId) {
      await tx.update(accountingSettings)
        .set({ defaultBankAccountId: defaultBankCoaId })
        .where(eq(accountingSettings.tenantId, tenantId))
    }
  }

  // 9c. Update POS profile with selected warehouse and cost center
  {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const posUpdate: any = {}

    if (data.posWarehouseName) {
      // Use case-insensitive match via SQL lower() to handle name casing differences
      const selectedWarehouse = await tx.query.warehouses.findFirst({
        where: and(
          eq(warehouses.tenantId, tenantId),
          sql`lower(trim(${warehouses.name})) = lower(trim(${data.posWarehouseName}))`
        ),
      })
      if (selectedWarehouse) {
        posUpdate.warehouseId = selectedWarehouse.id
        // The register follows its stock location, and a stock location
        // without an active branch is refused like in every other writer:
        // the branch of the profile would otherwise be NULL or inactive, and
        // the shift could never open on it.
        posUpdate.branchId = await resolveBranchForNewProfile(
          tx as unknown as TenantDb,
          tenantId,
          selectedWarehouse.id
        )
      }
    }

    // Always try to assign a cost center — fall back to default or first created
    if (createdCostCenters.length > 0) {
      const selectedCC = data.posCostCenter
        ? createdCostCenters.find(c => c.name.trim().toLowerCase() === data.posCostCenter!.trim().toLowerCase())
        : null
      posUpdate.costCenterId = selectedCC?.id || createdCostCenters[0].id
    }

    if (Object.keys(posUpdate).length > 0) {
      requireBranchAccess(COMPANY_SCOPE, posProfile.branchId)

      await tx.update(posProfiles)
        .set(posUpdate)
        .where(and(eq(posProfiles.id, posProfile.id), eq(posProfiles.tenantId, tenantId)))
    }
  }

  // 10. Letter head & print templates
  const tenantInfo = await tx.query.tenants.findFirst({ where: eq(tenants.id, tenantId) })
  await seedLetterHeadAndTemplates(tx, tenantId, tenantInfo, defaultWarehouse, locale)

  // 11. Cancellation reasons
  await seedCancellationReasons(tx, tenantId, businessType)

  // 12. Default "Basic" salary component
  await seedSalaryComponents(tx, tenantId)

  return {
    warehouseId: defaultWarehouse.id,
    posProfileId: posProfile.id,
  }
}

// ==================== WAREHOUSES ====================

/** The code, or the code with -2, -3... when one equal to it ignoring case is taken. */
function uniqueCode(code: string, used: Set<string>): string {
  let candidate = code
  for (let n = 2; used.has(candidate.toLowerCase()); n++) {
    const suffix = '-' + n
    candidate = code.slice(0, 50 - suffix.length) + suffix
  }
  used.add(candidate.toLowerCase())
  return candidate
}

async function seedWarehouses(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  data: SetupWizardData,
  branchId: string
) {
  // Support both multi-warehouse and single warehouse (backward compat)
  if (data.warehouses && data.warehouses.length > 0) {
    let defaultWarehouse = null
    let firstCreatedId: string | null = null
    // Ensure only one default
    let defaultFound = false
    // A code is unique in a company whatever its case (migration 0169). Given
    // codes are checked by the setup schema; a code made from the name can
    // repeat ("Warehouse A", "Warehouse B"), so it gets a number.
    // Given codes are reserved first, so a code made from a name never takes
    // one a later warehouse asked for.
    const usedCodes = new Set<string>(
      data.warehouses.map(wh => (wh.code || '').trim().toLowerCase()).filter(Boolean),
    )
    for (const wh of data.warehouses) {
      const name = (wh.name || '').trim() || 'Warehouse'
      const code = (wh.code || '').trim() || uniqueCode(name.substring(0, 4).toUpperCase(), usedCodes)
      const isDefault = !defaultFound && wh.isDefault
      if (isDefault) defaultFound = true

      requireBranchAccess(COMPANY_SCOPE, branchId)

      const [created] = await tx.insert(warehouses).values(warehouseInsert({
        tenantId,
        name,
        code,
        branchId,
        address: wh.address || null,
        phone: wh.phone || null,
        email: wh.email || null,
        isDefault,
        isActive: true,
      })).returning()
      if (!firstCreatedId) firstCreatedId = created.id
      if (isDefault) defaultWarehouse = created
    }
    // If no default was set, mark the first inserted warehouse as default
    if (!defaultWarehouse && firstCreatedId) {
      requireBranchAccess(COMPANY_SCOPE, branchId)

      const [first] = await tx.update(warehouses)
        .set({ isDefault: true })
        .where(eq(warehouses.id, firstCreatedId))
        .returning()
      defaultWarehouse = first
    }
    return defaultWarehouse
  }

  // Backward compat: single warehouse
  requireBranchAccess(COMPANY_SCOPE, branchId)

  const [warehouse] = await tx.insert(warehouses).values(warehouseInsert({
    tenantId,
    name: data.warehouseName || 'Main Warehouse',
    code: 'MAIN',
    branchId,
    isDefault: true,
    isActive: true,
  })).returning()

  return warehouse
}

// ==================== FISCAL YEAR ====================

async function seedFiscalYear(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  data: SetupWizardData
) {
  // Default to Jan 1 – Dec 31 of current year if not provided
  const currentYear = new Date().getFullYear()
  // The current-year default applies only when neither date was given; half
  // a pair is refused below instead of being completed silently.
  const noDates = !data.fiscalYearStart && !data.fiscalYearEnd
  const rawStart = noDates ? `${currentYear}-01-01` : data.fiscalYearStart ?? ''
  const rawEnd = noDates ? `${currentYear}-12-31` : data.fiscalYearEnd ?? ''

  // The setup route refuses a fiscal year that is not a real period
  // before it reaches the seed. The seed refuses it as well, so a company
  // never ends its setup without the fiscal year it asked for: the failure
  // is loud instead of a setup that silently has no fiscal year.
  if (!isRealCalendarDate(rawStart) || !isRealCalendarDate(rawEnd)) {
    throw new Error(
      `Invalid fiscal year: "${rawStart}" to "${rawEnd}" is not a pair of real calendar dates`
    )
  }
  if (rawStart >= rawEnd) {
    throw new Error(
      `Invalid fiscal year: the start "${rawStart}" is not before the end "${rawEnd}"`
    )
  }

  const fyName = data.fiscalYearName || `FY ${rawStart.slice(0, 4)}`

  const [fy] = await tx.insert(fiscalYears).values({
    tenantId,
    name: fyName,
    startDate: rawStart,
    endDate: rawEnd,
  }).returning()

  // Link to accounting settings if they exist
  const existingSettings = await tx.query.accountingSettings.findFirst({
    where: eq(accountingSettings.tenantId, tenantId),
  })
  if (existingSettings) {
    await tx.update(accountingSettings)
      .set({ currentFiscalYearId: fy.id })
      .where(eq(accountingSettings.tenantId, tenantId))
  }

  return fy
}

// ==================== COST CENTERS ====================

async function seedCostCenters(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  names: string[]
): Promise<{ id: string; name: string }[]> {
  const created: { id: string; name: string }[] = []
  for (const name of names) {
    const [cc] = await tx.insert(costCenters).values({
      tenantId,
      name,
      isGroup: false,
      isActive: true,
    }).returning()
    created.push({ id: cc.id, name: cc.name })
  }
  return created
}

// ==================== AUTO SERVICE DEFAULTS ====================

async function seedAutoServiceDefaults(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string
) {
  // Seed vehicle types (per-tenant, marked as system default)
  for (const vt of defaultVehicleTypes) {
    await tx.insert(vehicleTypes).values({
      tenantId,
      name: vt.name,
      bodyType: vt.bodyType as typeof vehicleTypes.$inferInsert['bodyType'],
      description: vt.description || null,
      wheelCount: vt.wheelCount,
      isSystemDefault: true,
      isActive: true,
    })
  }

  // Seed inspection templates with categories and checklist items
  for (const tpl of defaultInspectionTemplates) {
    const [createdTemplate] = await tx.insert(inspectionTemplates).values({
      tenantId,
      name: tpl.name,
      inspectionType: tpl.type as typeof inspectionTemplates.$inferInsert['inspectionType'],
      isDefault: true,
      isActive: true,
    }).returning()

    for (let catIdx = 0; catIdx < tpl.categories.length; catIdx++) {
      const cat = tpl.categories[catIdx]
      const [createdCat] = await tx.insert(inspectionCategories).values({
        tenantId,
        templateId: createdTemplate.id,
        name: cat.name,
        sortOrder: catIdx,
      }).returning()

      for (let itemIdx = 0; itemIdx < cat.items.length; itemIdx++) {
        const item = cat.items[itemIdx]
        await tx.insert(inspectionChecklistItems).values({
          tenantId,
          categoryId: createdCat.id,
          itemName: item.name,
          itemType: (item.type || 'checkbox') as typeof inspectionChecklistItems.$inferInsert['itemType'],
          isRequired: item.required || false,
          sortOrder: itemIdx,
        })
      }
    }
  }

  // Seed insurance companies (per-tenant)
  for (const ic of defaultInsuranceCompanies) {
    await tx.insert(insuranceCompanies).values({
      tenantId,
      name: ic.name,
      shortName: ic.shortName,
      isActive: true,
    })
  }
}

// ==================== SALON DEFAULTS ====================

/**
 * The sample services of a new salon, stored as catalog items.
 *
 * A service is not stock-tracked, so no warehouse stock row is written for
 * it. The service kind and duration arrive with station 4.2.
 */
async function seedSalonServices(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  createdCategories: { id: string; name: string }[]
) {
  const categoryIdByName = new Map(
    createdCategories.map(category => [category.name.trim().toLowerCase(), category.id])
  )

  // T044: prelock the base unit namespace before the tracked item insert,
  // matching the namespace the item base trigger locks.
  const unitCodeKey = tenantNamespaceLockKey(tenantId, 'unit-code', 'pcs')
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${unitCodeKey}, 0))`)

  await tx.insert(items).values(
    salonServices.map((service) => ({
      tenantId,
      name: service.name,
      categoryId: categoryIdByName.get(service.category.toLowerCase()) ?? null,
      // Both money columns keep their column default of zero until the salon
      // sets its own price list.
      unit: 'pcs',
      trackStock: false,
      trackBatches: false,
      trackSerialNumbers: false,
      // Salon station 4.2: the seeded services are services, and they start
      // with the default duration of a salon service.
      kind: 'service',
      durationMinutes: 30,
      isActive: true,
    }))
  )
}

// ==================== DEALERSHIP DEFAULTS ====================

async function seedDealershipDefaults(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string
) {
  // Seed vehicle types (per-tenant, marked as system default)
  for (const vt of defaultVehicleTypes) {
    await tx.insert(vehicleTypes).values({
      tenantId,
      name: vt.name,
      bodyType: vt.bodyType as typeof vehicleTypes.$inferInsert['bodyType'],
      description: vt.description || null,
      wheelCount: vt.wheelCount,
      isSystemDefault: true,
      isActive: true,
    })
  }

  // Seed inspection templates (PDI + trade-in inspections)
  for (const tpl of defaultInspectionTemplates) {
    const [createdTemplate] = await tx.insert(inspectionTemplates).values({
      tenantId,
      name: tpl.name,
      inspectionType: tpl.type as typeof inspectionTemplates.$inferInsert['inspectionType'],
      isDefault: true,
      isActive: true,
    }).returning()

    for (let catIdx = 0; catIdx < tpl.categories.length; catIdx++) {
      const cat = tpl.categories[catIdx]
      const [createdCat] = await tx.insert(inspectionCategories).values({
        tenantId,
        templateId: createdTemplate.id,
        name: cat.name,
        sortOrder: catIdx,
      }).returning()

      for (let itemIdx = 0; itemIdx < cat.items.length; itemIdx++) {
        const item = cat.items[itemIdx]
        await tx.insert(inspectionChecklistItems).values({
          tenantId,
          categoryId: createdCat.id,
          itemName: item.name,
          itemType: (item.type || 'checkbox') as typeof inspectionChecklistItems.$inferInsert['itemType'],
          isRequired: item.required || false,
          sortOrder: itemIdx,
        })
      }
    }
  }

  // Seed insurance companies
  for (const ic of defaultInsuranceCompanies) {
    await tx.insert(insuranceCompanies).values({
      tenantId,
      name: ic.name,
      shortName: ic.shortName,
      isActive: true,
    })
  }
}

// seedGlobalVehicleMakesModels moved to seedGlobalVehicleMakesModelsSafe() (exported, runs outside transaction)

// ==================== LETTER HEAD & PRINT TEMPLATES ====================

async function seedLetterHeadAndTemplates(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tenantInfo: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  defaultWarehouse: any,
  // The language of the setup screen. The product-supplied initial values are
  // written once, in that language, and they are tenant content afterwards.
  locale: AppLocale = 'ar'
) {
  const defaults = setupSeedDefaults(locale)
  // Escape HTML entities to prevent stored XSS
  const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

  // Build header HTML from company info + warehouse contact
  const companyName = escHtml(tenantInfo?.name || 'My Business')
  const address = escHtml(defaultWarehouse?.address || '')
  const phone = escHtml(defaultWarehouse?.phone || '')
  const email = escHtml(defaultWarehouse?.email || '')

  const contactParts = [address, phone, email].filter(Boolean)
  const contactLine = contactParts.length > 0
    ? `<p style="margin:0;font-size:11px;color:#666;">${contactParts.join(' | ')}</p>`
    : ''

  const headerHtml = `<div style="text-align:center;padding:10px 0;">
  <h1 style="margin:0;font-size:20px;font-weight:bold;color:#333;">${companyName}</h1>
  ${contactLine}
</div>`

  const footerHtml = `<div style="text-align:center;padding:8px 0;border-top:1px solid #eee;">
  <p style="margin:0;font-size:10px;color:#999;">${escHtml(defaults.footerThankYou)}</p>
</div>`

  // Create default letter head
  const [letterHead] = await tx.insert(letterHeads).values({
    tenantId,
    name: defaults.letterHeadName,
    isDefault: true,
    headerHtml,
    footerHtml,
    headerHeight: 60,
    footerHeight: 30,
    alignment: 'center',
    isActive: true,
  }).returning()

  // Create print templates for all document types
  for (const doc of printTemplateDocumentTypes) {
    await tx.insert(printTemplates).values({
      tenantId,
      name: `${defaults.templatePrefix} ${defaults.documentTypeName(doc.type, doc.name)}`,
      documentType: doc.type,
      letterHeadId: letterHead.id,
      paperSize: doc.type === 'receipt' ? '80mm' : 'a4',
      orientation: 'portrait',
      margins: { top: 10, right: 10, bottom: 10, left: 10 },
      showLogo: true,
      showHeader: true,
      showFooter: true,
      isDefault: true,
      isActive: true,
    })
  }
}

// ==================== RESTAURANT TABLES ====================

async function createRestaurantTables(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  numberOfTables: number,
  areas: string[]
) {
  const tables = []
  const tablesPerArea = Math.ceil(numberOfTables / areas.length)

  let tableNumber = 1
  for (const area of areas) {
    const count = Math.min(tablesPerArea, numberOfTables - tables.length)
    for (let i = 0; i < count; i++) {
      tables.push({
        tenantId,
        name: `T${tableNumber}`,
        area,
        capacity: 4,
        isActive: true,
      })
      tableNumber++
    }
  }

  if (tables.length > 0) {
    await tx.insert(restaurantTables).values(tables)
  }
}

// ==================== AUTO SERVICE TYPES ====================

/**
 * The services of the new company.
 *
 * The name of a service is unique for the tenant: a name that repeats
 * another one, whatever its case or its spacing, is kept once, with its
 * first spelling. The names that are already stored for the tenant are taken
 * as well, so the catalog of the company and the names of the owner can
 * never break the unique index on (tenant_id, name).
 */
async function createAutoServiceTypes(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  groups: ServiceGroupSeed[],
  defaultLaborRate?: number
) {
  // The names that are already taken for this tenant.
  const existing = await tx.query.serviceTypes.findMany({
    where: eq(serviceTypes.tenantId, tenantId),
    columns: { name: true },
  })
  const takenNames = new Set<string>(
    existing.map((row: { name: string }) => categoryNameKey(row.name))
  )

  for (const group of groups) {
    const [createdGroup] = await tx.insert(serviceTypeGroups).values({
      tenantId,
      name: group.name,
      description: group.description || null,
      isActive: true,
    }).returning()

    // The services are walked once, in the order they were given, so a long
    // list stays linear.
    const services: Array<{
      tenantId: string
      groupId: string
      name: string
      defaultHours: string | null
      defaultRate: string | null
      isActive: boolean
    }> = []
    for (const service of group.services) {
      const name = normalizeCategoryName(service.name)
      if (!name) continue
      const key = categoryNameKey(name)
      if (takenNames.has(key)) continue
      takenNames.add(key)
      services.push({
        tenantId,
        groupId: createdGroup.id,
        name,
        defaultHours: service.defaultHours ? String(service.defaultHours) : null,
        defaultRate: defaultLaborRate
          ? String(defaultLaborRate)
          : service.defaultRate
            ? String(service.defaultRate)
            : null,
        isActive: true,
      })
    }

    if (services.length > 0) {
      await tx.insert(serviceTypes).values(services)
    }
  }
}

// ==================== MINIMAL DEFAULTS (Skip Setup) ====================

export async function createMinimalDefaults(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  businessType?: string,
  tenantCurrency?: string,
  ownerUserId?: string,
  // The language of the setup screen that provisioned the company.
  locale?: AppLocale
) {
  const tenantInfo = await tx.query.tenants.findFirst({ where: eq(tenants.id, tenantId) })
  const bType = businessType || tenantInfo?.businessType || 'retail'
  const currency = tenantCurrency || tenantInfo?.currency || DEFAULT_CURRENCY_CODE

  await tx.update(tenants).set({
    setupCompletedAt: new Date(),
    updatedAt: new Date(),
  }).where(eq(tenants.id, tenantId))

  const defaultBranch = await getDefaultBranch(tx as unknown as TenantDb, tenantId)
  if (!defaultBranch || !defaultBranch.isActive) {
    throw new HierarchyConflictError(
      'HIERARCHY_NOT_READY',
      'This company has no active default branch yet. Create one before seeding the defaults.'
    )
  }
  const defaultBranchId = defaultBranch.id

  requireBranchAccess(COMPANY_SCOPE, defaultBranchId)

  // Station 0189: follow accounting_settings -> tenant_usage (slot 12) before
  // any tracked seed row is written, because seedChartOfAccounts removes and
  // recreates accounting_settings for this tenant.
  await tx.select({ id: accountingSettings.id })
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .for('update')
    .limit(1)

  const [warehouse] = await tx.insert(warehouses).values(warehouseInsert({
    tenantId,
    name: 'Main Warehouse',
    code: 'MAIN',
    branchId: defaultBranchId,
    isDefault: true,
    isActive: true,
  })).returning()

  requireBranchAccess(COMPANY_SCOPE, defaultBranchId)

  const [posProfile] = await tx.insert(posProfiles).values(posProfileInsert({
    tenantId,
    name: 'Default POS',
    code: 'DEFAULT',
    isDefault: true,
    warehouseId: warehouse.id,
    branchId: defaultBranchId,
    status: 'active',
  })).returning()

  await tx.insert(posProfilePaymentMethods).values({
    tenantId,
    posProfileId: posProfile.id,
    paymentMethod: 'cash',
    isDefault: true,
    sortOrder: 0,
  })

  // Assign owner to POS profile and to the default warehouse
  if (ownerUserId) {
    await tx.insert(posProfileUsers).values({
      tenantId,
      posProfileId: posProfile.id,
      userId: ownerUserId,
      isDefault: true,
    })
    await tx.insert(userWarehouses).values({ tenantId, userId: ownerUserId, warehouseId: warehouse.id })
  }

  // Seed COA and accounting settings even for skip path
  await seedChartOfAccounts(tx, tenantId, bType, currency)

  // Seed modes of payment (Cash, Bank Transfer, Credit Card, Cheque)
  await seedModesOfPayment(tx, tenantId)

  // Seed default fiscal year (Jan 1 – Dec 31 current year)
  await seedFiscalYear(tx, tenantId, {
    coaTemplate: 'numbered',
    selectedCategories: [],
    paymentMethods: ['cash'],
    posProfileName: 'Default POS',
    receiptFormat: '80mm',
  })

  // Seed default cost center ("Main") and link to accounting settings + POS profile
  const createdCostCenters = await seedCostCenters(tx, tenantId, ['Main'])
  if (createdCostCenters.length > 0) {
    await tx.update(accountingSettings)
      .set({ defaultCostCenterId: createdCostCenters[0].id })
      .where(eq(accountingSettings.tenantId, tenantId))

    requireBranchAccess(COMPANY_SCOPE, posProfile.branchId)

    await tx.update(posProfiles)
      .set({ costCenterId: createdCostCenters[0].id })
      .where(eq(posProfiles.id, posProfile.id))
  }

  // Seed letter head and print templates
  await seedLetterHeadAndTemplates(tx, tenantId, tenantInfo, warehouse, locale)

  // Seed cancellation reasons for the correct business type
  await seedCancellationReasons(tx, tenantId, bType)

  // Seed the default "Basic" salary component
  await seedSalaryComponents(tx, tenantId)

  return { warehouseId: warehouse.id, posProfileId: posProfile.id }
}

// ==================== CHART OF ACCOUNTS ====================

async function seedChartOfAccounts(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  businessType: string,
  currency: string,
  accountOverrides?: Record<string, string>
) {
  const template = getChartOfAccountsForBusinessType(businessType)
  const accountNumberToId = new Map<string, string>()

  // Delete any existing COA and accounting settings for this tenant to handle retries
  await tx.delete(accountingSettings).where(eq(accountingSettings.tenantId, tenantId))
  await tx.delete(chartOfAccounts).where(eq(chartOfAccounts.tenantId, tenantId))

  async function insertAccounts(accounts: AccountTemplate[], parentId: string | null) {
    for (const account of accounts) {
      // Every account keeps its number: the numbers drive the mapping of the
      // system accounts and the column does not accept a NULL.
      const accountNumber = account.accountNumber

      const [inserted] = await tx.insert(chartOfAccounts).values({
        tenantId,
        name: account.name,
        accountNumber,
        rootType: account.rootType,
        accountType: account.accountType as typeof chartOfAccounts.$inferInsert['accountType'],
        isGroup: account.isGroup,
        isSystemAccount: account.isSystemAccount,
        currency,
        parentId,
      }).returning()

      // Store mapping for system account defaults
      if (accountNumber) {
        accountNumberToId.set(accountNumber, inserted.id)
      }

      // Recursively insert children
      if (account.children && account.children.length > 0) {
        await insertAccounts(account.children, inserted.id)
      }
    }
  }

  await insertAccounts(template, null)

  // Create accounting settings with system account defaults, applying overrides if provided
  const settingsData: Record<string, unknown> = { tenantId }
  for (const [settingKey, defaultAccountNumber] of Object.entries(SYSTEM_ACCOUNT_DEFAULTS)) {
    // Use override if provided, otherwise use default
    const accountNumber = accountOverrides?.[settingKey] || defaultAccountNumber
    const accountId = accountNumberToId.get(accountNumber)
    if (accountId) {
      settingsData[settingKey] = accountId
    }
  }

  // Auto-enable journal posting for sales and purchases
  settingsData.autoPostSales = true
  settingsData.autoPostPurchases = true

  // Insert new settings (existing rows already deleted at top of seedChartOfAccounts)
  await tx.insert(accountingSettings).values(settingsData as typeof accountingSettings.$inferInsert)
}


// ==================== MODES OF PAYMENT ====================

async function seedModesOfPayment(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string
) {
  // Look up COA account IDs for linking
  const cashAccount = await tx.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.tenantId, tenantId),
      eq(chartOfAccounts.accountNumber, '1110')
    ),
    columns: { id: true },
  })
  const bankGroup = await tx.query.chartOfAccounts.findFirst({
    where: and(
      eq(chartOfAccounts.tenantId, tenantId),
      eq(chartOfAccounts.accountNumber, '1120')
    ),
    columns: { id: true },
  })

  const cashAccountId = cashAccount?.id || null
  const actualBankAccountId = await resolveBankAccountId(tx, tenantId)
  const bankAccountId = actualBankAccountId ?? bankGroup?.id ?? null
  const existing: { methodKey: string | null; name: string }[] = await tx.select({
    methodKey: modesOfPayment.methodKey, name: modesOfPayment.name,
  }).from(modesOfPayment).where(eq(modesOfPayment.tenantId, tenantId))

  const defaultModes = [
    { name: 'Cash', type: 'cash' as const, methodKey: 'cash', accountId: cashAccountId, sortOrder: 1 },
    { name: 'Bank Transfer', type: 'bank' as const, methodKey: 'bank_transfer', accountId: bankAccountId, sortOrder: 2 },
    { name: 'Credit Card', type: 'bank' as const, methodKey: 'card', accountId: bankAccountId, sortOrder: 3 },
    { name: 'Cheque', type: 'bank' as const, methodKey: 'cheque', accountId: bankAccountId, sortOrder: 4 },
    // Station 3.4 (decision D1): the money of a KNET tender is money of the
    // bank, never money of the drawer.
    // Station R36 (P2-a): KNET stays unmapped until a postable bank exists.
    // The default 1120 group cannot carry a KNET voucher.
    { name: 'KNET', type: 'bank' as const, methodKey: 'knet', accountId: actualBankAccountId, sortOrder: 5 },
  ]

  for (const mode of defaultModes) {
    if (existing.some(row => row.methodKey === mode.methodKey ||
      (row.methodKey === null && row.name.trim().toLowerCase() === mode.name.toLowerCase()))) continue
    await tx.insert(modesOfPayment).values({
      tenantId,
      name: mode.name,
      type: mode.type,
      methodKey: mode.methodKey,
      defaultAccountId: mode.accountId,
      isEnabled: true,
      sortOrder: mode.sortOrder,
    }).onConflictDoNothing()
  }
  const tenant = await tx.query.tenants.findFirst({ where: eq(tenants.id, tenantId), columns: { country: true, currency: true } })
  if (tenant?.country === 'KW' && tenant.currency === 'KWD') await provisionSalonWamdMode(tx, tenantId, actualBankAccountId)
}

// ==================== SALARY COMPONENTS ====================

async function seedSalaryComponents(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string
) {
  // Payroll gross only sums earning components, so without a base-derived component
  // an employee's base salary would never be paid. Other columns use the schema defaults,
  // the same values the salary-components POST route stores.
  await tx.insert(salaryComponents).values({
    tenantId,
    name: 'Basic',
    abbreviation: 'BASIC',
    componentType: 'earning',
    formulaExpression: 'base',
    isActive: true,
  })
}

// ==================== CANCELLATION REASONS ====================

async function seedCancellationReasons(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  businessType: string
) {
  const reasonSeeds = getCancellationReasonsForBusinessType(businessType)
  for (const seed of reasonSeeds) {
    await tx.insert(cancellationReasons).values(
      seed.reasons.map((reason, index) => ({
        tenantId,
        documentType: seed.documentType,
        reason,
        isActive: true,
        sortOrder: index,
      }))
    )
  }
}
