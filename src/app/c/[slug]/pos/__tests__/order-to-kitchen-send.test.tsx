import { createRestaurantQueue } from '@/lib/pos/restaurant-queue'

const version = '2026-12-14T10:00:00.000Z'
const bill = { id: 'order', updatedAt: version, items: [{ id: 'confirmed', quantity: 1, unsentQuantity: 1 }] }
const ok = (body: unknown) => ({ ok: true, json: async () => body })
const line = { itemId: 'item', quantity: 1, unitPrice: '1.250' }

it.each(['takeaway', 'delivery', 'dine_in'])('saves rapid %s additions before a real send', async orderType => {
  const fetcher = jest.fn().mockResolvedValueOnce(ok(bill)).mockResolvedValueOnce(ok(bill))
    .mockResolvedValueOnce(ok({ order: bill, batch: { id: 'batch' }, sentQuantity: 2 }))
    .mockResolvedValueOnce(ok({ order: bill, batch: null, sentQuantity: 0 }))
  const queue = createRestaurantQueue(fetcher)
  const first = queue.add({ orderType }, line)
  const second = queue.add({ orderType }, line)
  expect(queue.pending()).toBe(true)
  await Promise.all([first, second])
  expect(queue.pending()).toBe(false)
  expect((await queue.send()).sentQuantity).toBe(2)
  expect((await queue.send()).sentQuantity).toBe(0)
  expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
    '/api/restaurant-orders', '/api/restaurant-orders/order/items',
    '/api/restaurant-orders/order/send', '/api/restaurant-orders/order/send',
  ])
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ orderType, items: [line] })
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ expectedUpdatedAt: version })
  expect(fetcher.mock.calls[2][1].headers['Idempotency-Key']).toBeTruthy()
})

it('retains the last confirmed bill on refusal or malformed send', async () => {
  const fetcher = jest.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(ok(bill))
    .mockResolvedValueOnce(ok({})).mockResolvedValueOnce({ ok: false })
  const queue = createRestaurantQueue(fetcher)
  await expect(queue.add({}, line)).rejects.toThrow()
  expect(queue.current()).toBeNull()
  await queue.add({}, line)
  await expect(queue.send()).rejects.toThrow()
  expect(queue.current()).toEqual(bill)
  await expect(queue.send()).rejects.toThrow()
  expect(queue.current()).toEqual(bill)
})
