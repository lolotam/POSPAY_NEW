/**
 * The ownership of a key of the bucket (spec 007, review round 3, CX-R2-01).
 *
 * The bucket holds the objects of every company, and the key of an object
 * names the company that wrote it. The company that removes an object has to
 * be the company that wrote it, so the ownership of the key is decided before
 * anything is removed.
 *
 * The finding of round 3: the fallback that reads the first segment of a key
 * as the slug of a company also read the key of an ACCOUNT avatar as the
 * object of the company whose slug is `avatars`. The slug `avatars` is a
 * slug a company may take, so the object of another company was removed.
 */
// The bucket client is an ESM package; the ownership of a key is a pure
// function of the key, so the client is never used by this suite.
jest.mock('@/lib/files/r2', () => ({
  uploadToR2: jest.fn(),
  deleteFromR2: jest.fn(),
  existsInR2: jest.fn(),
  keyFromUrl: jest.fn(() => null),
  listByPrefix: jest.fn(async () => []),
  deleteManyFromR2: jest.fn(async () => 0),
}))

import { storageKeyBelongsToTenant, storageKeyOwner } from '@/lib/files/storage'

describe('the ownership of a key of the bucket (CX-R2-01)', () => {
  it('names no company for the key of an account avatar', () => {
    expect(storageKeyOwner('avatars/1f0b1f7e-0000-4000-8000-000000000001/a1b2c3.png')).toBeNull()
  })

  it('never gives the key of an account avatar to a company whose slug is "avatars"', () => {
    const key = 'avatars/1f0b1f7e-0000-4000-8000-000000000001/a1b2c3.png'
    expect(storageKeyBelongsToTenant(key, 'avatars', '2f0b1f7e-0000-4000-8000-000000000002')).toBe(false)
    expect(storageKeyBelongsToTenant(key, 'alpha-garage', '2f0b1f7e-0000-4000-8000-000000000002')).toBe(false)
  })

  it('never gives the key of an account avatar to a company without an identifier', () => {
    expect(storageKeyBelongsToTenant('avatars/a1b2c3.png', 'avatars')).toBe(false)
  })

  it('names the company of a public object of a company', () => {
    expect(storageKeyOwner('alpha-garage/ab/a1b2c3d4e5f6-1700000000000-0011223344.png')).toEqual({
      kind: 'tenant-slug',
      slug: 'alpha-garage',
    })
    expect(storageKeyBelongsToTenant('alpha-garage/ab/a1b2c3d4e5f6-1700000000000-0011223344.png', 'alpha-garage')).toBe(true)
    expect(storageKeyBelongsToTenant('alpha-garage/ab/a1b2c3d4e5f6-1700000000000-0011223344.png', 'beta-motors')).toBe(false)
  })

  it('names the company of a private object of a company', () => {
    const key = 'private/alpha-garage/ab/a1b2c3d4e5f6-1700000000000-0011223344.png'
    expect(storageKeyOwner(key)).toEqual({ kind: 'tenant-slug', slug: 'alpha-garage' })
    expect(storageKeyBelongsToTenant(key, 'alpha-garage')).toBe(true)
    expect(storageKeyBelongsToTenant(key, 'beta-motors')).toBe(false)
  })

  it('names the company of a thumbnail of a company', () => {
    expect(storageKeyOwner('thumbnails/alpha-garage/ab/thumb.png')).toEqual({
      kind: 'tenant-slug',
      slug: 'alpha-garage',
    })
    expect(storageKeyOwner('private/thumbnails/alpha-garage/ab/thumb.png')).toEqual({
      kind: 'tenant-slug',
      slug: 'alpha-garage',
    })
  })

  it('names the company of a document of the staff file by its identifier', () => {
    // Station 4.13, T086: the reserved namespace of the staff file carries the
    // identifier of the company in the key, and the generic private branch
    // would read 'staff-documents' as the slug of a company.
    const tenantId = '2f0b1f7e-0000-4000-8000-000000000002'
    const key = `private/staff-documents/${tenantId}/11111111-1111-4111-8111-111111111111.pdf`
    expect(storageKeyOwner(key)).toEqual({ kind: 'tenant-id', tenantId })
    expect(storageKeyBelongsToTenant(key, 'alpha-garage', tenantId)).toBe(true)
    expect(storageKeyBelongsToTenant(key, 'alpha-garage', 'other-tenant')).toBe(false)
  })

  it('names the company of a legacy private file of a company whose code is the folder of the staff file', () => {
    // Station 4.13, P2-10: the namespace of the staff file is recognised by
    // its SHAPE and not by its prefix. A company whose business code is
    // 'staff-documents' (a company that exists before the station) keeps its
    // own private files under 'private/staff-documents/{subpath}/', and those
    // files belong to that company.
    const key = 'private/staff-documents/ab/report.pdf'
    expect(storageKeyOwner(key)).toEqual({ kind: 'tenant-slug', slug: 'staff-documents' })
    expect(storageKeyBelongsToTenant(key, 'staff-documents', '2f0b1f7e-0000-4000-8000-000000000002')).toBe(true)
    expect(storageKeyBelongsToTenant(key, 'alpha-garage', '2f0b1f7e-0000-4000-8000-000000000002')).toBe(false)
  })

  it('names the company of a logo and of an item image by its identifier', () => {
    const tenantId = '2f0b1f7e-0000-4000-8000-000000000002'
    expect(storageKeyOwner('logos/2f0b1f7e-0000-4000-8000-000000000002.png')).toEqual({
      kind: 'tenant-id',
      tenantId,
    })
    expect(storageKeyOwner('items/2f0b1f7e-0000-4000-8000-000000000002/item.png')).toEqual({
      kind: 'tenant-id',
      tenantId,
    })
    expect(storageKeyBelongsToTenant('logos/2f0b1f7e-0000-4000-8000-000000000002.png', 'alpha-garage', tenantId)).toBe(true)
    expect(storageKeyBelongsToTenant('logos/2f0b1f7e-0000-4000-8000-000000000002.png', 'alpha-garage', 'other-tenant')).toBe(false)
  })
})
