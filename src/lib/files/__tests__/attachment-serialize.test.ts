/** @jest-environment node */

/**
 * Station 1.9c.iv (R-A1, R-A7, review round 1 findings 1, 2 and 5): the one
 * serializer of the answers that carry the object of an attachment, and the
 * rule that decides which object a new row may reuse.
 */

import {
  serializeAttachmentRow,
  serializeFileManagerRow,
  serializeInspectionAnswer,
  serializeInspectionList,
  serializeInspectionPhoto,
  serializeInspectionPhotos,
} from '@/lib/files/attachment-serialize'
import {
  canReuseStoredObject,
  isPrivateStoredUrl,
} from '@/lib/files/attachment-storage'

const FILE_ID = 'b1000000-0000-4000-8000-000000000001'
const PHOTO_ID = 'c1000000-0000-4000-8000-000000000001'
const CDN = 'https://cdn.example.com/acme/ab/object.png'

describe('Station 1.9c.iv: the serializer of the attachment answers', () => {
  it('answers contentUrl and drops the URL of the object while the private mode is on', () => {
    const row = serializeAttachmentRow(
      { id: FILE_ID, fileName: 'a.png', fileUrl: CDN },
      true
    )

    expect(row.contentUrl).toBe(`/api/attachments/${FILE_ID}`)
    expect(row.fileUrl).toBeUndefined()
    expect(row.filePath).toBeUndefined()
    expect(row.fileName).toBe('a.png')
  })

  it('answers the legacy filePath and no contentUrl while the private mode is off', () => {
    const row = serializeAttachmentRow({ id: FILE_ID, fileName: 'a.png', fileUrl: CDN }, false)

    expect(row.filePath).toBe(CDN)
    expect(row.contentUrl).toBeUndefined()
  })

  it('serializes only the rows of a branch document in the file manager', () => {
    const branchRow = serializeFileManagerRow(
      {
        id: FILE_ID,
        fileUrl: CDN,
        thumbnailUrl: 'https://cdn.example.com/acme/thumb.png',
        attachedToType: 'purchase',
      },
      true
    )
    expect(branchRow.contentUrl).toBe(`/api/attachments/${FILE_ID}`)
    expect(branchRow.fileUrl).toBeUndefined()
    expect(branchRow.thumbnailUrl).toBeUndefined()

    const ownRow = serializeFileManagerRow(
      { id: FILE_ID, fileUrl: CDN, thumbnailUrl: 'https://cdn.example.com/acme/thumb.png', attachedToType: null },
      true
    )
    expect(ownRow.fileUrl).toBe(CDN)
    expect(ownRow.contentUrl).toBeUndefined()

    // The rollback keeps every row as it was.
    const rollback = serializeFileManagerRow(
      { id: FILE_ID, fileUrl: CDN, attachedToType: 'purchase' },
      false
    )
    expect(rollback.fileUrl).toBe(CDN)
    expect(rollback.contentUrl).toBeUndefined()
  })

  it('answers contentUrl for a photo and never the URL of the object', () => {
    const photo = serializeInspectionPhoto(
      { id: PHOTO_ID, fileId: FILE_ID, photoUrl: CDN, caption: 'front' },
      true
    )

    expect(photo.contentUrl).toBe(`/api/attachments/${FILE_ID}`)
    expect(photo.photoUrl).toBeUndefined()
    expect(photo.caption).toBe('front')
  })

  it('serves a photo without a files row through the protected route', () => {
    const legacy = serializeInspectionPhoto(
      { id: PHOTO_ID, fileId: null, photoUrl: CDN },
      true
    )

    // The id of the photo, not the URL of the object.
    expect(legacy.contentUrl).toBe(`/api/attachments/${PHOTO_ID}`)
    expect(legacy.photoUrl).toBeUndefined()
    expect(JSON.stringify(legacy)).not.toContain('http')
  })

  it('answers the legacy photoUrl while the private mode is off', () => {
    const photo = serializeInspectionPhoto({ id: PHOTO_ID, fileId: FILE_ID, photoUrl: CDN }, false)

    expect(photo.photoUrl).toBe(CDN)
    expect(photo.contentUrl).toBeUndefined()
  })

  it('serializes the photos of the inspection, of its damage marks and of its responses', () => {
    const inspection = {
      id: 'i1',
      photos: [{ id: PHOTO_ID, fileId: FILE_ID, photoUrl: CDN }],
      damageMarks: [
        { id: 'm1', photos: [{ id: 'p2', fileId: null, photoUrl: CDN }] },
      ],
      responses: [
        { id: 'r1', photos: [{ id: 'p3', fileId: 'f3', photoUrl: CDN }] },
      ],
      diagramViews: [{ id: 'v1', imageUrl: CDN }],
    }

    const answer = serializeInspectionAnswer(inspection, true) as Record<string, unknown>
    const text = JSON.stringify(answer)

    expect(answer.photos).toEqual([
      expect.objectContaining({ contentUrl: `/api/attachments/${FILE_ID}` }),
    ])
    expect(JSON.stringify(answer.damageMarks)).toContain(`/api/attachments/p2`)
    expect(JSON.stringify(answer.responses)).toContain('/api/attachments/f3')
    // The URL of an object of a photo is nowhere in the answer. The diagram of
    // a vehicle type is master data (R-A6) and keeps its URL.
    expect(text.replace(CDN, '')).not.toContain('http')
    expect(JSON.stringify(answer.diagramViews)).toContain(CDN)
  })

  it('never answers the private copy of the object, in either mode', () => {
    // The private copy is a key of the storage of the server (review round 3,
    // finding 1): it leaves through no answer, whatever the mode and whatever
    // the type of the row.
    const PRIVATE_FILE = '/storage/private/acme/ab/object.png'
    const PRIVATE_PHOTO = '/storage/private/acme/ab/photo.png'

    for (const mode of [true, false]) {
      const row = serializeAttachmentRow(
        { id: FILE_ID, fileName: 'a.png', fileUrl: CDN, privateFileUrl: PRIVATE_FILE },
        mode
      )
      expect(row.privateFileUrl).toBeUndefined()
      expect(JSON.stringify(row)).not.toContain('/storage/private/')

      const branchRow = serializeFileManagerRow(
        { id: FILE_ID, fileUrl: CDN, privateFileUrl: PRIVATE_FILE, attachedToType: 'purchase' },
        mode
      )
      expect(branchRow.privateFileUrl).toBeUndefined()

      const ownRow = serializeFileManagerRow(
        { id: FILE_ID, fileUrl: CDN, privateFileUrl: PRIVATE_FILE, attachedToType: null },
        mode
      )
      expect(ownRow.privateFileUrl).toBeUndefined()

      const photo = serializeInspectionPhoto(
        { id: PHOTO_ID, fileId: null, photoUrl: CDN, privatePhotoUrl: PRIVATE_PHOTO },
        mode
      )
      expect(photo.privatePhotoUrl).toBeUndefined()
      expect(JSON.stringify(photo)).not.toContain('/storage/private/')
    }

    // The rollback still answers the url the client rendered before the
    // station: only the private column is dropped.
    const rollback = serializeAttachmentRow(
      { id: FILE_ID, fileUrl: CDN, privateFileUrl: PRIVATE_FILE },
      false
    )
    expect(rollback.filePath).toBe(CDN)
    const rollbackPhoto = serializeInspectionPhoto(
      { id: PHOTO_ID, fileId: null, photoUrl: CDN, privatePhotoUrl: PRIVATE_PHOTO },
      false
    )
    expect(rollbackPhoto.photoUrl).toBe(CDN)
  })

  it('serializes a list of inspections and a list of photos', () => {
    const list = serializeInspectionList(
      [{ id: 'i1', photos: [{ id: PHOTO_ID, fileId: FILE_ID, photoUrl: CDN }] }],
      true
    )
    expect(JSON.stringify(list)).toContain(`/api/attachments/${FILE_ID}`)
    expect(JSON.stringify(list)).not.toContain('http')

    const photos = serializeInspectionPhotos(
      [{ id: PHOTO_ID, fileId: null, photoUrl: CDN }],
      true
    )
    expect(JSON.stringify(photos)).toContain(`/api/attachments/${PHOTO_ID}`)
    expect(JSON.stringify(photos)).not.toContain('http')
  })
})

describe('Station 1.9c.iv: the object a new row may reuse', () => {
  it('reads the prefix of the stored object', () => {
    expect(isPrivateStoredUrl('/storage/private/acme/ab/x.png')).toBe(true)
    expect(isPrivateStoredUrl(CDN)).toBe(false)
    expect(isPrivateStoredUrl('/uploads/acme/ab/x.png')).toBe(false)
    expect(isPrivateStoredUrl(null)).toBe(false)
  })

  it('reuses an object only when the stored key and the flag match the class the row needs', () => {
    const publicRow = { fileUrl: CDN, isPrivate: false }
    const privateRow = { fileUrl: '/storage/private/acme/ab/x.png', isPrivate: true }
    // The migration flips the flag before the copy script moves the objects:
    // the row says private, the object is still public.
    const lyingRow = { fileUrl: CDN, isPrivate: true }

    expect(canReuseStoredObject(publicRow, false)).toBe(true)
    expect(canReuseStoredObject(privateRow, true)).toBe(true)

    // A private row never inherits a public object.
    expect(canReuseStoredObject(publicRow, true)).toBe(false)
    expect(canReuseStoredObject(lyingRow, true)).toBe(false)
    expect(canReuseStoredObject(lyingRow, false)).toBe(false)

    // A public row never inherits an object the CDN does not serve.
    expect(canReuseStoredObject(privateRow, false)).toBe(false)

    expect(canReuseStoredObject(null, true)).toBe(false)
    expect(canReuseStoredObject(undefined, false)).toBe(false)
  })
})

describe('Station 1.9c.v: a row of the file manager whose object lives under private/', () => {
  const PRIVATE_FILE = '/storage/private/acme/ab/contract.png'
  const PRIVATE_THUMB = '/storage/private/thumbnails/acme/ab/contract_thumb.jpg'

  it.each([
    ['a row of the file manager itself', null],
    ['a company-only family', 'purchase-requisition'],
    ['master data every branch shares', 'vehicle-type'],
  ])('never answers the raw private path of %s, in either mode', (_label, attachedToType) => {
    for (const mode of [true, false]) {
      const row = serializeFileManagerRow(
        {
          id: FILE_ID,
          fileName: 'contract.png',
          fileUrl: PRIVATE_FILE,
          thumbnailUrl: PRIVATE_THUMB,
          isPrivate: true,
          attachedToType,
        },
        mode
      )

      // The object is read through the route that streams it behind the
      // session; the key of the storage never leaves the server.
      expect(row.contentUrl).toBe(`/api/attachments/${FILE_ID}`)
      expect(row.fileUrl).toBeUndefined()
      expect(row.thumbnailUrl).toBeUndefined()
      expect(row.fileName).toBe('contract.png')
      expect(JSON.stringify(row)).not.toContain('private/')
    }
  })

  it('answers the private row through the protected route while the private mode is off', () => {
    // The switch is the rollback of the branch documents; a row that was born
    // private has no public original to fall back to.
    const row = serializeFileManagerRow(
      { id: FILE_ID, fileUrl: PRIVATE_FILE, attachedToType: null },
      false
    )
    expect(row.contentUrl).toBe(`/api/attachments/${FILE_ID}`)
    expect(row.fileUrl).toBeUndefined()
  })

  it('drops the private thumbnail of a row whose object is public', () => {
    for (const mode of [true, false]) {
      const row = serializeFileManagerRow(
        { id: FILE_ID, fileUrl: CDN, thumbnailUrl: PRIVATE_THUMB, attachedToType: null },
        mode
      )
      expect(row.fileUrl).toBe(CDN)
      expect(row.thumbnailUrl).toBeUndefined()
      expect(row.contentUrl).toBeUndefined()
      expect(JSON.stringify(row)).not.toContain('private/')
    }
  })

  it('keeps a public row of the file manager as it was, in either mode', () => {
    const PUBLIC_THUMB = 'https://cdn.example.com/thumbnails/acme/ab/object_thumb.jpg'
    for (const mode of [true, false]) {
      const row = serializeFileManagerRow(
        { id: FILE_ID, fileUrl: CDN, thumbnailUrl: PUBLIC_THUMB, attachedToType: null },
        mode
      )
      expect(row.fileUrl).toBe(CDN)
      expect(row.thumbnailUrl).toBe(PUBLIC_THUMB)
      expect(row.contentUrl).toBeUndefined()
    }
  })
})
