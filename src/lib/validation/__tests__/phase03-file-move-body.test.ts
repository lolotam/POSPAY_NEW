/** @jest-environment node */

import { validateBody } from '../helpers'
import { bulkFileOperationSchema } from '../schemas/files'

const fileIds = ['ea030400-0000-4000-8000-000000000021']
const folderId = 'ea030400-0000-4000-8000-000000000031'
const preserveMoveTarget = { preserveNullFields: ['targetFolderId'] } as const

function request(body: object) {
  return new Request('http://localhost/api/files/bulk', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
}

it('keeps an explicit root destination only when the caller preserves that individual field', async () => {
  const body = { action: 'move', fileIds, targetFolderId: null, tags: null }
  await expect(validateBody(request(body), bulkFileOperationSchema)).resolves.toStrictEqual({
    success: true, data: { action: 'move', fileIds },
  })
  await expect(validateBody(request(body), bulkFileOperationSchema, preserveMoveTarget)).resolves.toStrictEqual({
    success: true, data: { action: 'move', fileIds, targetFolderId: null },
  })
})

it.each([
  { name: 'omitted', input: {}, expected: {} },
  { name: 'empty', input: { targetFolderId: '' }, expected: {} },
  { name: 'a UUID', input: { targetFolderId: folderId }, expected: { targetFolderId: folderId } },
])('preserves the move validator distinction for a target that is $name', async ({ input, expected }) => {
  await expect(validateBody(request({ action: 'move', fileIds, ...input }), bulkFileOperationSchema, preserveMoveTarget)).resolves.toStrictEqual({
    success: true, data: { action: 'move', fileIds, ...expected },
  })
})

it.each(['root', 145])('refuses malformed move destination %p, rather than treating it as root', async (targetFolderId) => {
  const result = await validateBody(request({ action: 'move', fileIds, targetFolderId }), bulkFileOperationSchema, preserveMoveTarget)
  expect(result.success).toBe(false)
  if (!result.success) expect(result.response.status).toBe(400)
})

it.each([
  { action: 'delete' }, { action: 'star' }, { action: 'unstar' },
  { action: 'addTags', tags: ['QA 03-04'] }, { action: 'removeTags', tags: ['QA 03-04'] },
])('does not make the destination mandatory for $action', async (fields) => {
  const body = { fileIds, ...fields }
  await expect(validateBody(request(body), bulkFileOperationSchema, preserveMoveTarget)).resolves.toStrictEqual({
    success: true, data: body,
  })
})
