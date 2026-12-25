/** @jest-environment node */

import type { kitchenStations, restaurantOrderItems } from '@/lib/db/schema'
import { groupDestinations } from '../kitchen-routing'

type StationFixture = typeof kitchenStations.$inferSelect
type StationSummary = Pick<StationFixture, 'id' | 'name' | 'nameAr' | 'isGeneral' | 'isActive'>
type LineFixture = Pick<
  typeof restaurantOrderItems.$inferSelect,
  'id' | 'itemId' | 'itemName' | 'quantity' | 'unitPrice' | 'modifiers' | 'notes' | 'status'
>
type RouteEntry = { item: string | null; category: string | null }
type DestinationGroup<T extends { id: string }> = {
  station: StationSummary
  lines: T[]
  fallbackIds: string[]
}

const TENANT_ID = '00000000-0000-4000-8000-000000000001'
const BRANCH_ID = '00000000-0000-4000-8000-000000000010'
const CREATED_AT = new Date('2026-12-22T09:00:00.000Z')

const STATION_IDS = {
  general: '00000000-0000-4000-8000-000000000101',
  secondGeneral: '00000000-0000-4000-8000-000000000102',
  grill: '00000000-0000-4000-8000-000000000103',
  drinks: '00000000-0000-4000-8000-000000000104',
  desserts: '00000000-0000-4000-8000-000000000105',
  hotKitchen: '00000000-0000-4000-8000-000000000106',
  oldGrill: '00000000-0000-4000-8000-000000000107',
  oldDrinks: '00000000-0000-4000-8000-000000000108',
  unknown: '00000000-0000-4000-8000-000000000199',
} as const

const ITEM_IDS = {
  burger: '00000000-0000-4000-8000-000000000201',
  hotBeverage: '00000000-0000-4000-8000-000000000202',
  juice: '00000000-0000-4000-8000-000000000203',
  explicitGeneral: '00000000-0000-4000-8000-000000000204',
  categoryGeneral: '00000000-0000-4000-8000-000000000205',
  inactiveToCategory: '00000000-0000-4000-8000-000000000206',
  inactiveToGeneral: '00000000-0000-4000-8000-000000000207',
  inactiveItemOnly: '00000000-0000-4000-8000-000000000208',
  inactiveCategoryOnly: '00000000-0000-4000-8000-000000000209',
  inactiveBoth: '00000000-0000-4000-8000-000000000210',
  activeItemInactiveCategory: '00000000-0000-4000-8000-000000000211',
  explicitGeneralOverCategory: '00000000-0000-4000-8000-000000000212',
  categoryFree: '00000000-0000-4000-8000-000000000213',
  absentFromMap: '00000000-0000-4000-8000-000000000214',
  complimentaryDessert: '00000000-0000-4000-8000-000000000215',
  comboMeal: '00000000-0000-4000-8000-000000000216',
  unmappedSide: '00000000-0000-4000-8000-000000000217',
} as const

let lineSequence = 0

function makeStation(
  id: string,
  name: string,
  nameAr: string,
  options: { isGeneral?: boolean; isActive?: boolean } = {},
): StationFixture {
  return {
    id,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    name,
    nameAr,
    isGeneral: options.isGeneral ?? false,
    isActive: options.isActive ?? true,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  }
}

function makeLine(
  itemId: string | null,
  itemName: string,
  overrides: Partial<Omit<LineFixture, 'itemId' | 'itemName'>> = {},
): LineFixture {
  lineSequence += 1
  const id = `00000000-0000-4000-8000-${String(1000 + lineSequence).padStart(12, '0')}`
  return {
    id,
    itemId,
    itemName,
    quantity: 1,
    unitPrice: '2.500',
    modifiers: [],
    notes: null,
    status: 'pending',
    ...overrides,
  }
}

function indexGroups<T extends { id: string }>(groups: readonly DestinationGroup<T>[]) {
  const byStationId = new Map(groups.map(group => [group.station.id, group]))
  expect(byStationId.size).toBe(groups.length)
  return byStationId
}

function expectSameIds(actual: readonly string[], expected: readonly string[]) {
  expect([...actual].sort()).toEqual([...expected].sort())
}

function expectExactLines<T extends { id: string }>(actual: readonly T[], expected: readonly T[]) {
  const sortById = (rows: readonly T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))
  const sortedActual = sortById(actual)
  const sortedExpected = sortById(expected)
  expect(sortedActual).toHaveLength(sortedExpected.length)
  sortedActual.forEach((line, index) => {
    expect(line).toBe(sortedExpected[index])
  })
}

function expectGroup<T extends { id: string }>(
  groups: ReadonlyMap<string, DestinationGroup<T>>,
  station: StationFixture,
  expectedLines: readonly T[],
  expectedFallbackIds: readonly string[] = [],
) {
  const group = groups.get(station.id)
  expect(group).toBeDefined()
  expect(group!.station).toMatchObject({
    id: station.id,
    name: station.name,
    nameAr: station.nameAr,
    isGeneral: station.isGeneral,
    isActive: station.isActive,
  })
  expectExactLines(group!.lines, expectedLines)
  expectSameIds(group!.fallbackIds, expectedFallbackIds)
}

function expectCompletePartition<T extends { id: string }>(
  groups: readonly DestinationGroup<T>[],
  inputLines: readonly T[],
) {
  expectExactLines(
    groups.flatMap(group => group.lines),
    inputLines,
  )
}

const general = makeStation(STATION_IDS.general, 'General', 'عام', { isGeneral: true })
const secondGeneral = makeStation(STATION_IDS.secondGeneral, 'General Backup', 'عام احتياطي', { isGeneral: true })
const grill = makeStation(STATION_IDS.grill, 'Grill', 'مشاوي')
const drinks = makeStation(STATION_IDS.drinks, 'Drinks', 'مشروبات')
const desserts = makeStation(STATION_IDS.desserts, 'Desserts', 'حلويات')
const hotKitchen = makeStation(STATION_IDS.hotKitchen, 'Hot Kitchen', 'مطبخ ساخن')
const oldGrill = makeStation(STATION_IDS.oldGrill, 'Old Grill', 'مشاوي قديمة', { isActive: false })
const oldDrinks = makeStation(STATION_IDS.oldDrinks, 'Old Drinks', 'مشروبات قديمة', { isActive: false })

const standardStations = [general, grill, drinks, desserts, hotKitchen, oldGrill, oldDrinks]

describe('groupDestinations', () => {
  beforeEach(() => {
    lineSequence = 0
  })

  it('returns no groups when there are no lines to route', () => {
    expect(groupDestinations([], new Map<string, RouteEntry>(), standardStations)).toEqual([])
  })

  it('applies active item override over category default and omits unused stations', () => {
    const hotBeverage = makeLine(ITEM_IDS.hotBeverage, 'Spiced Tea', { unitPrice: '1.500' })
    const juice = makeLine(ITEM_IDS.juice, 'Orange Juice', { unitPrice: '1.250' })
    const burger = makeLine(ITEM_IDS.burger, 'Beef Burger', { quantity: 2, unitPrice: '2.500' })
    const routes = new Map<string, RouteEntry>([
      [ITEM_IDS.hotBeverage, { item: grill.id, category: drinks.id }],
      [ITEM_IDS.juice, { item: null, category: drinks.id }],
      [ITEM_IDS.burger, { item: grill.id, category: null }],
    ])

    const groups = groupDestinations([hotBeverage, juice, burger], routes, standardStations)
    const byStation = indexGroups(groups)

    expect(groups).toHaveLength(2)
    expectGroup(byStation, grill, [hotBeverage, burger])
    expectGroup(byStation, drinks, [juice])
    expectCompletePartition(groups, [hotBeverage, juice, burger])
  })

  it('routes prospective changes using the supplied routes without mutating prior groupings', () => {
    const burger = makeLine(ITEM_IDS.burger, 'Beef Burger')
    const before = groupDestinations(
      [burger],
      new Map<string, RouteEntry>([[ITEM_IDS.burger, { item: grill.id, category: null }]]),
      standardStations,
    )
    const after = groupDestinations(
      [burger],
      new Map<string, RouteEntry>([[ITEM_IDS.burger, { item: hotKitchen.id, category: null }]]),
      standardStations,
    )

    expectGroup(indexGroups(before), grill, [burger])
    expectGroup(indexGroups(after), hotKitchen, [burger])
  })

  it('falls back through active category then General when assigned stations are inactive', () => {
    const itemInactiveCategoryActive = makeLine(ITEM_IDS.inactiveToCategory, 'Tea')
    const itemActiveCategoryInactive = makeLine(ITEM_IDS.activeItemInactiveCategory, 'Kebab')
    const itemInactiveCategoryNull = makeLine(ITEM_IDS.inactiveItemOnly, 'Steak')
    const itemNullCategoryInactive = makeLine(ITEM_IDS.inactiveCategoryOnly, 'Smoothie')
    const itemAndCategoryInactive = makeLine(ITEM_IDS.inactiveBoth, 'Special Plate')
    const lines = [
      itemInactiveCategoryActive,
      itemActiveCategoryInactive,
      itemInactiveCategoryNull,
      itemNullCategoryInactive,
      itemAndCategoryInactive,
    ]
    const routes = new Map<string, RouteEntry>([
      [ITEM_IDS.inactiveToCategory, { item: oldGrill.id, category: drinks.id }],
      [ITEM_IDS.activeItemInactiveCategory, { item: hotKitchen.id, category: oldDrinks.id }],
      [ITEM_IDS.inactiveItemOnly, { item: oldGrill.id, category: null }],
      [ITEM_IDS.inactiveCategoryOnly, { item: null, category: oldDrinks.id }],
      [ITEM_IDS.inactiveBoth, { item: oldGrill.id, category: oldDrinks.id }],
    ])

    const groups = groupDestinations(lines, routes, standardStations)
    const byStation = indexGroups(groups)

    expect(groups).toHaveLength(3)
    expectGroup(byStation, drinks, [itemInactiveCategoryActive])
    expectGroup(byStation, hotKitchen, [itemActiveCategoryInactive])
    expectGroup(
      byStation,
      general,
      [itemInactiveCategoryNull, itemNullCategoryInactive, itemAndCategoryInactive],
      [itemInactiveCategoryNull.id, itemNullCategoryInactive.id, itemAndCategoryInactive.id],
    )
    expectCompletePartition(groups, lines)
  })

  it('keeps explicit General assignments warning-free and flags only unmapped fallbacks', () => {
    const explicitItem = makeLine(ITEM_IDS.explicitGeneral, 'Bread Basket')
    const explicitCategory = makeLine(ITEM_IDS.categoryGeneral, 'Condiment Set')
    const explicitOverCategory = makeLine(ITEM_IDS.explicitGeneralOverCategory, 'Warm Salad')
    const inactiveToExplicitGeneral = makeLine(ITEM_IDS.inactiveToGeneral, 'Side Rice')
    const categoryFree = makeLine(ITEM_IDS.categoryFree, 'House Special', { unitPrice: '0.500' })
    const absentEntry = makeLine(ITEM_IDS.absentFromMap, 'Seasonal Soup')
    const unlinkedLine = makeLine(null, 'Deleted Menu Item')
    const lines = [
      explicitItem,
      explicitCategory,
      explicitOverCategory,
      inactiveToExplicitGeneral,
      categoryFree,
      absentEntry,
      unlinkedLine,
    ]
    const routes = new Map<string, RouteEntry>([
      [ITEM_IDS.explicitGeneral, { item: general.id, category: null }],
      [ITEM_IDS.categoryGeneral, { item: null, category: general.id }],
      [ITEM_IDS.explicitGeneralOverCategory, { item: general.id, category: drinks.id }],
      [ITEM_IDS.inactiveToGeneral, { item: oldGrill.id, category: general.id }],
      [ITEM_IDS.categoryFree, { item: null, category: null }],
    ])

    const groups = groupDestinations(lines, routes, standardStations)
    const byStation = indexGroups(groups)

    expect(groups).toHaveLength(1)
    expectGroup(
      byStation,
      general,
      lines,
      [categoryFree.id, absentEntry.id, unlinkedLine.id],
    )
  })

  it('preserves distinct lines, modifiers and notes for repeated item IDs without dropping or duplicating lines', () => {
    const burgerNoOnion = makeLine(ITEM_IDS.burger, 'Beef Burger', {
      notes: 'no onion',
      modifiers: [{ id: '00000000-0000-4000-8000-000000000301', name: 'Extra cheese', price: '0.250' }],
    })
    const burgerNoCheese = makeLine(ITEM_IDS.burger, 'Beef Burger', {
      notes: 'no cheese',
      modifiers: [],
    })
    const burgerPlain = makeLine(ITEM_IDS.burger, 'Beef Burger')
    const unmappedFirst = makeLine(ITEM_IDS.unmappedSide, 'Daily Side', { notes: 'warm' })
    const unmappedSecond = makeLine(ITEM_IDS.unmappedSide, 'Daily Side', { notes: 'cold' })
    const lines = [burgerNoOnion, burgerNoCheese, burgerPlain, unmappedFirst, unmappedSecond]
    const routes = new Map<string, RouteEntry>([
      [ITEM_IDS.burger, { item: grill.id, category: null }],
    ])

    const groups = groupDestinations(lines, routes, standardStations)
    const byStation = indexGroups(groups)

    expect(groups).toHaveLength(2)
    expectGroup(byStation, grill, [burgerNoOnion, burgerNoCheese, burgerPlain])
    expectGroup(byStation, general, [unmappedFirst, unmappedSecond], [unmappedFirst.id, unmappedSecond.id])
    expectCompletePartition(groups, lines)
  })

  it('routes complimentary zero-payable lines to their destination or fallback General', () => {
    const freeDessert = makeLine(ITEM_IDS.complimentaryDessert, 'Promo Cake', { unitPrice: '0.000' })
    const freeUnmapped = makeLine(ITEM_IDS.unmappedSide, 'Complimentary Sample', { unitPrice: '0.000' })
    const routes = new Map<string, RouteEntry>([
      [ITEM_IDS.complimentaryDessert, { item: desserts.id, category: null }],
    ])

    const groups = groupDestinations([freeDessert, freeUnmapped], routes, standardStations)
    const byStation = indexGroups(groups)

    expect(groups).toHaveLength(2)
    expectGroup(byStation, desserts, [freeDessert])
    expectGroup(byStation, general, [freeUnmapped], [freeUnmapped.id])
    expectCompletePartition(groups, [freeDessert, freeUnmapped])
  })

  it('keeps a combination line intact while routing separate component lines independently', () => {
    const combo = makeLine(ITEM_IDS.comboMeal, 'Family Combo', {
      quantity: 1,
      unitPrice: '9.500',
      modifiers: [{ id: '00000000-0000-4000-8000-000000000302', name: 'Spicy dip', price: '0.000' }],
    })
    const componentBurger = makeLine(ITEM_IDS.burger, 'Component Burger')
    const componentJuice = makeLine(ITEM_IDS.juice, 'Component Juice', { unitPrice: '1.250' })
    const componentSide = makeLine(ITEM_IDS.unmappedSide, 'Component Side', { unitPrice: '0.750' })
    const lines = [combo, componentBurger, componentJuice, componentSide]
    const routes = new Map<string, RouteEntry>([
      [ITEM_IDS.comboMeal, { item: hotKitchen.id, category: null }],
      [ITEM_IDS.burger, { item: grill.id, category: null }],
      [ITEM_IDS.juice, { item: null, category: drinks.id }],
    ])

    const groups = groupDestinations(lines, routes, standardStations)
    const byStation = indexGroups(groups)

    expect(groups).toHaveLength(4)
    expectGroup(byStation, hotKitchen, [combo])
    expectGroup(byStation, grill, [componentBurger])
    expectGroup(byStation, drinks, [componentJuice])
    expectGroup(byStation, general, [componentSide], [componentSide.id])
    expectCompletePartition(groups, lines)
  })

  it.each([
    ['no stations are configured', [] as StationFixture[]],
    ['no General station exists', [grill, drinks]],
    ['the General station is inactive', [makeStation(STATION_IDS.general, 'General', 'عام', { isGeneral: true, isActive: false }), grill, drinks]],
    ['more than one General station exists', [general, secondGeneral, grill, drinks]],
  ])('throws KITCHEN_ROUTING_FAILED without partial groups when %s', (_label, stations) => {
    const validLine = makeLine(ITEM_IDS.burger, 'Beef Burger')
    const fallbackLine = makeLine(ITEM_IDS.absentFromMap, 'Unmapped Item')
    const routes = new Map<string, RouteEntry>([
      [ITEM_IDS.burger, { item: grill.id, category: null }],
    ])

    expect(() => groupDestinations([validLine, fallbackLine], routes, stations))
      .toThrow('KITCHEN_ROUTING_FAILED')
  })

  it.each([
    ['an item override references an unknown station', { item: STATION_IDS.unknown, category: null }],
    ['an item override references an unknown station despite an active category', { item: STATION_IDS.unknown, category: drinks.id }],
    ['a category assignment references an unknown station', { item: null, category: STATION_IDS.unknown }],
    ['an inactive item override falls through to an unknown category station', { item: oldGrill.id, category: STATION_IDS.unknown }],
  ])('distinguishes malformed routing from missing assignment when %s', (_label, brokenRoute) => {
    const validLine = makeLine(ITEM_IDS.burger, 'Beef Burger')
    const brokenLine = makeLine(ITEM_IDS.unmappedSide, 'Broken Route Item')
    const routes = new Map<string, RouteEntry>([
      [ITEM_IDS.burger, { item: grill.id, category: null }],
      [ITEM_IDS.unmappedSide, brokenRoute],
    ])

    expect(() => groupDestinations([validLine, brokenLine], routes, standardStations))
      .toThrow('KITCHEN_ROUTING_FAILED')
  })
})
