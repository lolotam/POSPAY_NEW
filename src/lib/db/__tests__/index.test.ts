/** @jest-environment node */
import { sql } from 'drizzle-orm'
import { closeAllPools, db, getDb } from '../index'
import { closeSharedPool, getSharedPool } from '../pool'

jest.mock('../pool', () => ({ getSharedPool: jest.fn(), closeSharedPool: jest.fn() }))
jest.mock('../with-auth-tenant', () => ({}))

function fakePool() {
  const query = jest.fn(async (_query: { text: string }) => ({ rows: [] }))
  return { query }
}

it('sets local UTC before callback SQL and forwards transaction config after reinitialization', async () => {
  const pools = [fakePool(), fakePool()]
  const getPool = jest.mocked(getSharedPool)
  for (const pool of pools) getPool.mockReturnValueOnce(pool as unknown as ReturnType<typeof getSharedPool>)

  const originalDb = getDb()
  const transact = () => db.transaction(async (tx) => {
    await tx.execute(sql`select 1`)
    return 'done'
  }, { isolationLevel: 'read committed', accessMode: 'read only' })

  await expect(transact()).resolves.toBe('done')
  await closeAllPools()
  expect(closeSharedPool).toHaveBeenCalledTimes(1)
  expect(getDb()).not.toBe(originalDb)
  await expect(transact()).resolves.toBe('done')

  expect(getPool).toHaveBeenCalledTimes(2)
  for (const pool of pools) {
    expect(pool.query.mock.calls.map(([query]) => query.text)).toEqual([
      'begin isolation level read committed read only', "SET LOCAL TIME ZONE 'UTC'", 'select 1', 'commit',
    ])
  }
  await closeAllPools()
})
