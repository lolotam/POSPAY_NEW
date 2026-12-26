/** @jest-environment node */
import { NextRequest } from 'next/server'
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'
import { GET, POST } from '@/app/api/pos/payment-attempts/route'

const endpoint = 'http://localhost/api/pos/payment-attempts'
const identity = { terminalId: 'POS-1', businessDate: '2026-12-18' }
const request = (body: object) =>
  new NextRequest(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
const command = (body: object) => POST(request(body))

function scenario() {
  const { f, rows } = splitScenario()
  const attemptKey = crypto.randomUUID()
  const itemUnitId = crypto.randomUUID()
  const otherItemUnitId = crypto.randomUUID()
  const shift = f.openings[0]

  jest.mocked(authWithCompany).mockResolvedValue({
    user: {
      id: f.cashier,
      tenantId: f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'retail',
    },
  } as Awaited<ReturnType<typeof authWithCompany>>)

  const cartonSale = {
    uomContractVersion: 1,
    isReturn: false,
    warehouseId: f.a1.warehouseId,
    subtotal: '8.400',
    total: '8.400',
    cartItems: [
      {
        itemId: f.a1.line.itemId,
        itemUnitId,
        unitVersion: 1,
        conversionFactor: '24',
        baseQuantity: '24',
        quantity: '1',
        unitPrice: '8.400',
        total: '8.400',
      },
    ],
  }

  const measuredSale = {
    uomContractVersion: 1,
    isReturn: false,
    warehouseId: f.a1.warehouseId,
    subtotal: '0.840',
    total: '0.840',
    cartItems: [
      {
        itemId: f.a1.line.itemId,
        itemUnitId,
        unitVersion: 1,
        conversionFactor: '1',
        baseQuantity: '0.350',
        measuredQuantity: '350',
        measurementUnitCode: 'g',
        quantity: '1',
        unitPrice: '0.840',
        total: '0.840',
      },
    ],
  }

  const protect = (
    sale: unknown,
    overrides: Partial<{
      attemptKey: string
      total: string
      depositApplied: string
      method: 'card' | 'knet'
    }> = {},
  ) => {
    const key = overrides.attemptKey ?? attemptKey
    const total = overrides.total ?? '8.400'
    const method = overrides.method ?? 'card'
    return {
      action: 'protect_payment',
      operation: 'pos_sale',
      attemptKey: key,
      posOpeningEntryId: shift.id,
      currency: 'KWD',
      total,
      ...(overrides.depositApplied !== undefined ? { depositApplied: overrides.depositApplied } : {}),
      payments: [{ method, amount: total, ...identity }],
      sale,
    }
  }

  return { f, rows, shift, attemptKey, itemUnitId, otherItemUnitId, cartonSale, measuredSale, protect }
}

beforeEach(async () => {
  const { f, rows } = splitScenario()
  await rows(
    `insert into warehouse_stock (tenant_id,warehouse_id,item_id,current_stock)
     values ($1,$2,$3,10) on conflict do nothing`,
    [f.a.tenantId, f.a1.warehouseId, f.a1.line.itemId],
  )
})

it('protects a valid v1 carton snapshot, replays idempotently, and preserves exact fields in GET and DB', async () => {
  const { rows, attemptKey, itemUnitId, cartonSale, protect } = scenario()

  const created = await command(protect(cartonSale))
  expect(created.status).toBe(200)
  const createdBody = (await created.json()) as {
    created: boolean
    attemptRevision: number
    terms: { sale: typeof cartonSale }
  }
  expect(createdBody).toMatchObject({ created: true, attemptRevision: 1 })
  expect(createdBody.terms.sale).toMatchObject({
    uomContractVersion: 1,
    isReturn: false,
    warehouseId: cartonSale.warehouseId,
    total: '8.400',
    cartItems: [
      expect.objectContaining({
        itemUnitId,
        unitVersion: 1,
        conversionFactor: '24',
        baseQuantity: '24',
        quantity: '1',
        unitPrice: '8.400',
        total: '8.400',
      }),
    ],
  })

  const replay = await command(protect(cartonSale))
  expect(replay.status).toBe(200)
  expect(await replay.json()).toMatchObject({ created: false, attemptRevision: 1 })

  const read = await GET(new NextRequest(`${endpoint}?attemptKey=${attemptKey}`))
  expect(read.status).toBe(200)
  const readBody = (await read.json()) as { terms: { sale: typeof cartonSale } }
  expect(readBody.terms.sale).toEqual(cartonSale)

  const dbRows = await rows(
    "select terms->'sale' as sale from pos_payment_attempts where attempt_key=$1",
    [attemptKey],
  )
  expect(dbRows).toHaveLength(1)
  expect(dbRows[0]?.sale).toEqual(cartonSale)
})

it('rejects same attemptKey and total with altered itemUnitId, bumped unitVersion, or changed measuredQuantity', async () => {
  const { rows, attemptKey, otherItemUnitId, cartonSale, measuredSale, protect } = scenario()

  expect((await command(protect(cartonSale))).status).toBe(200)

  const swappedUnit = {
    ...cartonSale,
    cartItems: [{ ...cartonSale.cartItems[0], itemUnitId: otherItemUnitId }],
  }
  const swappedResponse = await command(protect(swappedUnit))
  expect({ status: swappedResponse.status, body: await swappedResponse.json() }).toMatchObject({
    status: 409,
    body: { code: 'POS_ATTEMPT_TERMS' },
  })

  const bumpedVersion = {
    ...cartonSale,
    cartItems: [{ ...cartonSale.cartItems[0], unitVersion: 2 }],
  }
  const bumpedResponse = await command(protect(bumpedVersion))
  expect({ status: bumpedResponse.status, body: await bumpedResponse.json() }).toMatchObject({
    status: 409,
    body: { code: 'POS_ATTEMPT_TERMS' },
  })

  const dbCarton = await rows(
    "select terms->'sale' as sale from pos_payment_attempts where attempt_key=$1",
    [attemptKey],
  )
  expect(dbCarton[0]?.sale).toEqual(cartonSale)

  const measuredKey = crypto.randomUUID()
  expect((await command(protect(measuredSale, { attemptKey: measuredKey, total: '0.840' }))).status).toBe(200)

  const changedMeasurement = {
    ...measuredSale,
    cartItems: [{ ...measuredSale.cartItems[0], measuredQuantity: '400' }],
  }
  const changedResponse = await command(
    protect(changedMeasurement, { attemptKey: measuredKey, total: '0.840' }),
  )
  expect({ status: changedResponse.status, body: await changedResponse.json() }).toMatchObject({
    status: 409,
    body: { code: 'POS_ATTEMPT_TERMS' },
  })

  const dbMeasured = await rows(
    "select terms->'sale' as sale from pos_payment_attempts where attempt_key=$1",
    [measuredKey],
  )
  expect(dbMeasured[0]?.sale).toEqual(measuredSale)
})

it('protects a valid v1 measured 350 g sale at 0.840 KWD and reads back exact measurement fields', async () => {
  const { rows, attemptKey, measuredSale, protect } = scenario()

  const created = await command(protect(measuredSale, { total: '0.840' }))
  expect(created.status).toBe(200)
  expect(await created.json()).toMatchObject({ created: true })

  const read = await GET(new NextRequest(`${endpoint}?attemptKey=${attemptKey}`))
  expect(read.status).toBe(200)
  const readBody = (await read.json()) as {
    terms: { sale: { cartItems: Array<Record<string, unknown>> } }
  }
  expect(readBody.terms.sale.cartItems[0]).toMatchObject({
    measuredQuantity: '350',
    measurementUnitCode: 'g',
    baseQuantity: '0.350',
    total: '0.840',
  })

  const dbRows = await rows(
    "select terms->'sale'->'cartItems'->0->>'measuredQuantity' as mq, terms->'sale'->'cartItems'->0->>'measurementUnitCode' as mu from pos_payment_attempts where attempt_key=$1",
    [attemptKey],
  )
  expect(dbRows).toEqual([{ mq: '350', mu: 'g' }])
})

it('protects a valid v1 carton sale when total plus depositApplied matches sale.total', async () => {
  const { rows, attemptKey, cartonSale, protect } = scenario()

  const created = await command(protect(cartonSale, { total: '5.400', depositApplied: '3.000' }))
  expect(created.status).toBe(200)
  const createdBody = (await created.json()) as {
    created: boolean
    attemptRevision: number
    terms: { depositApplied: string; sale: typeof cartonSale }
  }
  expect(createdBody).toMatchObject({ created: true, attemptRevision: 1 })
  expect(createdBody.terms.depositApplied).toBe('3.000')
  expect(createdBody.terms.sale).toEqual(cartonSale)

  const read = await GET(new NextRequest(`${endpoint}?attemptKey=${attemptKey}`))
  expect(read.status).toBe(200)
  const readBody = (await read.json()) as {
    terms: { depositApplied: string; sale: typeof cartonSale }
  }
  expect(readBody.terms.depositApplied).toBe('3.000')
  expect(readBody.terms.sale).toEqual(cartonSale)

  const dbRows = await rows(
    "select terms->'sale' as sale, terms->>'depositApplied' as deposit_applied from pos_payment_attempts where attempt_key=$1",
    [attemptKey],
  )
  expect(dbRows).toHaveLength(1)
  expect(dbRows[0]).toEqual({ sale: cartonSale, deposit_applied: '3.000' })
})

it('refuses invalid v1 snapshots, returns, and total mismatches before writing any DB row', async () => {
  const { rows, cartonSale, protect } = scenario()

  const cases: Array<{
    label: string
    sale: Record<string, unknown>
    total?: string
    depositApplied?: string
    expectedStatus: number
    expectedCode: string
  }> = [
    {
      label: 'uomContractVersion null',
      sale: { ...cartonSale, uomContractVersion: null },
      expectedStatus: 400,
      expectedCode: 'UOM_SNAPSHOT_INVALID',
    },
    {
      label: 'itemUnitId empty string',
      sale: { ...cartonSale, cartItems: [{ ...cartonSale.cartItems[0], itemUnitId: '' }] },
      expectedStatus: 400,
      expectedCode: 'UOM_REFERENCE_INVALID',
    },
    {
      label: 'missing itemUnitId',
      sale: (() => {
        const line: Record<string, unknown> = { ...cartonSale.cartItems[0] }
        delete line.itemUnitId
        return { ...cartonSale, cartItems: [line] }
      })(),
      expectedStatus: 400,
      expectedCode: 'UOM_UNIT_REQUIRED',
    },
    {
      label: 'unpaired measuredQuantity',
      sale: {
        ...cartonSale,
        cartItems: [{ ...cartonSale.cartItems[0], measuredQuantity: '350' }],
      },
      expectedStatus: 400,
      expectedCode: 'UOM_MEASUREMENT_INVALID',
    },
    {
      label: 'server-owned unitCode',
      sale: {
        ...cartonSale,
        cartItems: [{ ...cartonSale.cartItems[0], unitCode: 'CTN' }],
      },
      expectedStatus: 400,
      expectedCode: 'UOM_SNAPSHOT_INVALID',
    },
    {
      label: 'v1 isReturn true',
      sale: { ...cartonSale, isReturn: true },
      expectedStatus: 400,
      expectedCode: 'POS_ATTEMPT_TERMS',
    },
    {
      label: 'v1 sale.total mismatch vs input.total',
      sale: { ...cartonSale, total: '8.500' },
      total: '8.400',
      expectedStatus: 409,
      expectedCode: 'POS_ATTEMPT_TERMS',
    },
    {
      label: 'v1 sale.total mismatch vs input.total + depositApplied',
      sale: { ...cartonSale, total: '8.400' },
      total: '5.000',
      depositApplied: '3.000',
      expectedStatus: 409,
      expectedCode: 'POS_ATTEMPT_TERMS',
    },
    {
      label: 'omitted line.unitPrice',
      sale: (() => {
        const line: Record<string, unknown> = { ...cartonSale.cartItems[0] }
        delete line.unitPrice
        return { ...cartonSale, cartItems: [line] }
      })(),
      expectedStatus: 400,
      expectedCode: 'UOM_PRICE_INVALID',
    },
    {
      label: 'omitted sale.subtotal',
      sale: (() => {
        const sale: Record<string, unknown> = { ...cartonSale }
        delete sale.subtotal
        return sale
      })(),
      expectedStatus: 400,
      expectedCode: 'UOM_TOTAL_MISMATCH',
    },
    {
      label: 'omitted sale.total',
      sale: (() => {
        const sale: Record<string, unknown> = { ...cartonSale }
        delete sale.total
        return sale
      })(),
      expectedStatus: 400,
      expectedCode: 'UOM_TOTAL_MISMATCH',
    },
    {
      label: 'invalid line.taxAmount',
      sale: {
        ...cartonSale,
        cartItems: [{ ...cartonSale.cartItems[0], taxAmount: 'abc' }],
      },
      expectedStatus: 400,
      expectedCode: 'UOM_TOTAL_MISMATCH',
    },
    {
      label: 'negative root sale.discount',
      sale: { ...cartonSale, discount: '-0.500' },
      expectedStatus: 400,
      expectedCode: 'UOM_TOTAL_MISMATCH',
    },
    {
      label: 'non-boolean sale.isReturn',
      sale: { ...cartonSale, isReturn: 'true' },
      expectedStatus: 400,
      expectedCode: 'POS_ATTEMPT_TERMS',
    },
  ]

  for (const testCase of cases) {
    const key = crypto.randomUUID()
    const response = await command(
      protect(testCase.sale, {
        attemptKey: key,
        total: testCase.total,
        depositApplied: testCase.depositApplied,
      }),
    )
    expect({
      label: testCase.label,
      status: response.status,
      body: await response.json(),
    }).toMatchObject({
      label: testCase.label,
      status: testCase.expectedStatus,
      body: { code: testCase.expectedCode },
    })

    expect(
      await rows('select attempt_key from pos_payment_attempts where attempt_key=$1', [key]),
    ).toEqual([])
  }
})

it('continues accepting legacy protection without UOM fields', async () => {
  const { f, attemptKey, protect } = scenario()
  const legacySale = {
    warehouseId: f.a1.warehouseId,
    subtotal: '1.250',
    total: '1.250',
    cartItems: [
      {
        itemId: f.a1.line.itemId,
        name: f.a1.line.itemName,
        quantity: 1,
        unitPrice: '1.250',
        total: '1.250',
      },
    ],
  }

  const response = await command(protect(legacySale, { attemptKey, total: '1.250' }))
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ created: true, state: 'pending' })
})
