/** @jest-environment node */
import { f, pg, pay, request } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { POST as createOrder } from '../restaurant-orders/route'
import { GET, PUT } from '../tenant/service-charge/route'

type PolicyRow = {
  business_type: string
  service_charge_enabled: boolean
  service_charge_rate_bps: number | null
  service_charge_revision: number
  service_charge_updated_at: Date | null
}

type ActivityRow = {
  id: string
  tenant_id: string
  user_id: string | null
  action: string
  entity_type: string
  entity_id: string | null
  entity_name: string | null
  description: string | null
  metadata: Record<string, unknown> | null
  created_at: Date
}

type BranchTarget = {
  code: 'A1' | 'A2'
  branchId: string
  warehouseId: string
  openingId: string
  itemId: string
}

type ExpectedBill = {
  revision: number
  rateBps: number
  serviceAmount: string
  total: string
}

const INVALID_ENABLED_RATE_CASES: ReadonlyArray<{ label: string; body: object }> = [
  { label: '0', body: { enabled: true, percentage: '0', expectedRevision: '0' } },
  { label: '0.00', body: { enabled: true, percentage: '0.00', expectedRevision: '0' } },
  { label: '100.01', body: { enabled: true, percentage: '100.01', expectedRevision: '0' } },
  { label: '-1', body: { enabled: true, percentage: '-1', expectedRevision: '0' } },
  { label: '1.234', body: { enabled: true, percentage: '1.234', expectedRevision: '0' } },
  { label: 'abc', body: { enabled: true, percentage: 'abc', expectedRevision: '0' } },
  { label: 'empty string', body: { enabled: true, percentage: '', expectedRevision: '0' } },
  { label: '10,5', body: { enabled: true, percentage: '10,5', expectedRevision: '0' } },
  { label: '1e2', body: { enabled: true, percentage: '1e2', expectedRevision: '0' } },
  { label: '001', body: { enabled: true, percentage: '001', expectedRevision: '0' } },
  { label: 'null', body: { enabled: true, percentage: null, expectedRevision: '0' } },
  { label: 'number 10', body: { enabled: true, percentage: 10, expectedRevision: '0' } },
  { label: 'missing percentage', body: { enabled: true, expectedRevision: '0' } },
]

function session(userId = f.cashier, extra: Record<string, unknown> = {}) {
  return {
    user: {
      id: userId, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
      role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant', ...extra,
    },
  }
}

function policyRequest(body: object) {
  return PUT(request('tenant/service-charge', 'PUT', body))
}

function branchTargets(): BranchTarget[] {
  return [
    {
      code: 'A1',
      branchId: f.a1.branchId,
      warehouseId: f.a1.warehouseId,
      openingId: f.openings[0].id,
      itemId: f.a1.line.itemId,
    },
    {
      code: 'A2',
      branchId: f.a2.branchId,
      warehouseId: f.a2.warehouseId,
      openingId: f.openings[2].id,
      itemId: f.a2.line.itemId,
    },
  ]
}

async function resetPolicy() {
  await pg.query(
    `update tenants set service_charge_enabled=false, service_charge_rate_bps=null,
      service_charge_revision=0, service_charge_updated_at=null, business_type='restaurant'
     where id=$1`, [f.a.tenantId],
  )
}

async function policyRow(): Promise<PolicyRow> {
  const result = await pg.query<PolicyRow>(
    `select business_type, service_charge_enabled, service_charge_rate_bps,
       service_charge_revision,
       service_charge_updated_at AT TIME ZONE 'UTC' AS service_charge_updated_at
     from tenants where id=$1`, [f.a.tenantId],
  )
  return result.rows[0]
}

async function policyActivities(): Promise<ActivityRow[]> {
  const result = await pg.query<ActivityRow>(
    `select id, tenant_id, user_id, action, entity_type, entity_id, entity_name, description, metadata,
       created_at AT TIME ZONE 'UTC' AS created_at
     from activity_logs
     where tenant_id=$1 and entity_type='restaurant_service_charge'
     order by created_at asc, id asc`, [f.a.tenantId],
  )
  return result.rows
}

async function newPolicyActivities(beforeIds: ReadonlySet<string>): Promise<ActivityRow[]> {
  return (await policyActivities()).filter((row) => !beforeIds.has(row.id))
}

async function createAndSettleTenKwdDineIn(branch: BranchTarget, expected: ExpectedBill) {
  const tableId = crypto.randomUUID()
  await pg.query(
    'insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
    [tableId, f.a.tenantId, `SC-${branch.code}-${tableId.slice(0, 8)}`],
  )

  const orderRes = await createOrder(request('restaurant-orders', 'POST', {
    tableId,
    orderType: 'dine_in',
    posOpeningEntryId: branch.openingId,
    items: [{
      itemId: branch.itemId, itemName: 'Hummus', quantity: 8, unitPrice: '1.250',
      notes: null, modifiers: [],
    }],
  }))
  expect(orderRes.status).toBe(200)
  const bill = await orderRes.json()
  expect(bill).toMatchObject({
    branchId: branch.branchId,
    orderType: 'dine_in',
    subtotal: '10.000',
    taxAmount: '0.000',
    total: expected.total,
    servicePolicyRevision: expected.revision,
    serviceRateBps: expected.rateBps,
    serviceBase: '10.000',
    serviceAmount: expected.serviceAmount,
    serviceCurrency: 'KWD',
  })

  const orderDb = await pg.query<{
    branch_id: string
    subtotal: string
    total: string
    service_policy_revision: number
    service_rate_bps: number
    service_base: string
    service_amount: string
    service_currency: string
  }>(
    `select branch_id, subtotal, total, service_policy_revision, service_rate_bps,
       service_base, service_amount, service_currency
     from restaurant_orders where tenant_id=$1 and id=$2`, [f.a.tenantId, bill.id],
  )
  expect(orderDb.rows).toEqual([{
    branch_id: branch.branchId,
    subtotal: '10.000',
    total: expected.total,
    service_policy_revision: expected.revision,
    service_rate_bps: expected.rateBps,
    service_base: '10.000',
    service_amount: expected.serviceAmount,
    service_currency: 'KWD',
  }])

  const item = bill.items[0]
  const saleRes = await pay({
    restaurantOrderId: bill.id,
    orderType: 'dine_in',
    expectedUpdatedAt: bill.updatedAt,
    warehouseId: branch.warehouseId,
    posOpeningEntryId: branch.openingId,
    cartItems: [{
      restaurantOrderItemId: item.id, itemId: item.itemId, name: item.itemName,
      quantity: 8, unitPrice: '1.250', total: '10.000', modifiers: [],
      discount: '0.000', taxAmount: '0.000',
    }],
    subtotal: '10.000',
    discount: '0.000',
    tax: '0.000',
    tipAmount: '0.000',
    total: expected.total,
    serviceAmount: expected.serviceAmount,
    serviceBase: '10.000',
    serviceRateBps: expected.rateBps,
    servicePolicyRevision: String(expected.revision),
    payments: [{ method: 'cash', amount: expected.total }],
  })
  expect(saleRes.status).toBe(200)
  const { id: saleId } = await saleRes.json() as { id: string }

  const saleDb = await pg.query<{
    branch_id: string
    restaurant_order_id: string
    subtotal: string
    total: string
    change_amount: string
    service_policy_revision: number
    service_rate_bps: number
    service_base: string
    service_amount: string
  }>(
    `select branch_id, restaurant_order_id, subtotal, total, change_amount,
       service_policy_revision, service_rate_bps, service_base, service_amount
     from sales where tenant_id=$1 and id=$2`, [f.a.tenantId, saleId],
  )
  expect(saleDb.rows).toEqual([{
    branch_id: branch.branchId,
    restaurant_order_id: bill.id,
    subtotal: '10.000',
    total: expected.total,
    change_amount: '0.000',
    service_policy_revision: expected.revision,
    service_rate_bps: expected.rateBps,
    service_base: '10.000',
    service_amount: expected.serviceAmount,
  }])

  const lines = await pg.query<{
    line_kind: string | null
    item_id: string | null
    quantity: string
    total: string
    service_eligible_base: string | null
  }>(
    `select line_kind, item_id, quantity, total, service_eligible_base
     from sale_items where tenant_id=$1 and sale_id=$2 order by line_kind nulls last`,
    [f.a.tenantId, saleId],
  )
  expect(lines.rows.filter((row) => row.line_kind === 'goods')).toEqual([{
    line_kind: 'goods',
    item_id: branch.itemId,
    quantity: '8.000',
    total: '10.000',
    service_eligible_base: '10.000',
  }])
  const serviceLines = lines.rows.filter((row) => row.line_kind === 'service_charge')
  if (expected.serviceAmount === '0.000') {
    expect(serviceLines).toEqual([])
  } else {
    expect(serviceLines).toEqual([{
      line_kind: 'service_charge',
      item_id: null,
      quantity: '1.000',
      total: expected.serviceAmount,
      service_eligible_base: null,
    }])
  }
}

beforeEach(async () => {
  jest.clearAllMocks()
  await pg.query(
    'update items set track_stock=false where tenant_id=$1 and id in ($2,$3)',
    [f.a.tenantId, f.a1.line.itemId, f.a2.line.itemId],
  )
  await pg.query(
    "delete from role_permission_overrides where tenant_id=$1 and permission_key='manageSettings'",
    [f.a.tenantId],
  )
  await resetPolicy()
  ;(authWithCompany as jest.Mock).mockResolvedValue(session())
})

describe('service charge settings API', () => {
  it('reads the disabled default policy of a restaurant', async () => {
    const response = await GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      enabled: false, percentage: '0.00', rateBps: 0, revision: '0', updatedAt: null,
    })
  })

  it('requires authentication and refuses retail and salon companies without changing the policy', async () => {
    const beforeIds = new Set((await policyActivities()).map((row) => row.id))
    ;(authWithCompany as jest.Mock).mockResolvedValue(null)
    expect((await GET()).status).toBe(401)
    expect((await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })).status).toBe(401)

    try {
      for (const businessType of ['retail', 'salon'] as const) {
        await pg.query('update tenants set business_type=$1 where id=$2', [businessType, f.a.tenantId])
        ;(authWithCompany as jest.Mock).mockResolvedValue(session(f.cashier, { businessType }))

        const getRes = await GET()
        expect(getRes.status).toBe(400)
        expect(await getRes.json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })

        const putRes = await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })
        expect(putRes.status).toBe(400)
        expect(await putRes.json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })

        expect(await policyRow()).toMatchObject({
          business_type: businessType,
          service_charge_enabled: false,
          service_charge_rate_bps: null,
          service_charge_revision: 0,
        })
      }
      expect(await newPolicyActivities(beforeIds)).toEqual([])
    } finally {
      await resetPolicy()
    }
  })

  it('returns the same policy as GET after enabling and disabling', async () => {
    const enabled = await policyRequest({ enabled: true, percentage: '12.5', expectedRevision: '0' })
    expect(enabled.status).toBe(200)
    const saved = await enabled.json()
    expect(saved).toMatchObject({ enabled: true, rateBps: 1250, percentage: '12.50', revision: '1' })
    expect(saved).toEqual(await (await GET()).json())
    const disabled = await policyRequest({ enabled: false, expectedRevision: saved.revision })
    expect(disabled.status).toBe(200)
    const cleared = await disabled.json()
    expect(cleared).toMatchObject({ enabled: false, rateBps: 0, percentage: '0.00', revision: '2' })
    expect(cleared).toEqual(await (await GET()).json())
  })

  it('accepts the exact rate boundaries and uses a locked revision', async () => {
    const low = await policyRequest({ enabled: true, percentage: '0.01', expectedRevision: '0' })
    expect(low.status).toBe(200)
    expect(await low.json()).toMatchObject({ enabled: true, percentage: '0.01', revision: '1' })
    const high = await policyRequest({ enabled: true, percentage: '100', expectedRevision: '1' })
    expect(high.status).toBe(200)
    expect(await high.json()).toMatchObject({ enabled: true, percentage: '100.00', revision: '2' })
    const disable = await policyRequest({ enabled: false, expectedRevision: '2' })
    expect(disable.status).toBe(200)
    expect(await policyRow()).toMatchObject({
      service_charge_enabled: false, service_charge_rate_bps: null, service_charge_revision: 3,
    })
  })

  it('refuses invalid rates and prohibited overrides without changing the policy', async () => {
    const beforeIds = new Set((await policyActivities()).map((row) => row.id))
    for (const testCase of INVALID_ENABLED_RATE_CASES) {
      const response = await policyRequest(testCase.body)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_RATE_INVALID' })
    }
    const override = await policyRequest({
      enabled: true, percentage: '10', expectedRevision: '0', serviceAmount: '1.000',
    })
    expect(override.status).toBe(403)
    expect(await override.json()).toMatchObject({ code: 'SERVICE_CHARGE_OVERRIDE_FORBIDDEN' })
    expect(await policyRow()).toMatchObject({
      service_charge_enabled: false, service_charge_rate_bps: null, service_charge_revision: 0,
    })
    expect(await newPolicyActivities(beforeIds)).toEqual([])
  })

  it('refuses a stale revision without changing the policy or adding an activity', async () => {
    const beforeIds = new Set((await policyActivities()).map((row) => row.id))
    const first = await policyRequest({ enabled: true, percentage: '12.5', expectedRevision: '0' })
    expect(first.status).toBe(200)
    const stale = await policyRequest({ enabled: true, percentage: '15', expectedRevision: '0' })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: 'CONFLICT' })
    expect(await policyRow()).toMatchObject({
      service_charge_enabled: true, service_charge_rate_bps: 1250, service_charge_revision: 1,
    })
    expect(await newPolicyActivities(beforeIds)).toHaveLength(1)
  })

  it('commits one activity_logs record with tenant, actor, scope, time, previous and next settings for 10% to 15%', async () => {
    const enable = await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })
    expect(enable.status).toBe(200)
    const beforeIds = new Set((await policyActivities()).map((row) => row.id))

    const refused = await policyRequest({ enabled: true, percentage: '0', expectedRevision: '1' })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ code: 'SERVICE_CHARGE_RATE_INVALID' })
    expect(await newPolicyActivities(beforeIds)).toEqual([])

    const beforeUpdateMs = Date.now()
    const update = await policyRequest({ enabled: true, percentage: '15', expectedRevision: '1' })
    const afterUpdateMs = Date.now()
    expect(update.status).toBe(200)
    const saved = await update.json() as { enabled: boolean; rateBps: number; percentage: string; revision: string; updatedAt: string }
    expect(saved).toMatchObject({ enabled: true, rateBps: 1500, percentage: '15.00', revision: '2' })

    const committed = await newPolicyActivities(beforeIds)
    expect(committed).toHaveLength(1)
    expect(committed[0]).toMatchObject({
      tenant_id: f.a.tenantId,
      user_id: f.cashier,
      action: 'update',
      entity_type: 'restaurant_service_charge',
      entity_id: f.a.tenantId,
      entity_name: 'Restaurant service charge',
      description: 'Enabled restaurant service charge at 15.00%',
      metadata: {
        scope: { mode: 'company' },
        previous: { enabled: true, rateBps: 1000, percentage: '10.00', revision: '1' },
        next: { enabled: true, rateBps: 1500, percentage: '15.00', revision: '2' },
        changedAt: saved.updatedAt,
      },
    })
    const savedUpdatedAtMs = Date.parse(saved.updatedAt)
    expect(Number.isFinite(savedUpdatedAtMs)).toBe(true)
    expect(savedUpdatedAtMs).toBeGreaterThanOrEqual(beforeUpdateMs)
    expect(savedUpdatedAtMs).toBeLessThanOrEqual(afterUpdateMs)

    // PGlite can return a Date from Node's realm rather than Jest's VM realm, so
    // check the real Date internal slot instead of instanceof Date.
    const createdAtMs = Date.prototype.getTime.call(committed[0].created_at)
    expect(Number.isFinite(createdAtMs)).toBe(true)
    expect(createdAtMs).toBeGreaterThanOrEqual(beforeUpdateMs - 1000)
    expect(createdAtMs).toBeLessThanOrEqual(afterUpdateMs + 1000)
  })

  it('refuses forbidden roles and a branch-scoped session, while honoring an effective manageSettings grant', async () => {
    const beforeIds = new Set((await policyActivities()).map((row) => row.id))
    let managerId = ''

    for (const role of ['manager', 'cashier', 'waiter', 'chef'] as const) {
      const actorId = await f.a.actor(`settings-${role}`)
      if (role === 'manager') managerId = actorId
      await pg.query('update users set role=$1 where id=$2', [role, actorId])
      ;(authWithCompany as jest.Mock).mockResolvedValue(session(actorId, { role, isOwner: false }))
      const forbidden = await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })
      expect(forbidden.status).toBe(403)
      expect(await forbidden.json()).toMatchObject({ code: 'SERVICE_CHARGE_FORBIDDEN' })
    }

    ;(authWithCompany as jest.Mock).mockResolvedValue(session(f.otherBranch))
    expect((await GET()).status).toBe(403)
    expect((await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })).status).toBe(403)

    expect(await policyRow()).toMatchObject({
      service_charge_enabled: false, service_charge_rate_bps: null, service_charge_revision: 0,
    })
    expect(await newPolicyActivities(beforeIds)).toEqual([])

    try {
      await pg.query(
        `insert into role_permission_overrides (tenant_id, role, permission_key, is_granted)
         values ($1, 'manager', 'manageSettings', true)`, [f.a.tenantId],
      )
      ;(authWithCompany as jest.Mock).mockResolvedValue(session(managerId, { role: 'manager', isOwner: false }))
      const granted = await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })
      expect(granted.status).toBe(200)
      expect(await granted.json()).toMatchObject({
        enabled: true, rateBps: 1000, percentage: '10.00', revision: '1',
      })
      const committed = await newPolicyActivities(beforeIds)
      expect(committed).toHaveLength(1)
      expect(committed[0]).toMatchObject({
        tenant_id: f.a.tenantId,
        user_id: managerId,
        metadata: {
          next: { enabled: true, rateBps: 1000, percentage: '10.00', revision: '1' },
        },
      })
    } finally {
      await pg.query(
        "delete from role_permission_overrides where tenant_id=$1 and role='manager' and permission_key='manageSettings'",
        [f.a.tenantId],
      )
    }
  })

  it('rolls the policy back when the transactional audit fails', async () => {
    const beforeIds = new Set((await policyActivities()).map((row) => row.id))
    await pg.exec(`
      create or replace function fail_settings_service_charge_activity() returns trigger language plpgsql as $$
      begin
        if NEW.entity_type = 'restaurant_service_charge' then
          raise exception 'audit unavailable';
        end if;
        return NEW;
      end $$;
      create trigger fail_settings_service_charge_activity before insert on activity_logs
        for each row execute function fail_settings_service_charge_activity();
    `)
    try {
      const response = await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })
      expect(response.status).toBe(500)
    } finally {
      await pg.exec('drop trigger if exists fail_settings_service_charge_activity on activity_logs')
      await pg.exec('drop function if exists fail_settings_service_charge_activity()')
    }
    expect(await policyRow()).toMatchObject({
      service_charge_enabled: false, service_charge_rate_bps: null, service_charge_revision: 0,
    })
    expect(await newPolicyActivities(beforeIds)).toEqual([])
  })

  it('keeps the same policy for both branches of the company', async () => {
    const response = await policyRequest({ enabled: true, percentage: '12.5', expectedRevision: '0' })
    expect(response.status).toBe(200)
    const branches = await pg.query<{ id: string }>(
      'select id from branches where tenant_id=$1', [f.a.tenantId],
    )
    expect(branches.rows.length).toBeGreaterThanOrEqual(2)
    expect(await policyRow()).toMatchObject({
      service_charge_enabled: true, service_charge_rate_bps: 1250,
    })
  })

  it('applies disabled, 10%, 12.50% and re-disabled policies to KWD 10.000 dine-in invoices across both branches', async () => {
    const branches = branchTargets()
    const states: ReadonlyArray<{
      requestBody?: object
      expected: ExpectedBill
    }> = [
      { expected: { revision: 0, rateBps: 0, serviceAmount: '0.000', total: '10.000' } },
      {
        requestBody: { enabled: true, percentage: '10', expectedRevision: '0' },
        expected: { revision: 1, rateBps: 1000, serviceAmount: '1.000', total: '11.000' },
      },
      {
        requestBody: { enabled: true, percentage: '12.50', expectedRevision: '1' },
        expected: { revision: 2, rateBps: 1250, serviceAmount: '1.250', total: '11.250' },
      },
      {
        requestBody: { enabled: false, expectedRevision: '2' },
        expected: { revision: 3, rateBps: 0, serviceAmount: '0.000', total: '10.000' },
      },
    ]

    for (const state of states) {
      if (state.requestBody) {
        const res = await policyRequest(state.requestBody)
        expect(res.status).toBe(200)
        expect(await res.json()).toMatchObject({
          rateBps: state.expected.rateBps,
          revision: String(state.expected.revision),
        })
      }
      for (const branch of branches) {
        await createAndSettleTenKwdDineIn(branch, state.expected)
      }
    }
  }, 120000)

  it('AC-001/AC-002 lets real cashier users create and settle KWD 10.000 dine-in bills before enabling and across both branches at 10%', async () => {
    type CashierActor = { branch: BranchTarget; id: string; openingId: string }

    async function createRealCashier(branch: BranchTarget): Promise<CashierActor> {
      const tag = crypto.randomUUID()
      const { rows: [cashierUser] } = await pg.query<{
        id: string
        role: string
        custom_role_id: string | null
        access_mode: string
      }>(
        `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
         values ($1, $2, $3, 'fixture', 'cashier', 'company')
         returning id, role, custom_role_id, access_mode`,
        [
          f.a.tenantId,
          `AC001/002 Cashier ${branch.code}`,
          `ac001-002-cashier-${branch.code.toLowerCase()}-${tag}@kitchen-a.test`,
        ],
      )
      expect(cashierUser).toMatchObject({
        role: 'cashier', custom_role_id: null, access_mode: 'company',
      })
      expect(cashierUser.id).not.toBe(f.cashier)

      const branchFixture = branch.code === 'A1' ? f.a1 : f.a2
      const shift = await branchFixture.open(cashierUser.id, `${branch.code}-C${tag.slice(0, 8)}`)
      return { branch, id: cashierUser.id, openingId: shift.id }
    }

    async function createAndSettleAsCashier(actor: CashierActor, expected: ExpectedBill) {
      ;(authWithCompany as jest.Mock).mockResolvedValue(
        session(actor.id, { role: 'cashier', mode: 'company', isOwner: false }),
      )

      const tableId = crypto.randomUUID()
      await pg.query(
        'insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
        [tableId, f.a.tenantId, `SC-${actor.branch.code}-C-${tableId.slice(0, 8)}`],
      )

      const orderRes = await createOrder(request('restaurant-orders', 'POST', {
        tableId,
        orderType: 'dine_in',
        posOpeningEntryId: actor.openingId,
        items: [{
          itemId: actor.branch.itemId, itemName: 'Hummus', quantity: 8, unitPrice: '1.250',
          notes: null, modifiers: [],
        }],
      }))
      expect(orderRes.status).toBe(200)
      const bill = await orderRes.json()
      expect(bill).toMatchObject({
        branchId: actor.branch.branchId,
        orderType: 'dine_in',
        subtotal: '10.000',
        taxAmount: '0.000',
        total: expected.total,
        servicePolicyRevision: expected.revision,
        serviceRateBps: expected.rateBps,
        serviceBase: '10.000',
        serviceAmount: expected.serviceAmount,
        serviceCurrency: 'KWD',
      })

      const orderDb = await pg.query<{
        branch_id: string
        created_by: string | null
        order_type: string
        subtotal: string
        total: string
        service_policy_revision: number
        service_rate_bps: number
        service_base: string
        service_amount: string
        service_currency: string
      }>(
        `select branch_id, created_by, order_type, subtotal, total,
           service_policy_revision, service_rate_bps, service_base, service_amount, service_currency
         from restaurant_orders where tenant_id=$1 and id=$2`,
        [f.a.tenantId, bill.id],
      )
      expect(orderDb.rows).toEqual([{
        branch_id: actor.branch.branchId,
        created_by: actor.id,
        order_type: 'dine_in',
        subtotal: '10.000',
        total: expected.total,
        service_policy_revision: expected.revision,
        service_rate_bps: expected.rateBps,
        service_base: '10.000',
        service_amount: expected.serviceAmount,
        service_currency: 'KWD',
      }])

      const item = bill.items[0]
      const saleRes = await pay({
        restaurantOrderId: bill.id,
        orderType: 'dine_in',
        expectedUpdatedAt: bill.updatedAt,
        warehouseId: actor.branch.warehouseId,
        posOpeningEntryId: actor.openingId,
        cartItems: [{
          restaurantOrderItemId: item.id, itemId: item.itemId, name: item.itemName,
          quantity: 8, unitPrice: '1.250', total: '10.000', modifiers: [],
          discount: '0.000', taxAmount: '0.000',
        }],
        subtotal: '10.000',
        discount: '0.000',
        tax: '0.000',
        tipAmount: '0.000',
        total: expected.total,
        serviceAmount: expected.serviceAmount,
        serviceBase: '10.000',
        serviceRateBps: expected.rateBps,
        servicePolicyRevision: String(expected.revision),
        payments: [{ method: 'cash', amount: expected.total }],
      })
      expect(saleRes.status).toBe(200)
      const { id: saleId } = await saleRes.json() as { id: string }

      const saleDb = await pg.query<{
        branch_id: string
        restaurant_order_id: string
        created_by: string | null
        pos_opening_entry_id: string | null
        subtotal: string
        total: string
        change_amount: string
        service_policy_revision: number
        service_rate_bps: number
        service_base: string
        service_amount: string
      }>(
        `select branch_id, restaurant_order_id, created_by, pos_opening_entry_id,
           subtotal, total, change_amount, service_policy_revision, service_rate_bps,
           service_base, service_amount
         from sales where tenant_id=$1 and id=$2`,
        [f.a.tenantId, saleId],
      )
      expect(saleDb.rows).toEqual([{
        branch_id: actor.branch.branchId,
        restaurant_order_id: bill.id,
        created_by: actor.id,
        pos_opening_entry_id: actor.openingId,
        subtotal: '10.000',
        total: expected.total,
        change_amount: '0.000',
        service_policy_revision: expected.revision,
        service_rate_bps: expected.rateBps,
        service_base: '10.000',
        service_amount: expected.serviceAmount,
      }])

      const lines = await pg.query<{
        line_kind: string | null
        item_id: string | null
        quantity: string
        total: string
        service_eligible_base: string | null
      }>(
        `select line_kind, item_id, quantity, total, service_eligible_base
         from sale_items where tenant_id=$1 and sale_id=$2 order by line_kind nulls last`,
        [f.a.tenantId, saleId],
      )
      expect(lines.rows.filter((row) => row.line_kind === 'goods')).toEqual([{
        line_kind: 'goods',
        item_id: actor.branch.itemId,
        quantity: '8.000',
        total: '10.000',
        service_eligible_base: '10.000',
      }])
      const serviceLines = lines.rows.filter((row) => row.line_kind === 'service_charge')
      if (expected.serviceAmount === '0.000') {
        expect(serviceLines).toEqual([])
      } else {
        expect(serviceLines).toEqual([{
          line_kind: 'service_charge',
          item_id: null,
          quantity: '1.000',
          total: expected.serviceAmount,
          service_eligible_base: null,
        }])
      }
    }

    const overrides = await pg.query(
      `select id from role_permission_overrides where tenant_id=$1 and role='cashier'`,
      [f.a.tenantId],
    )
    expect(overrides.rows).toEqual([])

    const defaultRes = await GET()
    expect(defaultRes.status).toBe(200)
    expect(await defaultRes.json()).toEqual({
      enabled: false, percentage: '0.00', rateBps: 0, revision: '0', updatedAt: null,
    })

    const [branchA, branchB] = branchTargets()
    try {
      // AC-001: before enabling service charge, a real cashier creates and settles a KWD 10.000 dine-in bill.
      const cashierA = await createRealCashier(branchA)
      await createAndSettleAsCashier(cashierA, {
        revision: 0, rateBps: 0, serviceAmount: '0.000', total: '10.000',
      })

      // Return to the owner session to enable 10% via the policy route.
      ;(authWithCompany as jest.Mock).mockResolvedValue(session())
      const enabled = await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })
      expect(enabled.status).toBe(200)
      expect(await enabled.json()).toMatchObject({
        enabled: true, rateBps: 1000, percentage: '10.00', revision: '1',
      })

      // AC-002: two distinct real cashiers create and settle KWD 10.000 dine-in bills across both branches.
      const cashierB = await createRealCashier(branchB)
      expect(cashierA.id).not.toBe(cashierB.id)
      expect(cashierA.branch.branchId).not.toBe(cashierB.branch.branchId)
      expect(cashierA.openingId).not.toBe(cashierB.openingId)

      for (const actor of [cashierA, cashierB]) {
        await createAndSettleAsCashier(actor, {
          revision: 1, rateBps: 1000, serviceAmount: '1.000', total: '11.000',
        })
      }
    } finally {
      ;(authWithCompany as jest.Mock).mockResolvedValue(session())
      await resetPolicy()
    }
  }, 90000)
})
