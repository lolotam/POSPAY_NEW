/** @jest-environment node */

import type { PGlite } from '@electric-sql/pglite'
import { createTranslator } from 'next-intl'
import { NextRequest } from 'next/server'
import { POST as createLetter } from '@/app/api/letter-heads/route'
import { GET as readLetter, PUT as editLetter } from '@/app/api/letter-heads/[id]/route'
import { POST as createPrint } from '@/app/api/print-templates/route'
import { GET as readPrint, PUT as editPrint } from '@/app/api/print-templates/[id]/route'
import { POST as createLabel } from '@/app/api/label-templates/route'
import { GET as readLabel, PUT as editLabel } from '@/app/api/label-templates/[id]/route'
import { GET as readLabelSettings, PUT as editLabelSettings } from '@/app/api/label-settings/route'
import { authWithCompany } from '@/lib/auth'
import { invalidateAllStorageCache } from '@/lib/db/storage-quota'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { capturePrintContext, createPrintFormatting } from '@/lib/print/print-context'
import { receiptDocument } from '@/lib/print/saved-receipt'
import ar from '../../../../messages/ar/posCheckout.json'
import en from '../../../../messages/en/posCheckout.json'

let pg: PGlite
let pool: ReturnType<typeof makePool>
function makePool(database: PGlite) {
  const base = pgliteAsPool(database)
  return { ...base, async query(text: string, values?: unknown[]) {
    const client = await base.connect()
    try { return await client.query(text, values) } finally { client.release() }
  } }
}

jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => pool, getTenantPool: () => pool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(), resolveUserIdRequired: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const A = { id: 'eb030400-0000-4000-8000-000000000001', slug: 'templates-03-04-a', user: 'eb030400-0000-4000-8000-000000000011' }
const B = { id: 'eb030400-0000-4000-8000-000000000002', slug: 'templates-03-04-b', user: 'eb030400-0000-4000-8000-000000000012' }
const oldRole = process.env.DATABASE_APP_ROLE

function asOwner(company: typeof A) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: {
    id: company.user, tenantId: company.id, tenantSlug: company.slug, businessType: 'salon', role: 'owner', isOwner: true,
  } })
}
function request(path: string, method = 'GET', body?: object) {
  return new NextRequest(`http://localhost/api/${path}`, { method, ...(body ? {
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) })
}
const params = (id: string) => ({ params: Promise.resolve({ id }) })

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  pg = await createMigratedPglite()
  pool = makePool(pg)
  for (const company of [A, B]) {
    await pg.query('INSERT INTO tenants (id,name,slug,email,business_type) VALUES ($1,$2,$2,$3,\'salon\')',
      [company.id, company.slug, `${company.slug}@example.invalid`])
    await pg.query(`INSERT INTO users (id,tenant_id,email,password_hash,full_name,role,access_mode,is_active)
      VALUES ($1,$2,$3,'synthetic','Owner','owner','company',true)`, [company.user, company.id, `owner-${company.slug}@example.invalid`])
  }
}, 240_000)

afterAll(async () => {
  invalidateAllStorageCache()
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  __resetAppRoleCheckForTests()
  if (pg) await pg.close()
})

it('re-reads a saved letter head and its print template while rejecting invalid height and margins without replacing them', async () => {
  asOwner(A)
  const heading = { name: 'ترويسة صالون مع اسم عرض طويل 03-04', headerHtml: '<b>صالون 03-04</b>', footerHtml: '<p>Copy 03-04</p>', headerHeight: 65, footerHeight: 31, alignment: 'center' }
  const letter = await createLetter(request('letter-heads', 'POST', heading))
  expect(letter.status).toBe(201)
  const { id: letterId } = await letter.json() as { id: string }
  const letterPath = `letter-heads/${letterId}`
  expect((await editLetter(request(letterPath, 'PUT', { headerHeight: 501 }), params(letterId))).status).toBe(400)
  await expect((await readLetter(request(letterPath), params(letterId))).json()).resolves.toMatchObject({ ...heading, id: letterId })

  const margins = { top: 8, right: 12, bottom: 10, left: 14 }
  const template = { name: 'فاتورة 03-04', documentType: 'invoice', letterHeadId: letterId, paperSize: 'a5', orientation: 'landscape', margins }
  const created = await createPrint(request('print-templates', 'POST', template))
  expect(created.status).toBe(201)
  const { id } = await created.json() as { id: string }
  const templatePath = `print-templates/${id}`
  const saved = await editPrint(request(templatePath, 'PUT', { margins: { ...margins, left: 16 } }), params(id))
  expect(saved.status).toBe(200)
  expect((await editPrint(request(templatePath, 'PUT', { margins: { ...margins, left: -1 } }), params(id))).status).toBe(400)
  await expect((await readPrint(request(templatePath), params(id))).json()).resolves.toMatchObject({ ...template, id, margins: { ...margins, left: 16 } })

  asOwner(B)
  expect((await readLetter(request(letterPath), params(letterId))).status).toBe(404)
  expect((await readPrint(request(templatePath), params(id))).status).toBe(404)
})

it('re-reads saved label dimensions, preserves them after an invalid edit, and keeps company code words separate', async () => {
  asOwner(A)
  const elements = [{ id: 'product-name', type: 'text', x: 2, y: 1, width: 35, height: 7, rotation: 0, zIndex: 1, dataField: 'item.name', fontSize: 10, fontWeight: 'normal', textAlign: 'right', maxLines: 2 }]
  const template = { name: 'ملصق 03-04', widthMm: 50, heightMm: 28, elements }
  const created = await createLabel(request('label-templates', 'POST', template))
  expect(created.status).toBe(201)
  const { id } = await created.json() as { id: string }
  const path = `label-templates/${id}`
  expect((await editLabel(request(path, 'PUT', { widthMm: 61 }), params(id))).status).toBe(200)
  expect((await editLabel(request(path, 'PUT', { widthMm: 9 }), params(id))).status).toBe(400)
  const stored = await (await readLabel(request(path), params(id))).json()
  expect(stored).toMatchObject({ id, name: template.name, elements })
  expect([Number(stored.widthMm), Number(stored.heightMm)]).toEqual([61, 28])
  expect((await editLabelSettings(request('label-settings', 'PUT', { codeWord: 'ABCDEFGHIJ' }))).status).toBe(200)
  asOwner(B)
  expect((await readLabel(request(path), params(id))).status).toBe(404)
  expect((await editLabelSettings(request('label-settings', 'PUT', { codeWord: 'KLMNOPQRST' }))).status).toBe(200)
  await expect((await readLabelSettings()).json()).resolves.toMatchObject({ codeWord: 'KLMNOPQRST' })
  asOwner(A)
  await expect((await readLabelSettings()).json()).resolves.toMatchObject({ codeWord: 'ABCDEFGHIJ' })
})

it('composes the same saved-shaped service receipt and two nonzero tenders in both languages without selling', async () => {
  const before = (await pg.query('SELECT count(*)::int AS n FROM sales WHERE tenant_id IN ($1,$2)', [A.id, B.id])).rows
  const sale = {
    invoiceNo: 'QA0304-001', createdAt: '2027-01-01T10:00:00Z', subtotal: '12.000', discountAmount: '2.000', taxAmount: '0.500', total: '10.500',
    items: [{ id: 'service-1', lineKind: 'service', itemName: 'خدمة تجريبية 03-04', quantity: '1', unitPrice: '12.000', discount: '2.000', total: '10.000' }],
    payments: [{ id: 'cash-1', method: 'cash', amount: '6.250' }, { id: 'card-1', method: 'card', amount: '4.250' }],
  }
  for (const [locale, direction, labels] of [['ar', 'rtl', ar], ['en', 'ltr', en]] as const) {
    const translate = createTranslator({ locale, messages: { posCheckout: labels }, namespace: 'posCheckout', timeZone: 'Asia/Kuwait' })
    const t: Parameters<typeof receiptDocument>[1]['t'] = (key, values) => translate(key as Parameters<typeof translate>[0], values)
    const formatting = createPrintFormatting(capturePrintContext({ locale, currency: 'KWD' }))
    const { html } = receiptDocument(sale, { locale, copy: true, t, formatting, fallbackCurrency: 'KWD', legacyInclusive: false }, new Map())
    for (const value of [`lang="${locale}"`, `dir="${direction}"`, sale.invoiceNo, sale.items[0].itemName,
      '12.000', '2.000', '0.500', '10.500', '6.250', '4.250', labels.paymentMethods.receipt.cash, labels.paymentMethods.receipt.card]) {
      expect(html).toContain(value)
    }
  }
  expect((await pg.query('SELECT count(*)::int AS n FROM sales WHERE tenant_id IN ($1,$2)', [A.id, B.id])).rows).toEqual(before)
})
