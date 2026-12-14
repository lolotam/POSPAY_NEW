/**
 * Station 4.13, P1-2: the bulk deletion of the objects of a company.
 *
 * The bucket holds the objects of every company, and the path that deletes
 * the objects of ONE company lists the keys of its prefixes. The objects of
 * the staff file live under 'private/staff-documents/{tenantId}/': the
 * prefix carries the IDENTIFIER of the company and never a business code, so
 * the objects of another company are never listed, and the business code
 * 'staff-documents' (the name of a folder of the bucket) never reads the
 * objects of every company.
 *
 * Every key of the listing is checked against the owner of the key before it
 * is returned, and the removal takes exactly the keys of the listing.
 */

jest.mock('@/lib/files/r2', () => ({
  listByPrefix: jest.fn(async () => []),
  deleteManyFromR2: jest.fn(async (keys: string[]) => keys.length),
  uploadToR2: jest.fn(),
  putPrivateObjectToR2: jest.fn(),
  getFromR2: jest.fn(),
  deleteFromR2: jest.fn(),
  existsInR2: jest.fn(),
  keyFromUrl: jest.fn(() => null),
  listObjectPage: jest.fn(),
}))

import { collectTenantFileKeys, deleteTenantFileKeys } from '@/lib/files/storage'
import { deleteManyFromR2, listByPrefix } from '@/lib/files/r2'

const TENANT_A = '11111111-1111-4111-8111-111111114640'
const TENANT_B = '22222222-2222-4222-8222-222222224640'
const DOC_A = '33333333-3333-4333-8333-333333333640'
const DOC_B = '44444444-4444-4444-8444-444444444640'

const listByPrefixMock = listByPrefix as jest.MockedFunction<typeof listByPrefix>
const deleteManyFromR2Mock = deleteManyFromR2 as jest.MockedFunction<typeof deleteManyFromR2>

describe('the bulk deletion of the objects of a company (station 4.13, P1-2)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    listByPrefixMock.mockResolvedValue([])
    deleteManyFromR2Mock.mockImplementation(async (keys: string[]) => keys.length)
  })

  it('lists the objects of the staff file under the identifier of the company', async () => {
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === `private/staff-documents/${TENANT_A}/`) {
        return [`private/staff-documents/${TENANT_A}/${DOC_A}.pdf`]
      }
      return []
    })

    const keys = await collectTenantFileKeys('salon-a-4640', TENANT_A)

    // The prefix carries the identifier of the company, never a business code.
    expect(listByPrefixMock).toHaveBeenCalledWith(`private/staff-documents/${TENANT_A}/`)
    expect(listByPrefixMock).not.toHaveBeenCalledWith('private/staff-documents/')
    expect(keys).toEqual([`private/staff-documents/${TENANT_A}/${DOC_A}.pdf`])
  })

  it('never returns an object of the staff file of another company', async () => {
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === `private/staff-documents/${TENANT_A}/`) {
        return [
          `private/staff-documents/${TENANT_A}/${DOC_A}.pdf`,
          `private/staff-documents/${TENANT_B}/${DOC_B}.pdf`,
        ]
      }
      return []
    })

    const keys = await collectTenantFileKeys('salon-a-4640', TENANT_A)

    expect(keys).toEqual([`private/staff-documents/${TENANT_A}/${DOC_A}.pdf`])
    expect(keys).not.toContain(`private/staff-documents/${TENANT_B}/${DOC_B}.pdf`)
  })

  it('keeps the objects of the staff file of a company whose business code is a folder of the bucket', async () => {
    // The business code 'staff-documents' is the name of a folder of the
    // bucket: the listing under it would read the objects of every company.
    // The listing is made under the identifier of the company instead.
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === `private/staff-documents/${TENANT_A}/`) {
        return [`private/staff-documents/${TENANT_A}/${DOC_A}.pdf`]
      }
      if (prefix === 'private/staff-documents/') {
        return [`private/staff-documents/${TENANT_B}/${DOC_B}.pdf`]
      }
      return []
    })

    const keys = await collectTenantFileKeys('staff-documents', TENANT_A)

    expect(listByPrefixMock).not.toHaveBeenCalledWith('private/staff-documents/')
    expect(keys).toEqual([`private/staff-documents/${TENANT_A}/${DOC_A}.pdf`])
  })

  it('removes only the keys that the company owns', async () => {
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === 'salon-a-4640/') return ['salon-a-4640/ab/live.png']
      if (prefix === 'private/salon-a-4640/') {
        return [
          'private/salon-a-4640/ab/private.png',
          'private/other-company/ab/foreign.png',
        ]
      }
      return []
    })

    const keys = await collectTenantFileKeys('salon-a-4640', TENANT_A)

    expect(keys).toEqual([
      'salon-a-4640/ab/live.png',
      'private/salon-a-4640/ab/private.png',
    ])
  })

  it('removes exactly the keys of the listing', async () => {
    const key = `private/staff-documents/${TENANT_A}/${DOC_A}.pdf`

    const removed = await deleteTenantFileKeys([key])

    expect(deleteManyFromR2Mock).toHaveBeenCalledTimes(1)
    expect(deleteManyFromR2Mock.mock.calls[0][0]).toEqual([key])
    expect(removed).toBe(1)
  })

  it('removes nothing when the listing returned nothing', async () => {
    const removed = await deleteTenantFileKeys([])

    expect(deleteManyFromR2Mock).not.toHaveBeenCalled()
    expect(removed).toBe(0)
  })
})
