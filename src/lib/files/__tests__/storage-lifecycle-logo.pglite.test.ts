/** @jest-environment node */

/**
 * PR #250 review: the reference scan of deleteObjectIfUnreferenced reads the
 * logo of the company. An item image (or any row) that named the logo's object
 * and was released used to remove the logo with it.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/auth', () => ({ auth: jest.fn(), authWithCompany: jest.fn() }))
jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return { ...actual, deleteFromR2: jest.fn(async () => true) }
})

import { withoutTenant } from '@/lib/db'
import { deleteFromR2 } from '@/lib/files/r2'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'

const TENANT_ID = '11111111-1111-4111-8111-11111111a10a'
const LOGO = `https://cdn.example.com/logos/${TENANT_ID}.png`
const OTHER = `https://cdn.example.com/logos/${TENANT_ID}.webp`

describe('the reference scan keeps the logo of the company (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    testPool = pgliteAsPool(pglite)
    await withoutTenant((tx) => tx.insert(schema.tenants).values({
      id: TENANT_ID, name: 'Logo Co', slug: 'logo-co', email: 'owner@logo.test', logoUrl: LOGO,
    }))
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => (deleteFromR2 as jest.Mock).mockClear())

  it('does not remove the object the logo names', async () => {
    await deleteObjectIfUnreferenced(TENANT_ID, LOGO, 'logo-co', 'test.logo')
    expect(deleteFromR2).not.toHaveBeenCalled()
  })

  it('still removes an object of the company nothing names', async () => {
    await deleteObjectIfUnreferenced(TENANT_ID, OTHER, 'logo-co', 'test.logo')
    expect(deleteFromR2).toHaveBeenCalledWith(`logos/${TENANT_ID}.webp`)
  })
})
