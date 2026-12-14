/**
 * The deletion of the files of a company (the wipe of the files of the others).
 *
 * The bucket holds the objects of every company, and the key of an object names
 * the company that wrote it. The company that removes its own files removes
 * only the objects it wrote.
 *
 * The finding: the listing of the files of a company is made under the name of
 * the company. A company whose business code is the name of a top-level folder
 * of the bucket (`private`, `thumbnails`, `logos`, `items`, `avatars`)
 * therefore listed the folder of every company, and the deletion removed the
 * objects of all of them.
 *
 * The listing and the removal are two steps: the listing is made while the
 * company still holds its business code, and the removal deletes exactly the
 * keys the listing returned. A company that takes the business code in
 * between writes its files under a key the listing never returned, and those
 * files are never removed.
 */

// The bucket client is an ESM package; the keys of the bucket are given by the test.
jest.mock('@/lib/files/r2', () => ({
  uploadToR2: jest.fn(),
  deleteFromR2: jest.fn(),
  existsInR2: jest.fn(),
  keyFromUrl: jest.fn(() => null),
  listByPrefix: jest.fn(async () => []),
  deleteManyFromR2: jest.fn(async (keys: string[]) => keys.length),
}))

import { collectStaffDocumentKeys, collectTenantFileKeys, deleteTenantFileKeys } from '@/lib/files/storage'
import { deleteManyFromR2, listByPrefix } from '@/lib/files/r2'
import { RESERVED_SLUGS } from '@/lib/utils/reserved-slugs'

const TENANT_ID = '2f0b1f7e-0000-4000-8000-000000000002'
const OTHER_TENANT_ID = '3f0b1f7e-0000-4000-8000-000000000003'
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'

const listByPrefixMock = listByPrefix as jest.MockedFunction<typeof listByPrefix>
const deleteManyFromR2Mock = deleteManyFromR2 as jest.MockedFunction<typeof deleteManyFromR2>

describe('the files of a company', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    listByPrefixMock.mockResolvedValue([])
    deleteManyFromR2Mock.mockImplementation(async (keys: string[]) => keys.length)
  })

  it('reads the files of the company under its business code and under its identifier', async () => {
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      switch (prefix) {
        case 'alpha-garage/':
          return ['alpha-garage/ab/public.png']
        case 'private/alpha-garage/':
          return ['private/alpha-garage/ab/private.png']
        case 'thumbnails/alpha-garage/':
          return ['thumbnails/alpha-garage/ab/thumb.png']
        case 'private/thumbnails/alpha-garage/':
          return ['private/thumbnails/alpha-garage/ab/private-thumb.png']
        case `logos/${TENANT_ID}`:
          return [`logos/${TENANT_ID}.png`]
        case `items/${TENANT_ID}/`:
          // The listing of the company holds an object of another company.
          return [`items/${TENANT_ID}/item.png`, `items/${OTHER_TENANT_ID}/foreign.png`]
        default:
          return []
      }
    })

    const keys = await collectTenantFileKeys('alpha-garage', TENANT_ID)

    expect([...keys].sort()).toEqual(
      [
        'alpha-garage/ab/public.png',
        'private/alpha-garage/ab/private.png',
        'private/thumbnails/alpha-garage/ab/private-thumb.png',
        'thumbnails/alpha-garage/ab/thumb.png',
        `logos/${TENANT_ID}.png`,
        `items/${TENANT_ID}/item.png`,
      ].sort(),
    )
  })

  it('never returns a key that belongs to another company, whatever the listing holds', async () => {
    // The listing of the folder of the company holds the objects of the others:
    // the objects of another company, the avatar of an account and the logo and
    // the images of the items of another company.
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === 'alpha-garage/') {
        return [
          'alpha-garage/ab/own-public.png',
          'private/beta-motors/ab/foreign-private.png',
          `avatars/${ACCOUNT_ID}/a.png`,
          `logos/${OTHER_TENANT_ID}.png`,
          `items/${OTHER_TENANT_ID}/item.png`,
        ]
      }
      return []
    })

    const keys = await collectTenantFileKeys('alpha-garage', TENANT_ID)

    expect(keys).toEqual(['alpha-garage/ab/own-public.png'])
  })

  it('removes exactly the keys the listing returned', async () => {
    const deleted = await deleteTenantFileKeys(['alpha-garage/ab/own-public.png'])

    expect(deleteManyFromR2Mock).toHaveBeenCalledTimes(1)
    expect(deleteManyFromR2Mock.mock.calls[0][0]).toEqual(['alpha-garage/ab/own-public.png'])
    expect(deleted).toBe(1)
  })

  it('removes nothing when the listing returned nothing', async () => {
    const deleted = await deleteTenantFileKeys([])

    expect(deleteManyFromR2Mock).not.toHaveBeenCalled()
    expect(deleted).toBe(0)
  })

  it('never removes a file that was written under the business code after the listing', async () => {
    // The listing is made while the company still holds its business code: the
    // code is freed when the company is deleted.
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === 'alpha-garage/') {
        return ['alpha-garage/ab/own-public.png']
      }
      return []
    })

    const keys = await collectTenantFileKeys('alpha-garage', TENANT_ID)

    // The company is deleted, the business code is freed, and another company
    // takes it and uploads a file under it.
    const newOwnerKey = 'alpha-garage/ab/new-owner.png'

    await deleteTenantFileKeys(keys)

    expect(deleteManyFromR2Mock).toHaveBeenCalledTimes(1)
    expect(deleteManyFromR2Mock.mock.calls[0][0]).toEqual(['alpha-garage/ab/own-public.png'])
    // The file of the new owner is not one of the keys of the listing.
    expect(deleteManyFromR2Mock.mock.calls[0][0]).not.toContain(newOwnerKey)
  })

  it('logs the number of the keys it drops, never the keys themselves', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === 'alpha-garage/') {
        return ['alpha-garage/ab/own-public.png', 'private/beta-motors/ab/foreign-private.png']
      }
      return []
    })

    try {
      await collectTenantFileKeys('alpha-garage', TENANT_ID)

      const logged = warn.mock.calls.flat().join(' ')
      expect(logged).toMatch(/dropped\s+1\s+key/i)
      expect(logged).not.toContain('foreign-private.png')
    } finally {
      warn.mockRestore()
    }
  })
})

describe('the objects of the staff file of a company', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    listByPrefixMock.mockResolvedValue([])
    deleteManyFromR2Mock.mockImplementation(async (keys: string[]) => keys.length)
  })

  it('reads only the folder of the staff file of the company, under its identifier', async () => {
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === `private/staff-documents/${TENANT_ID}/`) {
        return [`private/staff-documents/${TENANT_ID}/doc-1.pdf`]
      }
      return []
    })

    const keys = await collectStaffDocumentKeys(TENANT_ID)

    expect(keys).toEqual([`private/staff-documents/${TENANT_ID}/doc-1.pdf`])
    // The folders of the business code are never read, and neither are the
    // folders of the other objects of the company.
    const prefixes = listByPrefixMock.mock.calls.map((call) => call[0])
    expect(prefixes).toEqual([`private/staff-documents/${TENANT_ID}/`])
  })

  it('never returns a key that belongs to another company', async () => {
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === `private/staff-documents/${TENANT_ID}/`) {
        return [
          `private/staff-documents/${TENANT_ID}/own.pdf`,
          `private/staff-documents/${OTHER_TENANT_ID}/foreign.pdf`,
        ]
      }
      return []
    })

    const keys = await collectStaffDocumentKeys(TENANT_ID)

    expect(keys).toEqual([`private/staff-documents/${TENANT_ID}/own.pdf`])
  })

  it('reads nothing when the company has no identifier', async () => {
    const keys = await collectStaffDocumentKeys('')

    expect(keys).toEqual([])
    expect(listByPrefixMock).not.toHaveBeenCalled()
  })
})

describe('a company whose business code is reserved', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    listByPrefixMock.mockResolvedValue([])
    deleteManyFromR2Mock.mockImplementation(async (keys: string[]) => keys.length)
  })

  it('keeps the folders of the business code, and removes the objects of the identifier', async () => {
    // The name of a top-level folder of the bucket is a reserved business code:
    // the listing under it would read the folder of every company.
    expect(RESERVED_SLUGS.has('private')).toBe(true)

    listByPrefixMock.mockImplementation(async (prefix: string) => {
      switch (prefix) {
        case `logos/${TENANT_ID}`:
          return [`logos/${TENANT_ID}.png`]
        case `items/${TENANT_ID}/`:
          return [`items/${TENANT_ID}/item.png`]
        case 'private/':
          return ['private/beta-motors/ab/foreign.png']
        default:
          return []
      }
    })

    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    let keys: string[]
    try {
      keys = await collectTenantFileKeys('private', TENANT_ID)
    } finally {
      warn.mockRestore()
    }

    // The objects of the identifier of the company are removed.
    expect([...keys].sort()).toEqual(
      [`items/${TENANT_ID}/item.png`, `logos/${TENANT_ID}.png`].sort(),
    )
    // The folder of the business code was never read.
    expect(listByPrefixMock).not.toHaveBeenCalledWith('private/')
    expect(listByPrefixMock).not.toHaveBeenCalledWith('private/private/')
    expect(listByPrefixMock).not.toHaveBeenCalledWith('thumbnails/private/')
    expect(listByPrefixMock).not.toHaveBeenCalledWith('private/thumbnails/private/')
  })

  it('warns the operators with a structured event that holds no key', async () => {
    listByPrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === `logos/${TENANT_ID}`) {
        return [`logos/${TENANT_ID}.png`]
      }
      if (prefix === 'private/') {
        return ['private/beta-motors/ab/foreign.png']
      }
      return []
    })

    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await collectTenantFileKeys('private', TENANT_ID)

      const logged = warn.mock.calls.flat().join(' ')
      expect(logged).toMatch(/reserved_business_code/)
      // The event names the company and the folders that were left, never a key.
      expect(logged).toContain(TENANT_ID)
      expect(logged).not.toContain('foreign.png')
      expect(logged).not.toContain(`logos/${TENANT_ID}.png`)
    } finally {
      warn.mockRestore()
    }
  })
})
