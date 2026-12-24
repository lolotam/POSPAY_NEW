/** @jest-environment node */
import { NextRequest } from 'next/server'
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'
import { setRequestScope } from '@/lib/branches/scope'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { errorContractHeaders } from '@/lib/errors/contract'
import { GET as getSettings, PUT as putSettings } from '../accounting/settings/route'
import { PUT as voidSale } from '../sales/[id]/route'
import { POST as resumeOrder } from '../restaurant-orders/[id]/resume/route'

function request(path: string, method = 'GET', data?: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: data && JSON.stringify(data),
  })
}

async function read(response: Response) {
  expect(response.status).toBe(200)
  return response.json()
}

it.each(['equal', 'item'])('allocates the KWD 9.000 example by %s', async mode => {
  const { rows, t7, split } = await freshSplitScenario(false, mode === 'equal' ? '0.751' : '0.750')
  const id = t7.order.id
  const restaurantOrderItemId = t7.sources[0].id
  await rows('update restaurant_order_items set quantity=case when id=$1 then 3 else 0 end where order_id=$2',
    [restaurantOrderItemId, id])
  await rows('update restaurant_orders set subtotal=9,total=9 where id=$1', [id])
  const proposal = { mode, expectedUpdatedAt: t7.order.updatedAt.toISOString(),
    ...(mode === 'equal' ? { partCount: 3 } : {
      parts: ['1', '2'].map((quantity, i) => ({ partNo: i + 1, lines: [{ restaurantOrderItemId, quantity }] })),
    }) }
  const preview = await read(await split({ ...proposal, action: 'preview' }))
  await read(await split({ ...proposal, action: 'confirm', previewDigest: preview.previewDigest }))
  expect(await rows('select total,delivery_fee from restaurant_bill_parts where order_id=$1 order by part_no', [id]))
    .toEqual(mode === 'equal' ? [
      { total: '3.251', delivery_fee: '0.251' }, { total: '3.250', delivery_fee: '0.250' },
      { total: '3.250', delivery_fee: '0.250' },
    ] : [{ total: '3.250', delivery_fee: '0.250' }, { total: '6.500', delivery_fee: '0.500' }])
}, 120000)

describe.each(['0.000', '0.001', '0.750', '0.751'])('accepted split fee %s', fee => {
  it.each(['edit', 'resplit', 'void'])('preserves issued evidence on %s', async action => {
    const { t7, rows, confirm, sale, split, order } = await freshSplitScenario(false, fee)
    const id = t7.order.id
    await rows(`update restaurant_orders set delivery_policy_state='accepted',delivery_area_name='Salmiya',
      delivery_address='Block 2',delivery_phone='00123456',delivery_accepted_at=now(),
      delivery_decision_revision=1,delivery_policy_revision=3,delivery_eligible_amount=5.250,
      delivery_decision=$2 where id=$1`, [id, JSON.stringify({ deliveryFee: fee, currency: 'KWD', exceptions: [] })])
    const { saved, body } = await confirm(undefined, 3)
    const invoice = await read(await sale(body))
    const first = saved.split.parts[0]
    if (action === 'edit') {
      for (const change of [{ deliveryFee: '2.000' }, { deliveryFee: fee, deliveryAddress: 'Block 9' }]) {
        expect((await order({ expectedUpdatedAt: invoice.updatedAt, ...change })).status).toBe(409)
      }
      expect(await rows('select split_allocation_digest from restaurant_orders where id=$1', [id]))
        .toEqual([{ split_allocation_digest: saved.split.allocationDigest }])
    } else if (action === 'void') {
      await read(await voidSale(request('sales/' + invoice.id, 'PUT', { voidReason: 'Replace invoice' }),
        { params: Promise.resolve({ id: invoice.id }) }))
      expect(await rows('select delivery_fee from restaurant_bill_parts where order_id=$1 order by part_no desc limit 1', [id]))
        .toEqual([{ delivery_fee: first.deliveryFee }])
    } else {
      const expectedUpdatedAt = invoice.updatedAt
      const merge = await read(await split({ action: 'preview', operation: 'merge_unpaid', expectedUpdatedAt }))
      const merged = await read(await split({ action: 'merge_unpaid', expectedUpdatedAt, previewDigest: merge.previewDigest }))
      const proposal = { expectedUpdatedAt: merged.updatedAt, mode: 'equal', partCount: 3 }
      const preview = await read(await split({ ...proposal, action: 'preview', operation: 'resplit_unpaid' }))
      await read(await split({ ...proposal, action: 'resplit_unpaid', previewDigest: preview.previewDigest }))
    }
    expect(await rows('select delivery_fee_charged from sales where id=$1', [invoice.id]))
      .toEqual([{ delivery_fee_charged: first.deliveryFee }])
    expect(await rows(`select sum(p.delivery_fee) fee from restaurant_bill_parts p where p.order_id=$1
      and not exists(select 1 from sales s where s.restaurant_bill_part_id=p.id and s.status='void')`, [id]))
      .toEqual([{ fee }])
  }, 120000)
})

it('settles both shares of a resumed delivery order', async () => {
  const { f, t7, confirm, partBody, sale } = await freshSplitScenario(false, '0.751')
  const { saved } = await confirm(undefined, 2)
  const id = t7.order.id
  const resumed = await read(await resumeOrder(request(`restaurant-orders/${id}/resume`, 'POST', {
    branchId: f.a1.branchId,
    expectedUpdatedAt: saved.updatedAt,
  }), { params: Promise.resolve({ id }) }))
  const [firstPart, secondPart] = saved.split.parts
  const first = await read(await sale(partBody(firstPart, resumed.updatedAt, saved.split.allocationDigest)))
  const second = await read(await sale(partBody(secondPart, first.updatedAt, saved.split.allocationDigest)))
  expect(second.id).not.toBe(first.id)
}, 120000)

it.each([
  ['KWD', '0.751', 3, ['0.251', '0.250', '0.250']],
  ['BHD', '0.002', 4, ['0.001', '0.001', '0.000', '0.000']],
  ['SAR', '0.05', 3, ['0.020', '0.020', '0.010']],
  ['AED', '1.01', 2, ['0.510', '0.500']],
  ['KWD', '0.000', 2, ['0.000', '0.000']],
] as const)('saves the exact %s delivery fee %s across %s equal parts', async (currency, fee, count, shares) => {
  const { f, t7, rows, confirm } = await freshSplitScenario(false, fee)
  await rows('update tenants set currency=$1 where id=$2', [currency, f.a.tenantId])
  try {
    await confirm(undefined, count)
    expect(await rows('select delivery_fee from restaurant_bill_parts where order_id=$1 order by part_no', [t7.order.id]))
      .toEqual(shares.map(delivery_fee => ({ delivery_fee })))
    expect(await rows(`select sum(p.delivery_fee)=o.delivery_fee as fee_matches,
      sum(p.total)=o.total+o.delivery_fee as total_matches
      from restaurant_orders o join restaurant_bill_parts p on p.order_id=o.id
      where o.id=$1 group by o.id`, [t7.order.id])).toEqual([{ fee_matches: true, total_matches: true }])
  } finally {
    await rows("update tenants set currency='KWD' where id=$1", [f.a.tenantId])
  }
}, 120000)

it('rejects a stored delivery fee that exceeds the currency precision', async () => {
  const { f, t7, rows, split } = await freshSplitScenario(false, '0.751')
  await rows("update tenants set currency='SAR' where id=$1", [f.a.tenantId])
  try {
    const preview = () => split({ action: 'preview', mode: 'equal', partCount: 3,
      expectedUpdatedAt: t7.order.updatedAt.toISOString() })
    const response = await preview()
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'SPLIT_PRECISION' })

    await rows('update restaurant_orders set delivery_fee=0.750,total=5.251 where id=$1', [t7.order.id])
    const mismatch = await preview()
    expect(mismatch.status).toBe(409)
    expect(await mismatch.json()).toMatchObject({ error: 'SPLIT_TOTAL_CHANGED' })
    expect(await rows('select id from restaurant_bill_parts where order_id=$1', [t7.order.id])).toEqual([])
  } finally {
    await rows("update tenants set currency='KWD' where id=$1", [f.a.tenantId])
  }
}, 120000)

it('guards and audits a split delivery fee edit', async () => {
  const { f, t7, confirm, order, sale, rows } = await freshSplitScenario(false, '0.751')
  const { saved, body } = await confirm(undefined, 3)
  const actAs = (role: string) => (authWithCompany as jest.Mock).mockResolvedValueOnce({
    user: { id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
      role, mode: 'company', isOwner: false, businessType: 'restaurant' },
  })
  actAs('chef')
  expect((await order({ expectedUpdatedAt: saved.updatedAt, deliveryFee: '0.800' })).status).toBe(403)

  const otherBranchSession = {
    user: { id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
      role: 'owner', mode: 'scoped', isOwner: true, businessType: 'restaurant' },
  }
  setRequestScope(otherBranchSession, { mode: 'scoped', branchIds: [f.a2.branchId] })
  ;(authWithCompany as jest.Mock).mockResolvedValueOnce(otherBranchSession)
  const outOfScope = await order({ expectedUpdatedAt: saved.updatedAt, deliveryFee: '0.800' })
  expect(outOfScope.status).toBe(404)

  const first = await read(await sale(body))
  const edit = { expectedUpdatedAt: first.updatedAt, deliveryFee: '0.800' }
  // The waiter never touches the delivery of the counter: the refusal comes
  // from the type of the stored order, before the gate of the manager.
  actAs('waiter')
  const orderTypeDenied = await order(edit)
  expect(orderTypeDenied.status).toBe(403)
  expect(await orderTypeDenied.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
  // The cashier takes the orders of the restaurant, so he reaches the gate of
  // the manager: the fee of a split bill is the work of a manager.
  actAs('cashier')
  const denied = await order(edit)
  expect(denied.status).toBe(403)
  expect(await denied.json()).toMatchObject({ code: 'SPLIT_MANAGER_REQUIRED' })

  ;(logAndBroadcast as jest.Mock).mockClear()
  await read(await order(edit))
  expect(await rows(`select metadata from activity_logs where entity_id=$1
    and description='Updated delivery fee on a split restaurant order.'`, [t7.order.id])).toEqual([
    { metadata: { branchId: f.a1.branchId, previousDeliveryFee: '0.751', deliveryFee: '0.800' } },
  ])
  expect(logAndBroadcast).toHaveBeenCalledWith(f.a.tenantId, 'restaurant-order', 'updated', t7.order.id,
    { branchIds: [f.a1.branchId] })
}, 120000)

it('keeps the issued fee through merge, resplit and a delivery fee edit on a partially invoiced bill', async () => {
  const { confirm, t7, rows, sale, split, order } = await freshSplitScenario(false, '0.751')
  const { body } = await confirm(undefined, 3)
  const invoice = await read(await sale(body))
  const allocation = () => rows(`select id,mode,delivery_fee,total from restaurant_bill_parts
    where order_id=$1 order by part_no`, [t7.order.id])
  const [issued] = await allocation()

  const merge = { expectedUpdatedAt: invoice.updatedAt }
  const mergePreview = await read(await split({ ...merge, action: 'preview', operation: 'merge_unpaid' }))
  const merged = await read(await split({ ...merge, action: 'merge_unpaid', previewDigest: mergePreview.previewDigest }))
  expect(await allocation()).toEqual([issued, expect.objectContaining({ mode: 'remaining', delivery_fee: '0.500' })])

  const version = await read(await split({
    action: 'preview', operation: 'resplit_unpaid', mode: 'equal', partCount: 2,
    expectedUpdatedAt: merged.updatedAt,
  }))
  const resplit = await read(await split({
    action: 'resplit_unpaid', mode: 'equal', partCount: 2,
    expectedUpdatedAt: version.expectedUpdatedAt, previewDigest: version.previewDigest,
  }))
  expect(await allocation()).toEqual([
    issued, expect.objectContaining({ delivery_fee: '0.250' }), expect.objectContaining({ delivery_fee: '0.250' }),
  ])
  const rejected = await order({ expectedUpdatedAt: resplit.updatedAt, deliveryFee: '0.250' })
  expect(rejected.status).toBe(409)
  expect(await rejected.json()).toMatchObject({ issue: { code: 'SPLIT_DELIVERY_FEE' } })
  const edited = await read(await order({ expectedUpdatedAt: resplit.updatedAt, deliveryFee: '0.802' }))
  expect(edited.splitAllocationDigest).not.toBe(resplit.splitAllocationDigest)
  expect(await allocation()).toEqual([
    issued, expect.objectContaining({ delivery_fee: '0.276' }), expect.objectContaining({ delivery_fee: '0.275' }),
  ])
}, 120000)

it('keeps the invoice and bill version when another delivery part has a pending payment', async () => {
  const { t7, confirm, sale, rows } = await freshSplitScenario(false, '0.751')
  const { saved, body } = await confirm(undefined, 2)
  const first = await read(await sale(body))
  await rows(`update restaurant_bill_parts set pending_attempt_key=$1,pending_attempt='{}'
    where id=$2`, [crypto.randomUUID(), saved.split.parts[1].id])
  const version = () => rows('select updated_at::text from restaurant_orders where id=$1', [t7.order.id])
  const before = await version()

  ;(logAndBroadcast as jest.Mock).mockClear()
  const rejected = await voidSale(request('sales/' + first.id, 'PUT', { voidReason: 'Pending split payment' }), {
    params: Promise.resolve({ id: first.id }),
  })
  expect(rejected.status).toBe(409)
  expect(await rejected.json()).toMatchObject({ issue: { code: 'SPLIT_DELIVERY_VOID_PENDING' } })
  expect(await rows('select status from sales where id=$1', [first.id])).toEqual([{ status: 'completed' }])
  expect(await version()).toEqual(before)
  expect(logAndBroadcast).not.toHaveBeenCalled()
}, 120000)

it('posts and reverses each item split fee against its original delivery revenue account', async () => {
  const { f, t7, rows, confirm, partBody, sale, order } = await freshSplitScenario(true, '0.751')
  const tenantId = f.a.tenantId
  const addAccount = async (tenant: string, number: string, active = true, group = false, income = true) => {
    const [account] = await rows(`insert into chart_of_accounts
      (tenant_id,account_number,name,root_type,account_type,is_active,is_group)
      values($1,$2,$2,$3,$4,$5,$6) returning id`, [tenant, number,
      income ? 'income' : 'asset', income ? 'income_account' : 'bank', active, group])
    return account.id as string
  }
  const fallback = await addAccount(tenantId, '4130')
  const other = await addAccount(tenantId, '4300')
  const preferred = await addAccount(tenantId, '4150')
  const setAccount = (account: string | null) => putSettings(
    request('accounting/settings', 'PUT', { deliveryRevenueAccountId: account }),
  )
  const feeEntries = (id: string, remarks = 'Delivery fee revenue') =>
    rows('select account_id,debit,credit from gl_entries where voucher_id=$1 and remarks=$2', [id, remarks])

  await read(await setAccount(preferred))
  expect(await read(await getSettings(request('accounting/settings')))).toMatchObject({ deliveryRevenueAccountId: preferred })
  for (const invalid of [
    await addAccount(f.b.tenantId, '4150'),
    await addAccount(tenantId, '4151', false),
    await addAccount(tenantId, '4152', true, true),
    await addAccount(tenantId, '4153', true, false, false),
  ]) {
    const rejected = await setAccount(invalid)
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({ issue: { code: 'INVALID_DELIVERY_REVENUE_ACCOUNT' } })
  }
  // The database also rejects a cross-company reference independently of the API.
  await expect(rows(`update accounting_settings set delivery_revenue_account_id=
    (select id from chart_of_accounts where tenant_id=$2 and account_number='4150') where tenant_id=$1`,
  [tenantId, f.b.tenantId])).rejects.toMatchObject({ code: '23503' })

  const { saved, body } = await confirm()
  expect(await rows('select delivery_fee from restaurant_bill_parts where order_id=$1 order by part_no', [t7.order.id]))
    .toEqual([{ delivery_fee: '0.465' }, { delivery_fee: '0.286' }])
  for (const invalidState of ['is_active=false', 'is_group=true', "root_type='expense'"]) {
    await rows(`update chart_of_accounts set ${invalidState} where id=$1`, [preferred])
    const refused = await sale(body)
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ code: 'GL_ACCOUNT_INVALID' })
    expect(await rows('select id from sales where restaurant_order_id=$1', [t7.order.id])).toEqual([])
    await rows("update chart_of_accounts set is_active=true,is_group=false,root_type='income' where id=$1", [preferred])
  }
  const first = await read(await sale(body))
  expect(await feeEntries(first.id)).toEqual([{ account_id: preferred, debit: '0.000', credit: '0.465' }])
  const secondPart = partBody(saved.split.parts[1], first.updatedAt, saved.split.allocationDigest)
  const second = await read(await order({
    status: 'completed', restaurantBillPartId: secondPart.restaurantBillPartId, expectedUpdatedAt: first.updatedAt,
    allocationDigest: secondPart.allocationDigest, posOpeningEntryId: secondPart.posOpeningEntryId,
    total: secondPart.total, payments: [{ method: 'cash', amount: secondPart.total }],
  }))
  expect(await rows('select delivery_fee_charged,total from sales where id in ($1,$2) order by restaurant_part_no',
    [first.id, second.id])).toEqual([
    { delivery_fee_charged: '0.465', total: '3.715' }, { delivery_fee_charged: '0.286', total: '2.286' },
  ])

  expect(await read(await setAccount(null))).toMatchObject({ deliveryRevenueAccountId: null })
  const lines = await rows('select id,item_id,item_name,unit_price,total from sale_items where sale_id=$1 order by item_name', [first.id])
  const returnLine = (line: (typeof lines)[number], amount: string) => ({
    warehouseId: body.warehouseId, posOpeningEntryId: body.posOpeningEntryId, isReturn: true,
    returnAgainst: first.id, refundMethod: 'cash', refundAmount: amount,
    subtotal: '-' + line.total, total: '-' + amount,
    cartItems: [{ itemId: line.item_id, name: line.item_name, originalSaleItemId: line.id,
      unitPrice: line.unit_price, quantity: -1 }],
  })
  const [burger, tea] = lines
  const partial = await read(await sale(returnLine(burger, '3.000')))
  const finalPayload = returnLine(tea, '0.715')
  const final = await read(await sale(finalPayload))
  expect((await sale(finalPayload)).status).toBe(400)
  const returns = await rows('select id,total,delivery_fee_charged from sales where return_against=$1', [first.id])
  expect(returns).toHaveLength(2)
  expect(returns).toEqual(expect.arrayContaining([
      { id: partial.id, total: '3.000', delivery_fee_charged: null },
      { id: final.id, total: '0.715', delivery_fee_charged: '0.465' },
    ]))
  expect(await feeEntries(partial.id, 'Delivery fee reversal on return')).toEqual([])
  expect(await feeEntries(final.id, 'Delivery fee reversal on return'))
    .toEqual([{ account_id: preferred, debit: '0.465', credit: '0.000' }])
  ;(logAndBroadcast as jest.Mock).mockClear()
  await read(await voidSale(request('sales/' + second.id, 'PUT', { voidReason: 'Test delivery part void' }), {
    params: Promise.resolve({ id: second.id }),
  }))
  expect(logAndBroadcast).toHaveBeenCalledWith(tenantId, 'restaurant-order', 'updated', t7.order.id,
    { branchIds: [f.a1.branchId] })
  expect(await feeEntries(second.id, 'Reversal: Delivery fee revenue'))
    .toEqual([{ account_id: preferred, debit: '0.286', credit: '0.000' }])

  for (const account of [fallback, other, f.accounts.accounts.income]) {
    const scenario = await freshSplitScenario(false, '0.751')
    const { body } = await scenario.confirm()
    const invoice = await read(await scenario.sale(body))
    expect(await feeEntries(invoice.id)).toEqual([{ account_id: account, debit: '0.000', credit: '0.465' }])
    if (account !== f.accounts.accounts.income) {
      await rows('update chart_of_accounts set is_active=false where id=$1', [account])
    }
  }
}, 120000)

it('saves the delivery revenue setting and creates a delivery split as app_user', async () => {
  // The split-scenario hooks set DATABASE_APP_ROLE for the real tenant transactions.
  const { f, t7, rows, confirm } = await freshSplitScenario(false, '0.750')
  const [account] = await rows(`insert into chart_of_accounts
    (tenant_id, account_number, name, root_type, account_type)
    values ($1, '4160', 'Delivery Revenue', 'income', 'income_account') returning id`, [f.a.tenantId])

  await read(await putSettings(request('accounting/settings', 'PUT', { deliveryRevenueAccountId: account.id })))
  expect(await read(await getSettings(request('accounting/settings')))).toMatchObject({
    deliveryRevenueAccountId: account.id,
  })

  await confirm(undefined, 2)
  expect(await rows(`select part_no, delivery_fee, total from restaurant_bill_parts
    where tenant_id = $1 and order_id = $2 order by part_no`, [f.a.tenantId, t7.order.id])).toEqual([
    { part_no: 1, delivery_fee: '0.375', total: '3.000' },
    { part_no: 2, delivery_fee: '0.375', total: '3.000' },
  ])
}, 120000)
