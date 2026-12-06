/** @jest-environment node */
// Regression tests for AC9: avatar keys scoped per account (2026-12-02).
import crypto from 'node:crypto'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { pngBytes } from '@/test-utils/file-fixtures'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

const ACCOUNT_A_ID = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_B_ID = '22222222-2222-4222-8222-222222222222'
const R2_BASE = 'https://r2.test/'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>
let mockCurrentAccountId = ACCOUNT_A_ID
const mockObjectStore = new Map<string, Buffer>()

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  if (!pglite) {
    throw new Error('PGlite instance is not initialized yet')
  }
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  const params =
    values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
  const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

  const res = await pglite.query(
    text,
    params,
    rowMode === 'array' ? { rowMode: 'array' } : undefined
  )

  return {
    rows: res.rows,
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    fields: res.fields,
    command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
  }
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({
    user: {
      accountId: mockCurrentAccountId,
      email: 'owner@example.com',
    },
  })),
}))

jest.mock('@/lib/files', () => ({
  uploadToR2: jest.fn(async (key: string, buffer: Buffer) => {
    mockObjectStore.set(key, buffer)
    return `https://r2.test/${key}`
  }),
  deleteFromR2: jest.fn(async (key: string) => {
    mockObjectStore.delete(key)
    return true
  }),
  keyFromUrl: jest.fn((url: string) =>
    url.startsWith('https://r2.test/') ? url.slice('https://r2.test/'.length) : null
  ),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { POST as uploadAvatar, DELETE as removeAvatar } from '@/app/api/account/avatar/route'

function sha12(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12)
}

// Real file headers: an upload is only accepted when the bytes really are what the client
// says they are (B3, 2026-12-06). The PNG is the shared valid one (IHDR + IDAT + IEND with
// real CRCs); the JPEG and the WEBP only need their magic bytes.
const PNG_BYTES = pngBytes()
const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01,
])
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
])
const BYTES_FOR_TYPE: Record<string, Uint8Array<ArrayBuffer>> = {
  'image/png': PNG_BYTES,
  'image/jpeg': JPEG_BYTES,
  'image/jpg': JPEG_BYTES,
  'image/webp': WEBP_BYTES,
}

function buildUploadRequest(bytes: Uint8Array<ArrayBuffer>, fileName: string, type: string): NextRequest {
  const form = new FormData()
  form.append('avatar', new File([bytes], fileName, { type }))
  return new NextRequest('http://localhost/api/account/avatar', { method: 'POST', body: form })
}

async function uploadAs(accountId: string, bytes: Uint8Array<ArrayBuffer>, fileName = 'me.png', type = 'image/png') {
  mockCurrentAccountId = accountId
  const res = await uploadAvatar(buildUploadRequest(bytes, fileName, type))
  const body = (await res.json()) as { avatarUrl?: string }
  return { status: res.status, avatarUrl: body.avatarUrl }
}

async function removeAs(accountId: string) {
  mockCurrentAccountId = accountId
  return removeAvatar()
}

async function getAvatarUrl(accountId: string): Promise<string | null | undefined> {
  const row = await testDb.query.accounts.findFirst({
    where: eq(schema.accounts.id, accountId),
    columns: { avatarUrl: true },
  })
  return row?.avatarUrl
}

describe('AC9: avatar storage keys scoped per account on /api/account/avatar', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(drizzleClient as never, { schema })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockObjectStore.clear()
    mockCurrentAccountId = ACCOUNT_A_ID

    await pglite.exec(`
      BEGIN;
      SET LOCAL session_replication_role = 'replica';
      DELETE FROM accounts;
      COMMIT;
    `)

    await testDb.insert(schema.accounts).values([
      {
        id: ACCOUNT_A_ID,
        email: 'a@example.com',
        passwordHash: 'hash',
        fullName: 'Account A',
        phone: '+96550000001',
      },
      {
        id: ACCOUNT_B_ID,
        email: 'b@example.com',
        passwordHash: 'hash',
        fullName: 'Account B',
        phone: '+96550000002',
      },
    ])
  })

  test('identical images from two accounts do not share an object, and one account deleting leaves the other intact', async () => {
    const bytes = PNG_BYTES
    const hash = sha12(bytes)

    const a = await uploadAs(ACCOUNT_A_ID, bytes)
    const b = await uploadAs(ACCOUNT_B_ID, bytes)

    const keyA = `avatars/${ACCOUNT_A_ID}/${hash}.png`
    const keyB = `avatars/${ACCOUNT_B_ID}/${hash}.png`
    expect(a.avatarUrl).toBe(`${R2_BASE}${keyA}`)
    expect(b.avatarUrl).toBe(`${R2_BASE}${keyB}`)
    expect([...mockObjectStore.keys()].sort()).toEqual([keyA, keyB].sort())

    const res = await removeAs(ACCOUNT_A_ID)
    expect(res.status).toBe(200)

    expect(mockObjectStore.has(keyA)).toBe(false)
    expect(mockObjectStore.has(keyB)).toBe(true)
    expect(await getAvatarUrl(ACCOUNT_A_ID)).toBeNull()
    expect(await getAvatarUrl(ACCOUNT_B_ID)).toBe(`${R2_BASE}${keyB}`)
  })

  test('replacing an avatar stores the new object, removes the old one under the same account folder and repoints avatar_url', async () => {
    const oldBytes = PNG_BYTES
    const newBytes = new Uint8Array([...PNG_BYTES, 0x01, 0x02, 0x03, 0x04])

    await uploadAs(ACCOUNT_A_ID, oldBytes)
    const oldKey = `avatars/${ACCOUNT_A_ID}/${sha12(oldBytes)}.png`
    expect(mockObjectStore.has(oldKey)).toBe(true)

    const replaced = await uploadAs(ACCOUNT_A_ID, newBytes)
    const newKey = `avatars/${ACCOUNT_A_ID}/${sha12(newBytes)}.png`

    expect(replaced.status).toBe(200)
    expect(mockObjectStore.has(newKey)).toBe(true)
    expect(mockObjectStore.has(oldKey)).toBe(false)
    expect(mockObjectStore.size).toBe(1)
    expect(await getAvatarUrl(ACCOUNT_A_ID)).toBe(`${R2_BASE}${newKey}`)
  })

  test('uploading the same bytes again keeps the object that avatar_url points at', async () => {
    const bytes = PNG_BYTES
    const key = `avatars/${ACCOUNT_A_ID}/${sha12(bytes)}.png`

    await uploadAs(ACCOUNT_A_ID, bytes)
    const again = await uploadAs(ACCOUNT_A_ID, bytes)

    expect(again.status).toBe(200)
    expect(mockObjectStore.has(key)).toBe(true)
    expect(await getAvatarUrl(ACCOUNT_A_ID)).toBe(`${R2_BASE}${key}`)
  })

  test('a legacy unscoped avatar object survives both a replacement upload and a delete', async () => {
    const legacyKey = 'avatars/abcdef012345.png'
    const legacyUrl = `${R2_BASE}${legacyKey}`
    mockObjectStore.set(legacyKey, Buffer.from(PNG_BYTES))
    await testDb
      .update(schema.accounts)
      .set({ avatarUrl: legacyUrl })
      .where(eq(schema.accounts.id, ACCOUNT_A_ID))

    const newBytes = new Uint8Array([...PNG_BYTES, 0x05, 0x06, 0x07, 0x08])
    const uploaded = await uploadAs(ACCOUNT_A_ID, newBytes)
    const newKey = `avatars/${ACCOUNT_A_ID}/${sha12(newBytes)}.png`

    expect(uploaded.status).toBe(200)
    expect(mockObjectStore.has(legacyKey)).toBe(true)
    expect(mockObjectStore.has(newKey)).toBe(true)
    expect(await getAvatarUrl(ACCOUNT_A_ID)).toBe(`${R2_BASE}${newKey}`)

    // Point the account back at the legacy key, then delete: the legacy object must stay.
    await testDb
      .update(schema.accounts)
      .set({ avatarUrl: legacyUrl })
      .where(eq(schema.accounts.id, ACCOUNT_A_ID))

    const res = await removeAs(ACCOUNT_A_ID)

    expect(res.status).toBe(200)
    expect(mockObjectStore.has(legacyKey)).toBe(true)
    expect(await getAvatarUrl(ACCOUNT_A_ID)).toBeNull()
  })

  test("an account cannot delete another account's object through its own avatar_url", async () => {
    const bytes = PNG_BYTES
    const foreignKey = `avatars/${ACCOUNT_B_ID}/${sha12(bytes)}.png`
    mockObjectStore.set(foreignKey, Buffer.from(bytes))
    await testDb
      .update(schema.accounts)
      .set({ avatarUrl: `${R2_BASE}${foreignKey}` })
      .where(eq(schema.accounts.id, ACCOUNT_A_ID))

    const res = await removeAs(ACCOUNT_A_ID)

    expect(res.status).toBe(200)
    expect(mockObjectStore.has(foreignKey)).toBe(true)
    expect(await getAvatarUrl(ACCOUNT_A_ID)).toBeNull()
  })

  test.each([
    ['image/png', 'png'],
    ['image/jpeg', 'jpg'],
    ['image/jpg', 'jpg'],
    ['image/webp', 'webp'],
  ])('upload typed %s with file name "evil.html" is stored with extension .%s', async (type, ext) => {
    const bytes = BYTES_FOR_TYPE[type]

    const res = await uploadAs(ACCOUNT_A_ID, bytes, 'evil.html', type)

    const expectedKey = `avatars/${ACCOUNT_A_ID}/${sha12(bytes)}.${ext}`
    expect(res.status).toBe(200)
    expect(res.avatarUrl).toBe(`${R2_BASE}${expectedKey}`)
    expect([...mockObjectStore.keys()]).toEqual([expectedKey])
  })
})
