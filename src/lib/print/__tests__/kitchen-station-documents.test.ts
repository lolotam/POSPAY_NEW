/** @jest-environment node */
// T105 — Station 5.5 (022-kitchen-stations), phase 11 / US9, slice 5A.
// The kitchen document of one station. The money and the private contact of
// the order travel next to the kitchen data on the wire; none of it is paper.
import restaurantAr from '../../../../messages/ar/restaurant.json'
import restaurantEn from '../../../../messages/en/restaurant.json'
import salesAr from '../../../../messages/ar/sales.json'
import salesEn from '../../../../messages/en/sales.json'
import { printPrepared } from '../browser-document'
import { dateText, kitchenDocument } from '../documents'
import { capturePrintContext, type PrintContext } from '../print-context'
import { buildPrintStyles, buildStandaloneDocument, executePrint } from '../print-executor'
import { DEFAULT_PRINT_SETTINGS, PAPER_SIZES } from '../types'

// The dialog never opens: the page that would be printed is read instead.
jest.mock('../print-executor', () => ({ ...jest.requireActual('../print-executor'), executePrint: jest.fn() }))

type Source = Parameters<typeof kitchenDocument>[0]
type Options = NonNullable<Parameters<typeof kitchenDocument>[4]>
type Line = Source['printItems'][number]
type Notice = Source['withdrawals'][number]
type Portion = NonNullable<Source['portions']>[number]
type LabelKey = keyof typeof restaurantEn.printing

const id = {
  batch: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b01',
  otherBatch: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b02',
  branch: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b03',
  otherBranch: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b04',
  stranger: '5b0f4c62-9d31-4a67-9c1a-ffffffffffff',
  grillPortion: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b11',
  drinksPortion: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b12',
  grillStation: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b21',
  drinksStation: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b22',
  grillItem: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b31',
  kebabItem: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b32',
  juiceItem: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b33',
  waterItem: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b34',
  kebabNotice: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b41',
  juiceNotice: '5b0f4c62-9d31-4a67-9c1a-1f2e3d4c5b42',
}

const createdAt = '2026-12-26T09:15:00.000Z'
const english = capturePrintContext({ locale: 'en' })
const arabic = capturePrintContext({ locale: 'ar' })
// The English file is the type source: a caption missing from either language fails the type check.
const englishLabels: Record<LabelKey, string> = restaurantEn.printing
const arabicLabels: Record<LabelKey, string> = restaurantAr.printing
/** The captions the printer sends when the screen has no translations. */
const keys = (key: string) => key
const englishWords = (key: string) => englishLabels[key as LabelKey]
const arabicWords = (key: string) => arabicLabels[key as LabelKey]

const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i
const GRILL = ['Mixed Grill', 'Kebab', 'Garlic Sauce', 'Well done, no onion']
const DRINKS = ['Fresh Juice', 'Large cup', 'No ice, extra lemon, less sugar', 'Still Water']
/** Prices, modifier prices, amounts, the currency, the tender and the private contact on the same source. */
const SECRET = ['1.250', '0.500', '9.750', '0.000', '0.750', 'KWD', 'CASH-PRIVATE', '555-PRIVATE', 'PRIVATE-ADDRESS', 'PRIVATE-NOTE']

const grillPortion: Portion = { id: id.grillPortion, stationId: id.grillStation, stationName: 'Grill', stationNameAr: 'الشواية' }
const drinksPortion: Portion = { id: id.drinksPortion, stationId: id.drinksStation, stationName: 'Drinks', stationNameAr: 'المشروبات' }
const grillLine: Line = {
  id: id.grillItem, itemName: 'Mixed Grill', notes: 'Well done, no onion', modifiers: [{ name: 'Garlic Sauce' }],
  remainingQuantity: 1, voidedQuantity: 0, stationPortionId: id.grillPortion,
}
const kebabLine: Line = {
  id: id.kebabItem, itemName: 'Kebab', remainingQuantity: 1, voidedQuantity: 1, stationPortionId: id.grillPortion,
}
const juiceLine: Line = {
  id: id.juiceItem, itemName: 'Fresh Juice', notes: 'No ice, extra lemon, less sugar', modifiers: [{ name: 'Large cup' }],
  remainingQuantity: 1, voidedQuantity: 1, stationPortionId: id.drinksPortion,
}
const waterLine: Line = {
  id: id.waterItem, itemName: 'Still Water', notes: '', modifiers: [], remainingQuantity: 2, voidedQuantity: 0,
  stationPortionId: id.drinksPortion,
}
const kebabNotice: Notice = {
  id: id.kebabNotice, kitchenOrderItemId: id.kebabItem, quantity: 1, reason: 'Kitchen issue', voidedAt: '2026-12-26T09:20:00.000Z',
  stationPortionId: id.grillPortion, stationId: id.grillStation, stationName: 'Grill', stationNameAr: 'الشواية',
}
const juiceNotice: Notice = {
  id: id.juiceNotice, kitchenOrderItemId: id.juiceItem, quantity: 1, reason: 'Wrong order', voidedAt: '2026-12-26T09:25:00.000Z',
  stationPortionId: id.drinksPortion, stationId: id.drinksStation, stationName: 'Drinks', stationNameAr: 'المشروبات',
}

/** A routed batch of two stations, as the kitchen ticket read returns it. */
function routedBatch(overrides: Partial<Source> = {}): Source {
  return {
    id: id.batch, batchNo: 41, orderNo: 'RO-000041', orderType: 'dine_in', createdAt,
    tableName: 'Table 12', tableArea: 'Terrace', serverName: 'Nour', status: 'pending',
    routingVersion: 1, branchId: id.branch,
    portions: [grillPortion, drinksPortion],
    printItems: [grillLine, kebabLine, juiceLine, waterLine],
    withdrawals: [kebabNotice, juiceNotice],
    ...overrides,
  }
}

const money = {
  unitPrice: '1.250', lineTotal: '1.250', subtotal: '9.750', total: '9.750', taxAmount: '0.000', serviceAmount: '0.500',
  deliveryFee: '0.750', currency: 'KWD', tender: 'CASH-PRIVATE', phone: '555-PRIVATE', deliveryPhone: '555-PRIVATE',
  deliveryAddress: 'PRIVATE-ADDRESS', deliveryNotes: 'PRIVATE-NOTE',
}

/** The same batch with the money and the private contact the wire carries next to it. */
function priced(batch: Source): Source {
  return {
    ...batch,
    ...money,
    printItems: batch.printItems.map(line => ({
      ...line,
      unitPrice: money.unitPrice,
      modifiers: (line.modifiers ?? []).map(modifier => ({ ...modifier, price: '0.500' })),
    })),
    withdrawals: batch.withdrawals.map(notice => ({ ...notice, unitPrice: money.unitPrice, value: money.lineTotal })),
  }
}

function caption(messages: object, key: string): string {
  let node: unknown = messages
  for (const part of key.split('.')) node = (node as Record<string, unknown> | null | undefined)?.[part]
  if (typeof node !== 'string') throw new Error(`No caption for ${key}`)
  return node
}

const box = (value: string) => '<div><bdi>' + value + '</bdi></div>'
const count = (label: string, value: number) => '<div>' + label + ' <bdi dir="ltr">' + value + '</bdi></div>'

/** Everything a station ticket prints before its lines, in the words of the screen. */
function header(labels: Record<LabelKey, string>, context: PrintContext, station: string): string {
  return '<article class="browser-document"><strong>' + labels.ticket + '</strong>' +
    '<div class="station-heading"><strong><bdi>' + station + '</bdi></strong></div>' +
    '<div>' + labels.orderNumber + ' <bdi dir="ltr">RO-000041</bdi></div>' +
    box(labels.dine_in) + box('Table 12') + box('Terrace') + box('Nour') +
    '<div style="white-space:nowrap">' + labels.batch + ' <bdi dir="ltr">41</bdi></div>' +
    '<div>' + dateText(createdAt, context) + '</div>' + box(labels.pending)
}

/** Every instruction is present, every secret and every raw identifier is absent. */
function expectIsolated(html: string, present: readonly string[], absent: readonly string[]): void {
  for (const token of present) expect(html).toContain(token)
  for (const token of [...absent, ...SECRET]) expect(html).not.toContain(token)
  expect(html).not.toMatch(UUID)
}

test('each station prints its own ticket: Grill and Drinks never share a line (AC-092, AC-093, AC-045)', () => {
  const source = priced(routedBatch())
  const grill = kitchenDocument(source, english, keys, undefined, { stationId: id.grillStation })
  const drinks = kitchenDocument(source, english, keys, undefined, { stationId: id.drinksStation })
  expect(grill).toBe(
    '<article class="browser-document"><strong>ticket</strong><div class="station-heading"><strong><bdi>Grill</bdi></strong></div>' +
    '<div>orderNumber <bdi dir="ltr">RO-000041</bdi></div><div><bdi>dine_in</bdi></div><div><bdi>Table 12</bdi></div>' +
    '<div><bdi>Terrace</bdi></div><div><bdi>Nour</bdi></div><div style="white-space:nowrap">batch <bdi dir="ltr">41</bdi></div>' +
    '<div>' + dateText(createdAt, english) + '</div><div><bdi>pending</bdi></div>' +
    '<section><div><bdi>Mixed Grill</bdi></div><div><bdi>Garlic Sauce</bdi></div><div><bdi>Well done, no onion</bdi></div>' +
    '<div>submitted <bdi dir="ltr">1</bdi></div><div>withdrawn <bdi dir="ltr">0</bdi></div><div>remaining <bdi dir="ltr">1</bdi></div></section>' +
    '<section><div><bdi>Kebab</bdi></div><div>submitted <bdi dir="ltr">2</bdi></div><div>withdrawn <bdi dir="ltr">1</bdi></div>' +
    '<div>remaining <bdi dir="ltr">1</bdi></div></section></article>',
  )
  expect(drinks).toBe(
    '<article class="browser-document"><strong>ticket</strong><div class="station-heading"><strong><bdi>Drinks</bdi></strong></div>' +
    '<div>orderNumber <bdi dir="ltr">RO-000041</bdi></div><div><bdi>dine_in</bdi></div><div><bdi>Table 12</bdi></div>' +
    '<div><bdi>Terrace</bdi></div><div><bdi>Nour</bdi></div><div style="white-space:nowrap">batch <bdi dir="ltr">41</bdi></div>' +
    '<div>' + dateText(createdAt, english) + '</div><div><bdi>pending</bdi></div>' +
    '<section><div><bdi>Fresh Juice</bdi></div><div><bdi>Large cup</bdi></div><div><bdi>No ice, extra lemon, less sugar</bdi></div>' +
    '<div>submitted <bdi dir="ltr">2</bdi></div><div>withdrawn <bdi dir="ltr">1</bdi></div><div>remaining <bdi dir="ltr">1</bdi></div></section>' +
    '<section><div><bdi>Still Water</bdi></div><div>submitted <bdi dir="ltr">2</bdi></div><div>withdrawn <bdi dir="ltr">0</bdi></div>' +
    '<div>remaining <bdi dir="ltr">2</bdi></div></section></article>',
  )
  expectIsolated(grill, GRILL, DRINKS)
  expectIsolated(drinks, DRINKS, GRILL)
  // One heading, and one station in it.
  expect(grill.split('station-heading')).toHaveLength(2)
  expect(drinks.split('station-heading')).toHaveLength(2)
})

test('the Arabic ticket carries the recorded Arabic station name and the Arabic captions (AC-097)', () => {
  const source = priced(routedBatch())
  const grill = kitchenDocument(source, arabic, arabicWords, undefined, { stationId: id.grillStation })
  expect(grill).toBe(header(arabicLabels, arabic, 'الشواية') +
    '<section>' + box('Mixed Grill') + box('Garlic Sauce') + box('Well done, no onion') +
    count(arabicLabels.submitted, 1) + count(arabicLabels.withdrawn, 0) + count(arabicLabels.remaining, 1) + '</section>' +
    '<section>' + box('Kebab') + count(arabicLabels.submitted, 2) + count(arabicLabels.withdrawn, 1) + count(arabicLabels.remaining, 1) +
    '</section></article>')
  expectIsolated(grill, [
    '<strong>تذكرة المطبخ</strong>',
    '<div class="station-heading"><strong><bdi>الشواية</bdi></strong></div>',
    '<div>رقم الطلب <bdi dir="ltr">RO-000041</bdi></div>',
    '<div><bdi>صالة</bdi></div>',
    '<div style="white-space:nowrap">دفعة <bdi dir="ltr">41</bdi></div>',
    '<div><bdi>قيد الانتظار</bdi></div>',
    '<div>المرسل <bdi dir="ltr">1</bdi></div><div>المسحوب <bdi dir="ltr">0</bdi></div><div>المتبقي <bdi dir="ltr">1</bdi></div>',
  ], DRINKS)
  const drinks = kitchenDocument(source, arabic, arabicWords, undefined, { stationId: id.drinksStation })
  expectIsolated(drinks, [
    '<div class="station-heading"><strong><bdi>المشروبات</bdi></strong></div>',
    box('No ice, extra lemon, less sugar'),
  ], GRILL)
  expect(englishWords('copy')).toBe('COPY')
  expect(arabicLabels.copy).toBe('نسخة')
})

test('the station on the ticket is the name recorded with the portion, not a later rename (AC-063)', () => {
  // The station-scoped read carries that station at the top level and one portion.
  const scoped = routedBatch({
    portions: [grillPortion],
    stationId: id.grillStation,
    stationPortionId: id.grillPortion,
    stationName: 'Renamed after submission',
    stationNameAr: 'اسم جديد',
  })
  const html = kitchenDocument(scoped, english, keys)
  expect(html).toContain('<div class="station-heading"><strong><bdi>Grill</bdi></strong></div>')
  expect(html).not.toContain('Renamed after submission')
  expect(html).not.toContain('اسم جديد')
  expect(kitchenDocument(scoped, arabic, arabicWords)).toContain('<div class="station-heading"><strong><bdi>الشواية</bdi></strong></div>')
  expectIsolated(html, GRILL, DRINKS)
  // The read of another station is not the document of this one.
  expect(() => kitchenDocument(scoped, english, keys, undefined, { stationId: id.drinksStation })).toThrow('Station mismatch')
})

test('COPY belongs to one station: a reprint of Grill leaves Drinks an original (AC-095)', () => {
  const source = priced(routedBatch())
  const grillCopy = kitchenDocument(source, english, englishWords, undefined, { stationId: id.grillStation, copy: true })
  const drinksOriginal = kitchenDocument(source, english, englishWords, undefined, { stationId: id.drinksStation, copy: false })
  expect(grillCopy).toContain('<strong>Kitchen ticket</strong><div><strong>COPY</strong></div><div class="station-heading"><strong><bdi>Grill</bdi></strong></div>')
  expect(drinksOriginal).toContain('<strong>Kitchen ticket</strong><div class="station-heading"><strong><bdi>Drinks</bdi></strong></div>')
  expect(drinksOriginal).not.toContain('COPY')
  expect(kitchenDocument(source, arabic, arabicWords, undefined, { stationId: id.grillStation, copy: true }))
    .toContain('<strong>تذكرة المطبخ</strong><div><strong>نسخة</strong></div><div class="station-heading"><strong><bdi>الشواية</bdi></strong></div>')
  expect(kitchenDocument(source, arabic, arabicWords, undefined, { stationId: id.drinksStation, copy: false })).not.toContain('نسخة')
  // A withdrawal notice is never the copy of a ticket.
  const notice = kitchenDocument(source, english, englishWords, id.kebabNotice, { copy: true })
  expect(notice).not.toContain('COPY')
  expect(notice).toContain('<strong class="void-heading">VOID</strong>')
})

test('a station whose every line was withdrawn says so on its own ticket only', () => {
  const source = priced(routedBatch({
    printItems: [
      grillLine, kebabLine,
      { ...juiceLine, remainingQuantity: 0, voidedQuantity: 1 },
      { ...waterLine, remainingQuantity: 0, voidedQuantity: 2 },
    ],
  }))
  const drinks = kitchenDocument(source, english, keys, undefined, { stationId: id.drinksStation })
  expect(drinks).toContain('<div><bdi>pending</bdi></div><strong>nothing</strong><section><div><bdi>Fresh Juice</bdi></div>')
  expect(drinks).toContain('<div>withdrawn <bdi dir="ltr">1</bdi></div><div>remaining <bdi dir="ltr">0</bdi></div>')
  expect(drinks).toContain('<div>withdrawn <bdi dir="ltr">2</bdi></div><div>remaining <bdi dir="ltr">0</bdi></div>')
  expect(kitchenDocument(source, english, englishWords, undefined, { stationId: id.drinksStation })).toContain('<strong>NOTHING LEFT TO PREPARE</strong>')
  expect(kitchenDocument(source, arabic, arabicWords, undefined, { stationId: id.drinksStation })).toContain('<strong>لا توجد كمية متبقية للتحضير</strong>')
  const grill = kitchenDocument(source, english, keys, undefined, { stationId: id.grillStation })
  expect(grill).not.toContain('nothing')
  expect(grill).toContain('<div>remaining <bdi dir="ltr">1</bdi></div>')
  expectIsolated(grill, GRILL, [...DRINKS, 'nothing'])
})

test('a VOID names one station, one line and its withdrawn quantity, and never a price (AC-096)', () => {
  const source = priced(routedBatch())
  // The juice costs KWD 1.250 on the wire; the notice prints none of it.
  const notice = kitchenDocument(source, english, keys, id.juiceNotice)
  expect(notice).toBe(
    '<article class="browser-document"><strong class="void-heading">void</strong><div><bdi>stop</bdi></div>' +
    '<div class="station-heading"><strong><bdi>Drinks</bdi></strong></div>' +
    '<div>orderNumber <bdi dir="ltr">RO-000041</bdi></div><div><bdi>dine_in</bdi></div><div><bdi>Table 12</bdi></div>' +
    '<div><bdi>Terrace</bdi></div><div><bdi>Nour</bdi></div><div style="white-space:nowrap">batch <bdi dir="ltr">41</bdi></div>' +
    '<div>' + dateText(createdAt, english) + '</div><div><bdi>pending</bdi></div>' +
    '<section><div><bdi>Fresh Juice</bdi></div><div><bdi>Large cup</bdi></div><div><bdi>No ice, extra lemon, less sugar</bdi></div>' +
    '<div>withdrawn <bdi dir="ltr">1</bdi></div><div>' + dateText(juiceNotice.voidedAt, english) + '</div><div><bdi>Wrong order</bdi></div></section></article>',
  )
  expectIsolated(notice, ['Fresh Juice', 'No ice, extra lemon, less sugar'], [...GRILL, 'Still Water'])

  // A notice of Grill names Grill, and nothing of Drinks.
  const grillNotice = kitchenDocument(source, english, keys, id.kebabNotice, { stationId: id.grillStation })
  expectIsolated(grillNotice, [
    '<strong class="void-heading">void</strong><div><bdi>stop</bdi></div><div class="station-heading"><strong><bdi>Grill</bdi></strong></div>',
    '<section><div><bdi>Kebab</bdi></div><div>withdrawn <bdi dir="ltr">1</bdi></div>',
  ], [...DRINKS, 'Garlic Sauce', 'Well done'])

  // The Arabic notice keeps the Arabic station and translates a reason the product knows.
  expect(caption(salesAr, 'cancellation.builtin.wrongOrder')).toBe('طلب خاطئ')
  expect(caption(salesEn, 'cancellation.builtin.wrongOrder')).toBe('Wrong order')
  const translated = kitchenDocument(source, arabic, arabicWords, id.juiceNotice, { sales: key => caption(salesAr, key) })
  expect(translated).toContain(
    '<strong class="void-heading">إلغاء</strong><div><bdi>أوقف تحضير الكمية المسحوبة</bdi></div><div class="station-heading"><strong><bdi>المشروبات</bdi></strong></div>',
  )
  expect(translated).toContain('<div>المسحوب <bdi dir="ltr">1</bdi></div><div>' + dateText(juiceNotice.voidedAt, arabic) + '</div><div><bdi>طلب خاطئ</bdi></div>')
  expect(translated).not.toContain('Wrong order')
  expect(kitchenDocument(source, english, englishWords, id.juiceNotice, { sales: key => caption(salesEn, key) }))
    .toContain('<strong class="void-heading">VOID</strong><div><bdi>Stop preparing the withdrawn quantity</bdi></div>')
  // Without the captions the stored reason is printed as it was stored.
  expect(kitchenDocument(source, english, englishWords, id.juiceNotice)).toContain('<div><bdi>Wrong order</bdi></div>')
  // A reason the tenant typed stays its own text, with or without the captions.
  const typed = priced(routedBatch({ withdrawals: [{ ...juiceNotice, reason: 'Guest changed his mind' }] }))
  expect(kitchenDocument(typed, arabic, arabicWords, id.juiceNotice, { sales: key => caption(salesAr, key) }))
    .toContain('<div><bdi>Guest changed his mind</bdi></div>')
  expect(kitchenDocument(typed, english, englishWords, id.juiceNotice, { sales: key => caption(salesEn, key) }))
    .toContain('<div><bdi>Guest changed his mind</bdi></div>')

  // A notice that is not on the batch, or that is asked for through another station, is refused.
  expect(() => kitchenDocument(source, english, keys, id.stranger)).toThrow('Unknown withdrawal')
  expect(() => kitchenDocument(source, english, keys, id.juiceNotice, { stationId: id.grillStation })).toThrow('Station mismatch')
  expect(() => kitchenDocument(source, english, keys, id.kebabNotice, { stationId: id.drinksStation })).toThrow('Station mismatch')
  const crossed = routedBatch({ withdrawals: [{ ...juiceNotice, stationPortionId: id.grillPortion, stationId: id.grillStation }] })
  expect(() => kitchenDocument(crossed, english, keys, id.juiceNotice, { stationId: id.grillStation })).toThrow('Station mismatch')
})

test('a ticket is refused when its batch, branch or station is not the one that was asked for', () => {
  const build = (source: Source, options: Options = {}, notice?: string) => kitchenDocument(source, english, keys, notice, options)
  // The same batch, the same branch and the same station are accepted in another letter case.
  expect(build(routedBatch(), { expectedBatchId: id.batch, branchId: id.branch.toUpperCase(), stationId: id.grillStation.toUpperCase() }))
    .toContain('<div class="station-heading"><strong><bdi>Grill</bdi></strong></div>')
  expect(build(routedBatch({ branchId: undefined }), { stationId: id.drinksStation })).toContain('<bdi>Drinks</bdi>')
  // A ticket that names no branch cannot prove the branch that was asked for.
  expect(() => build(routedBatch({ branchId: undefined }), { branchId: id.branch, stationId: id.drinksStation })).toThrow('Branch mismatch')
  // Every refusal names what could not be proven, in the order the proof is needed.
  expect(() => build(routedBatch(), { expectedBatchId: id.otherBatch, branchId: id.otherBranch, stationId: 'not-a-station' })).toThrow('Batch mismatch')
  expect(() => build(routedBatch(), { branchId: id.otherBranch, stationId: 'not-a-station' })).toThrow('Branch mismatch')
  expect(() => build(routedBatch(), { stationId: id.stranger })).toThrow('Station mismatch')
  expect(() => build(routedBatch({ stationId: id.grillStation }), { stationId: id.drinksStation })).toThrow('Station mismatch')
  expect(() => build(routedBatch())).toThrow('Station required')
  expect(() => build(routedBatch({ portions: [grillPortion], printItems: [juiceLine, waterLine] }))).toThrow('Empty batch')
  expect(() => build(routedBatch({ printItems: [] }), { stationId: id.grillStation })).toThrow('Empty batch')
  // On a routed batch a line that is linked to no portion, by a null link or by no link at all, is on the ticket of no station.
  const { stationPortionId: _link, ...neverLinked } = waterLine
  for (const loose of [{ ...waterLine, stationPortionId: null }, neverLinked]) {
    // It empties the station it reads like, and stays off the ticket of the station that prints next to it.
    expect(() => build(routedBatch({ printItems: [loose] }), { stationId: id.drinksStation })).toThrow('Empty batch')
    expect(() => build(routedBatch({ printItems: [grillLine, loose] }), { stationId: id.drinksStation })).toThrow('Empty batch')
    const grill = build(routedBatch({ printItems: [grillLine, loose] }), { stationId: id.grillStation })
    expect(grill).toContain('<div><bdi>Mixed Grill</bdi></div>')
    expect(grill).not.toContain('Still Water')
  }
  expect(() => build(routedBatch(), { stationId: id.grillStation }, id.stranger)).toThrow('Unknown withdrawal')
})

const LONG_NOTE = 'No onion, extra lemon, cut everything small, keep the sauce on the side and serve with rice '.repeat(3).trim()

function bilingualBatch(): Source {
  return priced(routedBatch({
    portions: [{ ...grillPortion, stationName: 'Grill <&>', stationNameAr: '   ' }, drinksPortion],
    printItems: [
      {
        ...grillLine, notes: LONG_NOTE,
        modifiers: [{ name: 'Garlic sauce on the side <&> extra' }, { name: 'Very hot chilli sauce, no garlic, extra lemon and a little salt on the side' }],
      },
      { ...juiceLine, notes: LONG_NOTE + ' <&>' },
      kebabLine, waterLine,
    ],
  }))
}

test.each(['thermal_58mm', 'thermal_80mm'] as const)('a %s station ticket wraps both languages and keeps money and contact off the paper (AC-097)', async paperSize => {
  const settings = { ...DEFAULT_PRINT_SETTINGS.receipt, paperSize }
  const { width, height } = PAPER_SIZES[paperSize]
  expect(height).toBe(297)
  expect(buildPrintStyles(settings, width, height)).toContain(`size: ${width}mm ${height}mm;`)
  // Grill records no Arabic name: the Arabic ticket keeps the English label.
  const station = (stationId: string, locale: 'ar' | 'en'): [string, string] => {
    if (stationId === id.grillStation) return ['Grill <&>', 'Grill &lt;&amp;&gt;']
    return locale === 'ar' ? ['المشروبات', 'المشروبات'] : ['Drinks', 'Drinks']
  }
  for (const [locale, context] of [['ar', arabic], ['en', english]] as const) {
    for (const stationId of [id.grillStation, id.drinksStation]) {
      const [label, escaped] = station(stationId, locale)
      const grill = stationId === id.grillStation
      const html = kitchenDocument(bilingualBatch(), context, keys, undefined, { stationId })
      const title = (locale === 'ar' ? 'تذكرة المطبخ' : 'Kitchen ticket') + ' · ' + label
      // The station is one isolated run and every instruction is one isolated run.
      expect(html).toContain('<div class="station-heading"><strong><bdi>' + escaped + '</bdi></strong></div>')
      expect(html).toContain('<div><bdi>' + LONG_NOTE + (grill ? '' : ' &lt;&amp;&gt;') + '</bdi></div>')
      expect(html).toContain(box(grill ? 'Garlic sauce on the side &lt;&amp;&gt; extra' : 'Large cup'))
      expect(html).toContain(grill
        ? '<div>submitted <bdi dir="ltr">1</bdi></div><div>withdrawn <bdi dir="ltr">0</bdi></div><div>remaining <bdi dir="ltr">1</bdi></div>'
        : '<div>submitted <bdi dir="ltr">2</bdi></div><div>withdrawn <bdi dir="ltr">1</bdi></div><div>remaining <bdi dir="ltr">1</bdi></div>')
      expect(html).not.toContain('<&>')
      expect(html).not.toContain('&amp;lt;')
      expectIsolated(html, [], [])

      jest.mocked(executePrint).mockResolvedValueOnce(true)
      expect(await printPrepared(title, html, locale, settings)).toBe(true)
      const printed = jest.mocked(executePrint).mock.calls.at(-1)
      if (!printed) throw new Error('The station ticket never reached the print executor')
      const [printedTitle, css, content, printedLocale] = printed
      expect([printedTitle, content, printedLocale]).toEqual([title, html, locale])
      expect(css).toContain(`size: ${width}mm ${height}mm;`)
      expect(css).toContain('.browser-document { overflow-wrap: anywhere; white-space: pre-wrap; }')
      expect(css).toMatch(/\.browser-document section\s*\{[^}]*break-inside: avoid/)
      const page = buildStandaloneDocument(printedTitle, css, content, locale)
      expect(page).toContain('<html lang="' + locale + '" dir="' + (locale === 'ar' ? 'rtl' : 'ltr') + '">')
      expect(page).toContain('<title>' + title.replace('<&>', '&lt;&amp;&gt;') + '</title>')
      expect(page).toContain('<div class="print-content">' + html + '</div>')
      for (const secret of SECRET) expect(page).not.toContain(secret)
      expect(page).not.toMatch(UUID)
    }
  }
})

test('a legacy single-kitchen ticket keeps its exact bytes and shows no station heading', () => {
  const legacy: Source = {
    id: id.batch, orderNo: 'RO-000041', orderType: 'takeaway', createdAt, status: 'pending',
    printItems: [
      { id: id.grillItem, itemName: 'Hummus', notes: 'Extra lemon', modifiers: null, remainingQuantity: 2, voidedQuantity: 1 },
      { id: id.waterItem, itemName: 'Tea', remainingQuantity: 1, voidedQuantity: 0 },
    ],
    withdrawals: [],
  }
  const original =
    '<article class="browser-document"><strong>ticket</strong><div>orderNumber <bdi dir="ltr">RO-000041</bdi></div>' +
    '<div><bdi>takeaway</bdi></div><div><bdi>legacy</bdi></div><div>' + dateText(createdAt, english) + '</div><div><bdi>pending</bdi></div>' +
    '<section><div><bdi>Hummus</bdi></div><div><bdi>Extra lemon</bdi></div><div>submitted <bdi dir="ltr">3</bdi></div>' +
    '<div>withdrawn <bdi dir="ltr">1</bdi></div><div>remaining <bdi dir="ltr">2</bdi></div></section>' +
    '<section><div><bdi>Tea</bdi></div><div>submitted <bdi dir="ltr">1</bdi></div><div>withdrawn <bdi dir="ltr">0</bdi></div>' +
    '<div>remaining <bdi dir="ltr">1</bdi></div></section></article>'
  expect(kitchenDocument(legacy, english, keys)).toBe(original)
  expect(kitchenDocument(legacy, english, keys)).not.toContain('station-heading')
  expect(kitchenDocument(legacy, english, keys, undefined, { copy: true }))
    .toBe(original.replace('<strong>ticket</strong>', '<strong>ticket</strong><div><strong>copy</strong></div>'))
  expect(kitchenDocument(legacy, english, englishWords, undefined, { copy: true })).toContain('<div><strong>COPY</strong></div>')
  expect(kitchenDocument(legacy, arabic, arabicWords, undefined, { copy: true })).toContain('<div><strong>نسخة</strong></div>')
  // A legacy read that names the single kitchen shows that name and still no portion.
  const named: Source = { ...legacy, stationName: 'General', stationNameAr: 'عام' }
  const kitchen = kitchenDocument(named, english, keys)
  expect(kitchen).toBe(original.replace('<strong>ticket</strong>', '<strong>ticket</strong><div class="station-heading"><strong><bdi>General</bdi></strong></div>'))
  expect(kitchenDocument(named, arabic, arabicWords)).toContain('<div class="station-heading"><strong><bdi>عام</bdi></strong></div>')
})
