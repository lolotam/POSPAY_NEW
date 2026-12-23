/** @jest-environment node */

/**
 * Station 4.13, T086: saved account locale on GET /api/account/notifications
 * for staff document expiry reminders.
 *
 * Uses the shared PGlite migration harness (`createMigratedPglite` +
 * `pgliteAsPool` + `drizzle-orm/node-postgres`) with zero direct pglite
 * ORM imports.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  STAFF_DOCUMENT_REMINDER_MESSAGE_KEY,
  STAFF_DOCUMENT_REMINDER_TITLE_KEY,
} from '@/lib/staff-documents/notification-copy'
import { STAFF_DOCUMENT_NOTIFICATION_TYPE } from '@/lib/staff-documents/types'
import arStaff from '../../../../../../messages/ar/staff.json'
import enStaff from '../../../../../../messages/en/staff.json'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>
let currentAccountId = ''

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
  return testDb
}

jest.mock('@/lib/db', () => {
  const proxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    },
  )
  return { db: proxy }
})

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({ user: { accountId: currentAccountId } })),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { GET } from '../route'

const TENANT_ID = '11111111-1111-4111-8111-111111114686'
const ACCOUNT_AR = '22222222-2222-4222-8222-222222224686'
const ACCOUNT_EN = '22222222-2222-4222-8222-222222224687'
const NOTIF_AR_VALID = '33333333-3333-4333-8333-333333334686'
const NOTIF_EN_VALID = '33333333-3333-4333-8333-333333334687'
const NOTIF_AR_INVALID = '33333333-3333-4333-8333-333333334688'
const NOTIF_EN_INVALID = '33333333-3333-4333-8333-333333334689'

const REMINDER_LINK = `/c/salon-4686/login?destination=staff-documents&company=${TENANT_ID}`

describe('GET /api/account/notifications staff document expiry locale (station 4.13, T086)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const pool = pgliteAsPool(pglite)
    const client = await pool.connect()
    testDb = drizzle(client as never, { schema })

    await pglite.exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name, language)
       VALUES ('${ACCOUNT_AR}', 'ar-4686@salon.test', 'h', 'Arabic Recipient', 'ar'),
              ('${ACCOUNT_EN}', 'en-4686@salon.test', 'h', 'English Recipient', 'en')`,
    )

    await pglite.exec(
      `INSERT INTO public.account_notifications
         (id, account_id, type, title, message, link, is_read, metadata, created_at)
       VALUES
         ('${NOTIF_AR_VALID}', '${ACCOUNT_AR}', '${STAFF_DOCUMENT_NOTIFICATION_TYPE}',
          '${STAFF_DOCUMENT_REMINDER_TITLE_KEY}', '${STAFF_DOCUMENT_REMINDER_MESSAGE_KEY}',
          '${REMINDER_LINK}', false, '{"thresholdDays":"7"}'::jsonb, '2026-12-20T10:00:00.000Z'),
         ('${NOTIF_EN_VALID}', '${ACCOUNT_EN}', '${STAFF_DOCUMENT_NOTIFICATION_TYPE}',
          '${STAFF_DOCUMENT_REMINDER_TITLE_KEY}', '${STAFF_DOCUMENT_REMINDER_MESSAGE_KEY}',
          '${REMINDER_LINK}', false, '{"thresholdDays":"7"}'::jsonb, '2026-12-20T10:00:00.000Z')`,
    )
  }, 300_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('renders staff document expiry reminders in Arabic when the account saved locale is ar', async () => {
    currentAccountId = ACCOUNT_AR

    const res = await GET(new NextRequest('http://localhost/api/account/notifications'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      notifications: Array<{ id: string; title: string; message: string; metadata: Record<string, unknown> }>
      unreadCount: number
    }

    expect(body.unreadCount).toBe(1)
    expect(body.notifications.map((n) => n.id)).toEqual([NOTIF_AR_VALID])
    const item = body.notifications[0]
    expect(item.title).toBe(arStaff.documents.expiryReminder.title)
    expect(item.message).toBe(arStaff.documents.expiryReminder.message.replace('{thresholdDays}', '7'))
    expect(item.title).not.toBe(enStaff.documents.expiryReminder.title)
    expect(item.metadata).toEqual({ thresholdDays: '7' })
  })

  it('renders staff document expiry reminders in English when the account saved locale is en', async () => {
    currentAccountId = ACCOUNT_EN

    const res = await GET(new NextRequest('http://localhost/api/account/notifications'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      notifications: Array<{ id: string; title: string; message: string; metadata: Record<string, unknown> }>
      unreadCount: number
    }

    expect(body.unreadCount).toBe(1)
    expect(body.notifications.map((n) => n.id)).toEqual([NOTIF_EN_VALID])
    const item = body.notifications[0]
    expect(item.title).toBe(enStaff.documents.expiryReminder.title)
    expect(item.message).toBe(enStaff.documents.expiryReminder.message.replace('{thresholdDays}', '7'))
    expect(item.title).not.toBe(arStaff.documents.expiryReminder.title)
    expect(item.metadata).toEqual({ thresholdDays: '7' })
  })

  it('re-renders the same stored reminder in the new saved locale immediately after switching', async () => {
    currentAccountId = ACCOUNT_AR
    await pglite.query('UPDATE public.accounts SET language = $1 WHERE id = $2', ['en', ACCOUNT_AR])
    try {
      const enRes = await GET(new NextRequest('http://localhost/api/account/notifications'))
      const enBody = (await enRes.json()) as {
        notifications: Array<{ id: string; title: string; message: string }>
      }
      expect(enBody.notifications.map((n) => n.id)).toEqual([NOTIF_AR_VALID])
      const enItem = enBody.notifications[0]
      expect(enItem.title).toBe(enStaff.documents.expiryReminder.title)
      expect(enItem.message).toBe(enStaff.documents.expiryReminder.message.replace('{thresholdDays}', '7'))
    } finally {
      await pglite.query('UPDATE public.accounts SET language = $1 WHERE id = $2', ['ar', ACCOUNT_AR])
    }

    const arRes = await GET(new NextRequest('http://localhost/api/account/notifications'))
    const arBody = (await arRes.json()) as {
      notifications: Array<{ id: string; title: string; message: string }>
    }
    expect(arBody.notifications.map((n) => n.id)).toEqual([NOTIF_AR_VALID])
    const arItem = arBody.notifications[0]
    expect(arItem.title).toBe(arStaff.documents.expiryReminder.title)
  })

  it('falls back safely in the saved locale without leaking raw metadata when the descriptor is malformed', async () => {
    await pglite.exec(
      `INSERT INTO public.account_notifications
         (id, account_id, type, title, message, link, is_read, metadata, created_at)
       VALUES
         ('${NOTIF_AR_INVALID}', '${ACCOUNT_AR}', '${STAFF_DOCUMENT_NOTIFICATION_TYPE}',
          '${STAFF_DOCUMENT_REMINDER_TITLE_KEY}', '${STAFF_DOCUMENT_REMINDER_MESSAGE_KEY}',
          '${REMINDER_LINK}', false, '{"thresholdDays":"99","leaked":"secret-ar"}'::jsonb, '2026-12-20T11:00:00.000Z'),
         ('${NOTIF_EN_INVALID}', '${ACCOUNT_EN}', '${STAFF_DOCUMENT_NOTIFICATION_TYPE}',
          'unapproved.raw.key', '${STAFF_DOCUMENT_REMINDER_MESSAGE_KEY}',
          '${REMINDER_LINK}', false, '{"leaked":"secret-en"}'::jsonb, '2026-12-20T11:00:00.000Z')`,
    )
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      currentAccountId = ACCOUNT_AR
      const arRes = await GET(new NextRequest('http://localhost/api/account/notifications'))
      const arBody = (await arRes.json()) as {
        notifications: Array<{ id: string; title: string; message: string; metadata: Record<string, unknown> }>
      }
      expect(arBody.notifications.map((n) => n.id)).toEqual([NOTIF_AR_INVALID, NOTIF_AR_VALID])
      const arFallback = arBody.notifications[0]
      expect(arFallback).toEqual(
        expect.objectContaining({
          title: arStaff.documents.expiryReminder.fallback.title,
          message: arStaff.documents.expiryReminder.fallback.message,
          metadata: {},
        }),
      )
      expect(JSON.stringify(arFallback)).not.toContain('secret-ar')

      currentAccountId = ACCOUNT_EN
      const enRes = await GET(new NextRequest('http://localhost/api/account/notifications'))
      const enBody = (await enRes.json()) as {
        notifications: Array<{ id: string; title: string; message: string; metadata: Record<string, unknown> }>
      }
      expect(enBody.notifications.map((n) => n.id)).toEqual([NOTIF_EN_INVALID, NOTIF_EN_VALID])
      const enFallback = enBody.notifications[0]
      expect(enFallback).toEqual(
        expect.objectContaining({
          title: enStaff.documents.expiryReminder.fallback.title,
          message: enStaff.documents.expiryReminder.fallback.message,
          metadata: {},
        }),
      )
      expect(JSON.stringify(enFallback)).not.toContain('secret-en')
      expect(JSON.stringify(enFallback)).not.toContain('unapproved.raw.key')
    } finally {
      warnSpy.mockRestore()
    }
  })
})
