import type { PGlite } from '@electric-sql/pglite'
import type { Pool } from 'pg'

/**
 * Shared fixture for Station 5.8 Part 1 (`023-delivery-platforms-p1`).
 *
 * Raw SQL keeps `seedDeliveryPlatformFixture` usable at predecessor `0191`
 * (before `0192_restaurant_delivery_platforms` adds `platform_clearing_account_id`
 * and the four platform tables). Call `seedPlatformCatalog` after `0192` is applied.
 */

const FIXED_AT = '2026-12-26T00:00:00.000Z'
const TIMEZONE = 'Asia/Kuwait'

export const DELIVERY_PLATFORM_FIXTURE_REF = 'TB-008451'

export const DELIVERY_PLATFORM_FIXTURE_MONEY = {
  currency: 'KWD',
  burgerPrice: '4.000',
  burgerCost: '1.200',
  friesPrice: '1.500',
  friesCost: '0.400',
  talabatA1Bps: 2000,
  talabatA2Bps: 2250,
  deliverooA1Bps: 1500,
  talabatB1Bps: 2000,
  talabatB2Bps: 2250,
  historicalDirectFee: '1.000',
  historicalDirectSubtotal: '4.000',
  historicalDirectTotal: '5.000',
} as const

type DbLike = PGlite | Pool
type Query = (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>

function makeQuery(pg: DbLike): Query {
  return (sql, values) =>
    (pg as PGlite).query(sql, values) as unknown as Promise<{ rows: Record<string, unknown>[] }>
}

export interface PlatformFixtureRole {
  id: string
  role: string
  name: string
  email: string
  accessMode: 'company' | 'scoped'
  customRoleId: string | null
}

export interface PlatformFixtureBranch {
  tenantId: string
  branchId: string
  code: string
  isDefault: boolean
  warehouseId: string
  posProfileId: string
  restrictedPosProfileId: string
  openingEntryId: string
  items: {
    burger: { id: string; name: string; sku: string; sellingPrice: string; costPrice: string }
    fries: { id: string; name: string; sku: string; sellingPrice: string; costPrice: string }
  }
}

export interface PlatformFixtureAccounts {
  receivable: string
  platformClearing: string
  income: string
  cash: string
  bank: string
  stock: string
  cogs: string
  tax: string
  payable: string
}

export interface PlatformFixtureTenant {
  tenantId: string
  slug: string
  activityId: string
  fiscalYearId: string
  accountingSettingsId: string
  taxTemplateId: string
  taxTemplateItemId: string
  customRoleId: string
  accounts: PlatformFixtureAccounts
  roles: {
    owner: PlatformFixtureRole
    manager: PlatformFixtureRole
    scopedManager: PlatformFixtureRole
    cashier: PlatformFixtureRole
    chef: PlatformFixtureRole
    waiter: PlatformFixtureRole
    customCashier: PlatformFixtureRole
    scopedReportUser: PlatformFixtureRole
  }
  branches: {
    first: PlatformFixtureBranch
    second: PlatformFixtureBranch
  }
}

export interface DeliveryPlatformFixture {
  suffix: string
  fixedAt: string
  timezone: string
  money: typeof DELIVERY_PLATFORM_FIXTURE_MONEY
  a: PlatformFixtureTenant
  b: PlatformFixtureTenant
  a1: PlatformFixtureBranch
  a2: PlatformFixtureBranch
  b1: PlatformFixtureBranch
  b2: PlatformFixtureBranch
  historicalDirectOrderId: string
  historicalOrdinarySaleId: string
  historicalOrdinaryPaymentId: string
  historicalWasteLogId: string
}

export interface SeededPlatformRecord {
  id: string
  tenantId: string
  name: string
  nameKey: string
  active: boolean
  revision: number
}

export interface SeededPlatformBranchRecord {
  tenantId: string
  platformId: string
  branchId: string
  enabled: boolean
  commissionBps: number
  revision: number
}

export interface DeliveryPlatformCatalog {
  platforms: {
    aTalabat: SeededPlatformRecord
    aDeliveroo: SeededPlatformRecord
    bTalabat: SeededPlatformRecord
  }
  assignments: {
    aTalabatA1: SeededPlatformBranchRecord
    aTalabatA2: SeededPlatformBranchRecord
    aDeliverooA1: SeededPlatformBranchRecord
    bTalabatB1: SeededPlatformBranchRecord
    bTalabatB2: SeededPlatformBranchRecord
  }
}

export async function seedDeliveryPlatformFixture(
  pg: DbLike,
  suffix = '',
): Promise<DeliveryPlatformFixture> {
  const query = makeQuery(pg)
  const one = async <T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<T> => {
    const result = await query(sql, values)
    return result.rows[0] as T
  }

  async function seedCompany(base: string): Promise<PlatformFixtureTenant> {
    const slug = `${base}${suffix}`
    const tenant = await one<{ id: string }>(
      `insert into tenants (slug, name, email, currency, business_type)
       values ($1, $1, $2, 'KWD', 'restaurant') returning id`,
      [slug, `${slug}@example.test`],
    )
    const tenantId = tenant.id

    const activity = await one<{ id: string }>(
      `insert into activities (tenant_id, name, business_type, is_default)
       values ($1, 'Restaurant', 'restaurant', true) returning id`,
      [tenantId],
    )
    const activityId = activity.id

    const customRole = await one<{ id: string }>(
      `insert into custom_roles (tenant_id, name, slug, base_role, description, is_active)
       values ($1, 'Platform Cashier', 'platform-custom-cashier', 'cashier', 'Custom cashier role', true)
       returning id`,
      [tenantId],
    )
    const customRoleId = customRole.id

    async function insertRole(
      label: string,
      role: string,
      accessMode: 'company' | 'scoped' = 'company',
      roleCustomId: string | null = null,
    ): Promise<PlatformFixtureRole> {
      const email = `${label}@${slug}.test`
      const user = await one<{ id: string }>(
        `insert into users (tenant_id, full_name, email, password_hash, role, access_mode, custom_role_id)
         values ($1, $2, $3, 'fixture', $4, $5, $6) returning id`,
        [tenantId, `${label} ${base}`, email, role, accessMode, roleCustomId],
      )
      return {
        id: user.id,
        role,
        name: `${label} ${base}`,
        email,
        accessMode,
        customRoleId: roleCustomId,
      }
    }

    const owner = await insertRole('owner', 'owner', 'company')
    const manager = await insertRole('manager', 'manager', 'company')
    const scopedManager = await insertRole('scoped-manager', 'manager', 'scoped')
    const cashier = await insertRole('cashier', 'cashier', 'company')
    const chef = await insertRole('chef', 'chef', 'company')
    const waiter = await insertRole('waiter', 'waiter', 'company')
    const customCashier = await insertRole('custom-cashier', 'cashier', 'company', customRoleId)
    const scopedReportUser = await insertRole('scoped-report', 'accounts_manager', 'scoped')

    const fiscalYear = await one<{ id: string }>(
      `insert into fiscal_years (tenant_id, name, start_date, end_date, is_closed)
       values ($1, '2020-2035', '2020-01-01', '2035-12-31', false) returning id`,
      [tenantId],
    )
    const fiscalYearId = fiscalYear.id

    async function insertAccount(
      name: string,
      accountNumber: string,
      rootType: string,
      accountType: string,
    ): Promise<string> {
      const row = await one<{ id: string }>(
        `insert into chart_of_accounts
           (tenant_id, name, account_number, root_type, account_type, is_group, currency, is_active)
         values ($1, $2, $3, $4, $5, false, 'KWD', true) returning id`,
        [tenantId, name, accountNumber, rootType, accountType],
      )
      return row.id
    }

    const accounts: PlatformFixtureAccounts = {
      receivable: await insertAccount('Accounts Receivable', '1100', 'asset', 'receivable'),
      platformClearing: await insertAccount('Platform Clearing', '1150', 'asset', 'current_asset'),
      income: await insertAccount('Sales Revenue', '4100', 'income', 'income_account'),
      cash: await insertAccount('Cash', '1200', 'asset', 'cash'),
      bank: await insertAccount('Bank', '1210', 'asset', 'bank'),
      stock: await insertAccount('Stock', '1400', 'asset', 'stock'),
      cogs: await insertAccount('Cost of Goods Sold', '5100', 'expense', 'cost_of_goods_sold'),
      tax: await insertAccount('Sales Tax Payable', '2110', 'liability', 'tax'),
      payable: await insertAccount('Accounts Payable', '2100', 'liability', 'payable'),
    }

    const accountingSettings = await one<{ id: string }>(
      `insert into accounting_settings
         (tenant_id, default_receivable_account_id, default_income_account_id,
          default_cash_account_id, default_bank_account_id, default_stock_account_id,
          default_cogs_account_id, default_tax_account_id, default_payable_account_id,
          current_fiscal_year_id, auto_post_sales)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true) returning id`,
      [
        tenantId,
        accounts.receivable,
        accounts.income,
        accounts.cash,
        accounts.bank,
        accounts.stock,
        accounts.cogs,
        accounts.tax,
        accounts.payable,
        fiscalYearId,
      ],
    )

    const taxTemplate = await one<{ id: string }>(
      `insert into tax_templates (tenant_id, name, is_active)
       values ($1, 'VAT 5% Exclusive', true) returning id`,
      [tenantId],
    )
    const taxTemplateItem = await one<{ id: string }>(
      `insert into tax_template_items
         (tenant_id, tax_template_id, tax_name, rate, account_id, included_in_price)
       values ($1, $2, 'VAT 5%', '5.00', $3, false) returning id`,
      [tenantId, taxTemplate.id, accounts.tax],
    )

    async function seedBranch(code: string, isDefault: boolean): Promise<PlatformFixtureBranch> {
      const branch = await one<{ id: string }>(
        `insert into branches (tenant_id, activity_id, name, code, timezone, is_default)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [tenantId, activityId, code, code, TIMEZONE, isDefault],
      )
      const branchId = branch.id

      const warehouse = await one<{ id: string }>(
        `insert into warehouses (tenant_id, branch_id, name, code, is_default)
         values ($1, $2, $3, $4, $5) returning id`,
        [tenantId, branchId, code, code, isDefault],
      )
      const warehouseId = warehouse.id

      const profile = await one<{ id: string }>(
        `insert into pos_profiles
           (tenant_id, branch_id, warehouse_id, name, code, status, is_default,
            allow_rate_change, allow_discount_change, max_discount_percent)
         values ($1, $2, $3, $4, $5, 'active', $6, true, true, '100') returning id`,
        [tenantId, branchId, warehouseId, `${code}-FLEX`, `${code}-F`, isDefault],
      )
      const restrictedProfile = await one<{ id: string }>(
        `insert into pos_profiles
           (tenant_id, branch_id, warehouse_id, name, code, status, is_default,
            allow_rate_change, allow_discount_change, max_discount_percent)
         values ($1, $2, $3, $4, $5, 'active', false, false, false, '0') returning id`,
        [tenantId, branchId, warehouseId, `${code}-LOCKED`, `${code}-L`],
      )

      await query(
        `insert into pos_profile_users (tenant_id, pos_profile_id, user_id)
         values ($1, $2, $3), ($1, $2, $4), ($1, $5, $3)`,
        [tenantId, profile.id, cashier.id, manager.id, restrictedProfile.id],
      )
      for (const method of ['cash', 'card', 'knet']) {
        await query(
          `insert into pos_profile_payment_methods (tenant_id, pos_profile_id, payment_method)
           values ($1, $2, $3), ($1, $4, $3)`,
          [tenantId, profile.id, method, restrictedProfile.id],
        )
      }

      const shift = await one<{ id: string }>(
        `insert into pos_opening_entries
           (tenant_id, branch_id, warehouse_id, user_id, pos_profile_id, entry_number)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [tenantId, branchId, warehouseId, cashier.id, profile.id, `${code}-SHIFT-1`],
      )
      await query(
        `insert into pos_opening_balances
           (tenant_id, opening_entry_id, payment_method, opening_amount)
         values ($1, $2, 'cash', '100.000')`,
        [tenantId, shift.id],
      )

      const burger = await one<{ id: string }>(
        `insert into items (tenant_id, name, sku, selling_price, cost_price, track_stock)
         values ($1, 'Burger', $2, $3, $4, true) returning id`,
        [tenantId, `${code}-BRG`, DELIVERY_PLATFORM_FIXTURE_MONEY.burgerPrice, DELIVERY_PLATFORM_FIXTURE_MONEY.burgerCost],
      )
      const fries = await one<{ id: string }>(
        `insert into items (tenant_id, name, sku, selling_price, cost_price, track_stock)
         values ($1, 'Fries', $2, $3, $4, true) returning id`,
        [tenantId, `${code}-FRS`, DELIVERY_PLATFORM_FIXTURE_MONEY.friesPrice, DELIVERY_PLATFORM_FIXTURE_MONEY.friesCost],
      )

      await query(
        `insert into warehouse_stock (tenant_id, warehouse_id, item_id, current_stock, min_stock)
         values ($1, $2, $3, '40.000', '0'), ($1, $2, $4, '40.000', '0')`,
        [tenantId, warehouseId, burger.id, fries.id],
      )

      return {
        tenantId,
        branchId,
        code,
        isDefault,
        warehouseId,
        posProfileId: profile.id,
        restrictedPosProfileId: restrictedProfile.id,
        openingEntryId: shift.id,
        items: {
          burger: {
            id: burger.id,
            name: 'Burger',
            sku: `${code}-BRG`,
            sellingPrice: DELIVERY_PLATFORM_FIXTURE_MONEY.burgerPrice,
            costPrice: DELIVERY_PLATFORM_FIXTURE_MONEY.burgerCost,
          },
          fries: {
            id: fries.id,
            name: 'Fries',
            sku: `${code}-FRS`,
            sellingPrice: DELIVERY_PLATFORM_FIXTURE_MONEY.friesPrice,
            costPrice: DELIVERY_PLATFORM_FIXTURE_MONEY.friesCost,
          },
        },
      }
    }

    const first = await seedBranch(`${base.toUpperCase()}1`, true)
    const second = await seedBranch(`${base.toUpperCase()}2`, false)

    await query(
      `insert into user_scopes (tenant_id, user_id, branch_id)
       values ($1, $2, $4), ($1, $3, $4)`,
      [tenantId, scopedManager.id, scopedReportUser.id, first.branchId],
    )

    return {
      tenantId,
      slug,
      activityId,
      fiscalYearId,
      accountingSettingsId: accountingSettings.id,
      taxTemplateId: taxTemplate.id,
      taxTemplateItemId: taxTemplateItem.id,
      customRoleId,
      accounts,
      roles: {
        owner,
        manager,
        scopedManager,
        cashier,
        chef,
        waiter,
        customCashier,
        scopedReportUser,
      },
      branches: { first, second },
    }
  }

  const a = await seedCompany('plat-a')
  const b = await seedCompany('plat-b')
  const a1 = a.branches.first
  const a2 = a.branches.second
  const b1 = b.branches.first
  const b2 = b.branches.second

  const historicalOrder = await one<{ id: string }>(
    `insert into restaurant_orders
       (tenant_id, branch_id, order_no, order_type, status, subtotal, total,
        delivery_fee, delivery_address, delivery_phone, delivery_policy_state,
        delivery_accepted_at, delivery_decision_revision, created_by)
     values ($1, $2, 'LEGACY-DEL-1', 'delivery', 'open', $3, $4,
             $5, 'Salmiya Block 4', '+96550000001', 'manual', $6, 1, $7)
     returning id`,
    [
      a.tenantId,
      a1.branchId,
      DELIVERY_PLATFORM_FIXTURE_MONEY.historicalDirectSubtotal,
      DELIVERY_PLATFORM_FIXTURE_MONEY.historicalDirectTotal,
      DELIVERY_PLATFORM_FIXTURE_MONEY.historicalDirectFee,
      FIXED_AT,
      a.roles.cashier.id,
    ],
  )

  const historicalOrdinarySale = await one<{ id: string }>(
    `insert into sales
       (tenant_id, branch_id, invoice_no, status, is_return,
        subtotal, discount_amount, tax_amount, total, paid_amount, payment_method, created_by)
     values ($1, $2, 'LEGACY-SALE-1', 'completed', false,
             $3, '0.000', '0.000', $3, $3, 'cash', $4)
     returning id`,
    [
      a.tenantId,
      a1.branchId,
      DELIVERY_PLATFORM_FIXTURE_MONEY.burgerPrice,
      a.roles.cashier.id,
    ],
  )

  const historicalOrdinaryPayment = await one<{ id: string }>(
    `insert into payments
       (tenant_id, sale_id, branch_id, amount, method, reference)
     values ($1, $2, $3, $4, 'cash', 'legacy-cash-1')
     returning id`,
    [
      a.tenantId,
      historicalOrdinarySale.id,
      a1.branchId,
      DELIVERY_PLATFORM_FIXTURE_MONEY.burgerPrice,
    ],
  )

  const historicalWaste = await one<{ id: string }>(
    `insert into waste_log
       (tenant_id, item_id, quantity, unit, reason, notes, cost_amount, recorded_by)
     values ($1, $2, '1.0000', 'pcs', 'Historical spoilage', 'Pre-0192 waste row', '1.200', $3)
     returning id`,
    [a.tenantId, a1.items.burger.id, a.roles.manager.id],
  )

  return {
    suffix,
    fixedAt: FIXED_AT,
    timezone: TIMEZONE,
    money: DELIVERY_PLATFORM_FIXTURE_MONEY,
    a,
    b,
    a1,
    a2,
    b1,
    b2,
    historicalDirectOrderId: historicalOrder.id,
    historicalOrdinarySaleId: historicalOrdinarySale.id,
    historicalOrdinaryPaymentId: historicalOrdinaryPayment.id,
    historicalWasteLogId: historicalWaste.id,
  }
}

/**
 * Seeds `accounting_settings.platform_clearing_account_id` (Tenant A set, Tenant B NULL),
 * `restaurant_delivery_platforms`, and `restaurant_delivery_platform_branches`.
 * Must be called after migration `0192_restaurant_delivery_platforms` is applied.
 */
export async function seedPlatformCatalog(
  pg: DbLike,
  fixture: DeliveryPlatformFixture,
): Promise<DeliveryPlatformCatalog> {
  const query = makeQuery(pg)
  const one = async <T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<T> => {
    const result = await query(sql, values)
    return result.rows[0] as T
  }

  await query(
    `update accounting_settings
     set platform_clearing_account_id = $2
     where tenant_id = $1`,
    [fixture.a.tenantId, fixture.a.accounts.platformClearing],
  )

  async function insertPlatform(
    tenant: PlatformFixtureTenant,
    name: string,
    nameKey: string,
  ): Promise<SeededPlatformRecord> {
    const row = await one<{
      id: string
      tenant_id: string
      name: string
      name_key: string
      active: boolean
      revision: number
    }>(
      `insert into restaurant_delivery_platforms
         (tenant_id, name, name_key, active, revision, created_by, updated_by, created_at, updated_at)
       values ($1, $2, $3, true, 1, $4, $4, $5, $5)
       returning id, tenant_id, name, name_key, active, revision`,
      [tenant.tenantId, name, nameKey, tenant.roles.owner.id, fixture.fixedAt],
    )
    return {
      id: row.id,
      tenantId: row.tenant_id,
      name: row.name,
      nameKey: row.name_key,
      active: row.active,
      revision: row.revision,
    }
  }

  async function insertAssignment(
    tenant: PlatformFixtureTenant,
    platformId: string,
    branchId: string,
    commissionBps: number,
  ): Promise<SeededPlatformBranchRecord> {
    const row = await one<{
      tenant_id: string
      platform_id: string
      branch_id: string
      enabled: boolean
      commission_bps: number
      revision: number
    }>(
      `insert into restaurant_delivery_platform_branches
         (tenant_id, platform_id, branch_id, enabled, commission_bps, revision, updated_by, updated_at)
       values ($1, $2, $3, true, $4, 1, $5, $6)
       returning tenant_id, platform_id, branch_id, enabled, commission_bps, revision`,
      [tenant.tenantId, platformId, branchId, commissionBps, tenant.roles.owner.id, fixture.fixedAt],
    )
    return {
      tenantId: row.tenant_id,
      platformId: row.platform_id,
      branchId: row.branch_id,
      enabled: row.enabled,
      commissionBps: row.commission_bps,
      revision: row.revision,
    }
  }

  const aTalabat = await insertPlatform(fixture.a, 'Talabat', 'talabat')
  const aDeliveroo = await insertPlatform(fixture.a, 'Deliveroo', 'deliveroo')
  const bTalabat = await insertPlatform(fixture.b, 'Talabat', 'talabat')

  const aTalabatA1 = await insertAssignment(
    fixture.a,
    aTalabat.id,
    fixture.a1.branchId,
    DELIVERY_PLATFORM_FIXTURE_MONEY.talabatA1Bps,
  )
  const aTalabatA2 = await insertAssignment(
    fixture.a,
    aTalabat.id,
    fixture.a2.branchId,
    DELIVERY_PLATFORM_FIXTURE_MONEY.talabatA2Bps,
  )
  const aDeliverooA1 = await insertAssignment(
    fixture.a,
    aDeliveroo.id,
    fixture.a1.branchId,
    DELIVERY_PLATFORM_FIXTURE_MONEY.deliverooA1Bps,
  )
  const bTalabatB1 = await insertAssignment(
    fixture.b,
    bTalabat.id,
    fixture.b1.branchId,
    DELIVERY_PLATFORM_FIXTURE_MONEY.talabatB1Bps,
  )
  const bTalabatB2 = await insertAssignment(
    fixture.b,
    bTalabat.id,
    fixture.b2.branchId,
    DELIVERY_PLATFORM_FIXTURE_MONEY.talabatB2Bps,
  )

  return {
    platforms: { aTalabat, aDeliveroo, bTalabat },
    assignments: { aTalabatA1, aTalabatA2, aDeliverooA1, bTalabatB1, bTalabatB2 },
  }
}

export async function insertPlatformOrderRow(
  pg: DbLike,
  input: {
    tenantId: string
    branchId: string
    orderNo: string
    platformId: string
    platformReference: string
    platformNameSnapshot: string
    commissionBps: number
    createdBy: string
    subtotal?: string
    taxAmount?: string
    total?: string
    status?: string
    platformCurrency?: string
    platformOrigin?: string
    platformPolicyRevision?: number
    acceptedAt?: string
  },
): Promise<string> {
  const query = makeQuery(pg)
  const res = await query(
    `insert into restaurant_orders
       (tenant_id, branch_id, order_no, order_type, status, subtotal, tax_amount, total,
        delivery_fee, tip_amount, delivery_status, delivery_policy_state, delivery_decision_revision,
        delivery_platform_id, platform_reference, platform_name_snapshot, platform_origin,
        platform_commission_bps, platform_policy_revision, platform_currency, platform_accepted_at,
        created_by)
     values
       ($1, $2, $3, 'delivery', $4, $5, $6, $7,
        '0.000', '0.000', 'pending', 'unclassified', 0,
        $8, $9, $10, $11,
        $12, $13, $14, $15,
        $16)
     returning id`,
    [
      input.tenantId,
      input.branchId,
      input.orderNo,
      input.status ?? 'open',
      input.subtotal ?? '10.000',
      input.taxAmount ?? '0.500',
      input.total ?? '10.500',
      input.platformId,
      input.platformReference,
      input.platformNameSnapshot,
      input.platformOrigin ?? 'manual',
      input.commissionBps,
      input.platformPolicyRevision ?? 1,
      input.platformCurrency ?? 'KWD',
      input.acceptedAt ?? FIXED_AT,
      input.createdBy,
    ],
  )
  return (res.rows[0] as { id: string }).id
}

export async function insertPlatformCollectionSale(
  pg: DbLike,
  input: {
    tenantId: string
    branchId: string
    orderId: string
    orderNo: string
    platformId: string
    invoiceNo: string
    itemId: string
    itemName: string
    quantity?: string
    unitPrice?: string
    subtotal?: string
    taxAmount?: string
    total?: string
    createdBy: string
  },
): Promise<{ saleId: string; saleItemId: string }> {
  const query = makeQuery(pg)
  const subtotal = input.subtotal ?? '10.000'
  const taxAmount = input.taxAmount ?? '0.500'
  const total = input.total ?? '10.500'
  const quantity = input.quantity ?? '5.000'
  const unitPrice = input.unitPrice ?? '2.000'

  const sale = await query(
    `insert into sales
       (tenant_id, branch_id, invoice_no, status, is_return, return_against,
        subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
        customer_id, restaurant_order_id, restaurant_order_no, restaurant_order_type,
        delivery_platform_id, delivery_fee_charged, tip_amount, service_amount,
        cash_tendered, change_amount, restaurant_bill_part_id, restaurant_receipt_evidence,
        offline_receipt_no, created_by)
     values
       ($1, $2, $3, 'completed', false, null,
        $4, '0.000', $5, $6, $6, null,
        null, $7, $8, 'delivery',
        $9, '0.000', '0.000', '0.000',
        null, null, null, null,
        null, $10)
     returning id`,
    [
      input.tenantId,
      input.branchId,
      input.invoiceNo,
      subtotal,
      taxAmount,
      total,
      input.orderId,
      input.orderNo,
      input.platformId,
      input.createdBy,
    ],
  )
  const saleId = (sale.rows[0] as { id: string }).id

  const item = await query(
    `insert into sale_items
       (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount,
        tax_amount, tax_rate, total, original_sale_item_id)
     values
       ($1, $2, $3, $4, $5, $6, '0.000', $7, '5.00', $8, null)
     returning id`,
    [input.tenantId, saleId, input.itemId, input.itemName, quantity, unitPrice, taxAmount, total],
  )
  const saleItemId = (item.rows[0] as { id: string }).id

  return { saleId, saleItemId }
}

export async function insertPlatformRefundSale(
  pg: DbLike,
  input: {
    tenantId: string
    branchId: string
    originalBranchId: string
    orderId: string
    orderNo: string
    platformId: string
    originalSaleId: string
    originalSaleItemId: string
    invoiceNo: string
    itemId: string
    itemName: string
    quantity: string
    unitPrice?: string
    subtotal: string
    taxAmount: string
    total: string
    createdBy: string
  },
): Promise<{ saleId: string; saleItemId: string }> {
  const query = makeQuery(pg)
  const sale = await query(
    `insert into sales
       (tenant_id, branch_id, original_branch_id, invoice_no, status, is_return, return_against,
        subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
        customer_id, restaurant_order_id, restaurant_order_no, restaurant_order_type,
        delivery_platform_id, delivery_fee_charged, tip_amount, service_amount,
        cash_tendered, change_amount, restaurant_bill_part_id, restaurant_receipt_evidence,
        offline_receipt_no, created_by)
     values
       ($1, $2, $3, $4, 'completed', true, $5,
        $6, '0.000', $7, $8, $8, null,
        null, $9, $10, 'delivery',
        $11, '0.000', '0.000', '0.000',
        null, null, null, null,
        null, $12)
     returning id`,
    [
      input.tenantId,
      input.branchId,
      input.originalBranchId,
      input.invoiceNo,
      input.originalSaleId,
      input.subtotal,
      input.taxAmount,
      input.total,
      input.orderId,
      input.orderNo,
      input.platformId,
      input.createdBy,
    ],
  )
  const saleId = (sale.rows[0] as { id: string }).id

  const item = await query(
    `insert into sale_items
       (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount,
        tax_amount, tax_rate, total, original_sale_item_id)
     values
       ($1, $2, $3, $4, $5, $6, '0.000', $7, '5.00', $8, $9)
     returning id`,
    [
      input.tenantId,
      saleId,
      input.itemId,
      input.itemName,
      input.quantity,
      input.unitPrice ?? '2.000',
      input.taxAmount,
      input.total,
      input.originalSaleItemId,
    ],
  )
  const saleItemId = (item.rows[0] as { id: string }).id

  return { saleId, saleItemId }
}
