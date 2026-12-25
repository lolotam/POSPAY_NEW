/** @jest-environment node */
/**
 * Station 021 Slice 4 Batch 4D (T078 + T084) — offline compatibility checks.
 *
 * This suite runs in the Node test environment (the `@jest-environment node`
 * docblock above overrides `jest.config.js`'s jsdom default because PGlite and
 * route handlers need Node). DOM rendering checks for OfflineQueue/OfflineReview
 * live in the jsdom hook suite so no DOM globals are imported here.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setup, login, origin } from '@/lib/db/test-support/offline-fixture'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { outcome } from '@/lib/pos/offline/replay'
import { canonical } from '@/lib/pos/offline/queue'
import { preparedBody } from '@/lib/validation/schemas/offline-pos'
import { GET as listReviews } from '@/app/api/pos/offline/reviews/route'

jest.setTimeout(120000)

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

const ROOT = process.cwd()
const readSource = (relativePath: string) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8')

let fixture: Awaited<ReturnType<typeof setup>>
let branchSequence = 0

function actionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    tenantId: randomUUID(),
    branchId: randomUUID(),
    deviceId: randomUUID(),
    deviceSequence: 1,
    operation: 'order.create',
    origin: 'offline',
    state: 'confirmed',
    clientOrderId: randomUUID(),
    restaurantOrderId: null,
    saleId: null,
    kitchenOrderId: null,
    reasonCode: null,
    terminalMatchState: null,
    result: null,
    ...overrides,
  } as unknown as Parameters<typeof outcome>[0]
}

beforeAll(async () => {
  process.env.CUSTOMER_DISPLAY_KEY = randomBytes(32).toString('base64')
  fixture = await setup()
})

afterAll(async () => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await fixture?.pg?.close()
})

describe('customer display offline compatibility (PGlite, T078 + T084)', () => {
  it('preserves existing offline command identities and allowed operations without adding an offline pickup or collection action', () => {
    const queueSource = readSource('src/lib/pos/offline/queue.ts')
    const storeSource = readSource('src/lib/pos/offline/store.ts')
    const pickupSource = readSource('src/components/restaurant/customer-display/PickupAction.tsx')
    const validationSource = readSource('src/lib/validation/schemas/offline-pos.ts')

    // No pickup/collection action or guest display coupling leaks into the offline queue/store.
    expect(/pickup|picked|pickedUp|customer-display|recordCashierCollection/i.test(queueSource)).toBe(false)
    expect(/pickup|picked|pickedUp|customer-display|recordCashierCollection/i.test(storeSource)).toBe(false)

    // Existing command identity fields and local stores remain in place.
    for (const identifier of ['actionId', 'idempotencyKey', 'deviceSequence', 'grantId', 'snapshotId', 'clientOrderId', 'commandDigest', 'deviceProof']) {
      expect(queueSource.includes(identifier)).toBe(true)
    }
    for (const store of ['installation', 'authority', 'snapshots', 'bills', 'actions', 'receipts', 'allowances', 'deliveryDrafts']) {
      expect(storeSource.includes(`'${store}'`)).toBe(true)
    }
    expect(storeSource.includes("'pickups'")).toBe(false)
    expect(storeSource.includes("'collections'")).toBe(false)

    // Canonical identity serialization is unchanged and stable.
    expect(canonical({ b: 2, a: 1, c: undefined })).toBe('{"a":1,"b":2}')

    // Existing operations remain the only accepted offline commands.
    const operationEnum = /operation:z\.enum\(\[([^\]]+)\]\)/.exec(validationSource)?.[1] ?? ''
    expect(operationEnum.length > 0).toBe(true)
    for (const operation of ['order.create', 'order.update', 'line.add', 'line.update', 'line.remove', 'kitchen.send', 'kitchen.handoff', 'sale.create', 'order.complete', 'payment.verify', 'service.remove']) {
      expect(operationEnum.includes(`'${operation}'`)).toBe(true)
    }
    for (const forbidden of ['pickup.create', 'collection.create', 'customer.collect', 'picked-up']) {
      expect(preparedBody.safeParse({ operation: forbidden, body: {} }).success).toBe(false)
      expect(operationEnum.includes(forbidden)).toBe(false)
    }

    // PickupAction stays an online-only direct server action with no offline queue import.
    expect(pickupSource.includes('@/lib/pos/offline')).toBe(false)
    expect(pickupSource.includes('/picked-up')).toBe(true)
    expect(pickupSource.includes('!isOnline')).toBe(true)
    expect(pickupSource.includes('offlineDisabled')).toBe(true)
  })

  it('presents accepted public order numbers only through the validated helper in the register recovery UI', () => {
    const queueUi = readSource('src/components/pos/OfflineQueue.tsx')
    const reviewUi = readSource('src/components/pos/OfflineReview.tsx')

    expect(queueUi.includes("from '@/lib/restaurant/customer-display/contracts'")).toBe(true)
    expect(/row\.state\s*===\s*'confirmed'\s*\?\s*acceptedPublicOrderNumber\(row\.orderNo\)\s*:\s*undefined/.test(queueUi)).toBe(true)
    expect(/<bdi dir="ltr"[^>]*>\{acceptedOrderNo\}<\/bdi>/.test(queueUi)).toBe(true)

    expect(reviewUi.includes("from '@/lib/restaurant/customer-display/contracts'")).toBe(true)
    expect(/acceptedPublicOrderNumber\(text\)/.test(reviewUi)).toBe(true)
    expect(reviewUi.includes('<bdi dir="ltr">{accepted}</bdi>')).toBe(true)
  })

  it('exposes validated accepted order numbers from outcome() only for confirmed rows and never substitutes provisional identifiers', () => {
    for (const orderNo of ['RO-000042', 'RO-1234567890', `RO-${'9'.repeat(47)}`]) {
      const result = outcome(actionRow({ state: 'confirmed', result: { orderNo } }))
      expect(result.orderNo === orderNo).toBe(true)
    }

    for (const state of ['queued', 'uploading', 'unknown', 'blocked', 'conflict', 'quarantined', 'prepared_uncertain', 'resolved', 'rejected']) {
      const result = outcome(actionRow({ state, clientOrderId: 'HOLD-0042', result: { orderNo: 'RO-000042' } }))
      expect(Object.prototype.hasOwnProperty.call(result, 'orderNo')).toBe(false)
    }

    for (const invalid of ['HOLD-0042', 'INV-000008', 'RO-42', 'RO-00042', 'RO-000042 ', `RO-${'9'.repeat(48)}`, 'RO-٠٠٠٠٤٢', '\u202eRO-000042', '', null, undefined, 42]) {
      const result = outcome(actionRow({
        state: 'confirmed',
        clientOrderId: 'HOLD-0042',
        result: invalid === undefined ? {} : { orderNo: invalid },
      }))
      expect(Object.prototype.hasOwnProperty.call(result, 'orderNo')).toBe(false)
    }

    const replayed = outcome(actionRow({ state: 'confirmed', result: { orderNo: 'RO-000042' } }), true)
    expect(replayed.outcome === 'replayed' && replayed.orderNo === 'RO-000042').toBe(true)
  })

  it('returns the validated order number on review comparison details for confirmed orders in migrated PGlite', async () => {
    const code = 'CDC' + String(++branchSequence).padStart(4, '0')
    const branch = await fixture.a.branch(code, false)
    const opening = await branch.open(fixture.cashier, code + '-1')
    const commands = await commandsFor({ ...fixture, a1: branch, openings: [opening] }, '3.125')
    login(fixture.cashier, fixture.a.tenantId)

    const parent = commands.make(1)
    const created = await submit(parent)
    expect(created.status).toBe(200)
    const order = (await created.json()) as { id: string; orderNo: string }

    // A stale-version line removal is held as a conflict with an unresolved review.
    const conflict = commands.make(2, {
      operation: 'line.remove',
      clientOrderId: parent.clientOrderId,
      restaurantOrderId: order.id,
      baseVersion: new Date(0).toISOString(),
      dependsOn: [parent.actionId],
      body: { id: randomUUID() },
    })
    const refused = await submit(conflict)
    expect(refused.status).toBe(409)

    const listUrl = origin + '/api/pos/offline/reviews?branchId=' + branch.branchId
    const listRequest = new Request(listUrl, { headers: { host: new URL(origin).host } })
    const listResponse = await listReviews(listRequest)
    expect(listResponse.status).toBe(200)
    const listed = (await listResponse.json()) as {
      results: Array<{ actionId: string; confirmed?: Record<string, unknown> | null }>
    }
    const row = listed.results.find(item => item.actionId === conflict.actionId)
    expect(row?.actionId).toBe(conflict.actionId)
    const firstConfirmed = row?.confirmed
    if (!firstConfirmed || typeof firstConfirmed !== 'object') {
      throw new Error('Missing confirmed comparison details')
    }
    expect(firstConfirmed.id).toBe(order.id)
    expect(Object.hasOwn(firstConfirmed, 'orderNo')).toBe(true)
    expect(firstConfirmed.orderNo).toBe(order.orderNo)

    // A provisional or malformed stored order number is omitted from the comparison details.
    await fixture.pg.query('update restaurant_orders set order_no=$3 where tenant_id=$1 and id=$2', [
      fixture.a.tenantId,
      order.id,
      'HOLD-0042',
    ])
    const invalidResponse = await listReviews(new Request(listUrl, { headers: { host: new URL(origin).host } }))
    expect(invalidResponse.status).toBe(200)
    const invalidListed = (await invalidResponse.json()) as {
      results: Array<{ actionId: string; confirmed?: Record<string, unknown> | null }>
    }
    const invalidRow = invalidListed.results.find(item => item.actionId === conflict.actionId)
    expect(invalidRow?.actionId).toBe(conflict.actionId)
    const invalidConfirmed = invalidRow?.confirmed
    if (!invalidConfirmed || typeof invalidConfirmed !== 'object') {
      throw new Error('Missing invalid confirmed comparison details')
    }
    expect(invalidConfirmed.id).toBe(order.id)
    expect(Object.hasOwn(invalidConfirmed, 'orderNo')).toBe(false)
  })

  it('never intercepts or caches guest display routes in the offline shell service worker (T084)', () => {
    const sw = readSource('public/sw.js')
    expect(sw.includes('/api/')).toBe(false)
    expect(sw.toLowerCase().includes('customer-display')).toBe(false)
    expect(sw.includes('/api/customer-display/snapshot')).toBe(false)
    expect(sw.includes('/api/customer-display/activate')).toBe(false)

    const fetchHandler = sw.slice(sw.lastIndexOf("self.addEventListener('fetch'"))
    expect(fetchHandler.length > 0).toBe(true)
    expect(fetchHandler.includes('/api')).toBe(false)
    expect(fetchHandler.includes('customer-display')).toBe(false)
    expect(fetchHandler.includes("url.pathname === '/pos/register'")).toBe(true)
    expect(fetchHandler.includes('\\/c\\/[a-z0-9-]+)?\\/pos$')).toBe(true)
    expect(fetchHandler.includes('shell.assets.some(asset => asset.url === url.pathname)')).toBe(true)
    // The worker only ever returns cached shell assets or a live navigation response.
    expect(fetchHandler.includes('cached(entry')).toBe(true)
    expect(fetchHandler.includes('navigate(request)')).toBe(true)
  })
})
