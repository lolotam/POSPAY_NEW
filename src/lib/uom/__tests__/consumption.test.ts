import {
  calculateConsumptionBaseRatio,
  calculateConsumptionCost,
  formatConsumptionBaseQuantity,
  parseConsumptionQuantity,
  planIngredientConsumption,
} from '../consumption'
import { isUomError, type UomErrorCode } from '../errors'

const ITEM_A = '00000000-0000-4000-8000-0000000000a1'
const ITEM_B = '00000000-0000-4000-8000-0000000000b2'
const WH_1 = '00000000-0000-4000-8000-0000000000c1'
const WH_2 = '00000000-0000-4000-8000-0000000000c2'
const UNIT_G = '00000000-0000-4000-8000-0000000000d1'

function expectUomCode(fn: () => unknown, code: UomErrorCode): void {
  let caught: unknown
  try {
    fn()
  } catch (error) {
    caught = error
  }
  expect(isUomError(caught)).toBe(true)
  if (isUomError(caught)) {
    expect(caught.code).toBe(code)
  }
}

describe('consumption engine (FR-077–FR-080, FR-084)', () => {
  describe('parseConsumptionQuantity', () => {
    it('accepts positive inputs up to four decimals', () => {
      expect(parseConsumptionQuantity('2.5000')).toEqual({
        numerator: BigInt(5),
        denominator: BigInt(2),
      })
      expect(parseConsumptionQuantity('100.0000')).toEqual({
        numerator: BigInt(100),
        denominator: BigInt(1),
      })
      expect(parseConsumptionQuantity(0.0001)).toEqual({
        numerator: BigInt(1),
        denominator: BigInt(10000),
      })
    })

    it('rejects zero, negative and malformed values with UOM_QTY_INVALID', () => {
      for (const bad of ['0', 0, '0.0000', '-1', '-0.5000', -2, 'NaN', 'Infinity', 'abc', '', '1.2.3', '1e2']) {
        expectUomCode(() => parseConsumptionQuantity(bad), 'UOM_QTY_INVALID')
      }
    })

    it('rejects inputs with more than four decimals with UOM_QTY_NOT_REPRESENTABLE', () => {
      expectUomCode(() => parseConsumptionQuantity('1.00001'), 'UOM_QTY_NOT_REPRESENTABLE')
      expectUomCode(() => parseConsumptionQuantity('0.00005'), 'UOM_QTY_NOT_REPRESENTABLE')
    })

    it('rejects inputs with more than eight integer digits with UOM_QTY_OVERFLOW', () => {
      expectUomCode(() => parseConsumptionQuantity('100000000'), 'UOM_QTY_OVERFLOW')
      expectUomCode(() => parseConsumptionQuantity('123456789.0000'), 'UOM_QTY_OVERFLOW')
    })
  })

  describe('formatConsumptionBaseQuantity', () => {
    it('formats exact base quantities at scale 13', () => {
      expect(formatConsumptionBaseQuantity({ numerator: BigInt(1), denominator: BigInt(400) })).toBe(
        '0.0025000000000',
      )
      expect(formatConsumptionBaseQuantity({ numerator: BigInt(1), denominator: BigInt(4) })).toBe(
        '0.2500000000000',
      )
    })

    it('refuses non-representable ratios with UOM_QTY_NOT_REPRESENTABLE', () => {
      expectUomCode(
        () => formatConsumptionBaseQuantity({ numerator: BigInt(1), denominator: BigInt(3) }),
        'UOM_QTY_NOT_REPRESENTABLE',
      )
    })

    it('refuses negative ratios and values exceeding 19 integer digits', () => {
      expectUomCode(
        () => formatConsumptionBaseQuantity({ numerator: BigInt(-1), denominator: BigInt(4) }),
        'UOM_QTY_INVALID',
      )
      expectUomCode(
        () => formatConsumptionBaseQuantity({ numerator: BigInt('10000000000000000000'), denominator: BigInt(1) }),
        'UOM_QTY_NOT_REPRESENTABLE',
      )
    })
  })

  describe('calculateConsumptionBaseRatio & calculateConsumptionCost', () => {
    it('converts 250 g of a kg item at 1.200 KWD/kg to 0.250 kg and 0.300 KWD', () => {
      const ratio = calculateConsumptionBaseRatio({
        quantity: '250',
        conversionFactor: '0.001',
      })
      expect(ratio).toEqual({ numerator: BigInt(1), denominator: BigInt(4) })
      expect(formatConsumptionBaseQuantity(ratio)).toBe('0.2500000000000')
      expect(calculateConsumptionCost(ratio, '1.200', 'KWD')).toEqual({
        amount: '0.300',
        minor: BigInt(300),
      })
    })

    it('converts 150 ml of a litre item at 2.000 KWD/l to 0.150 l and 0.300 KWD', () => {
      const ratio = calculateConsumptionBaseRatio({
        quantity: '150',
        conversionFactor: '0.001',
      })
      expect(ratio).toEqual({ numerator: BigInt(3), denominator: BigInt(20) })
      expect(formatConsumptionBaseQuantity(ratio)).toBe('0.1500000000000')
      expect(calculateConsumptionCost(ratio, '2.000', 'KWD')).toEqual({
        amount: '0.300',
        minor: BigInt(300),
      })
    })

    it('applies rational recipe yield and ordered portions exactly once (FR-079)', () => {
      const twoPortions = calculateConsumptionBaseRatio({
        quantity: '1000',
        conversionFactor: '0.001',
        orderedPortions: '2',
        recipeYield: '4',
      })
      expect(formatConsumptionBaseQuantity(twoPortions)).toBe('0.5000000000000')
      expect(calculateConsumptionCost(twoPortions, '1.200', 'KWD')).toEqual({
        amount: '0.600',
        minor: BigInt(600),
      })

      const fourPortions = calculateConsumptionBaseRatio({
        quantity: '1000',
        conversionFactor: '0.001',
        orderedPortions: '4',
        recipeYield: '4',
      })
      expect(formatConsumptionBaseQuantity(fourPortions)).toBe('1.0000000000000')
      expect(calculateConsumptionCost(fourPortions, '1.200', 'KWD')).toEqual({
        amount: '1.200',
        minor: BigInt(1200),
      })
    })

    it('applies waste adjustment once: 900 g at 10% waste = 1.000 kg / 1.200 KWD (FR-079)', () => {
      const ratio = calculateConsumptionBaseRatio({
        quantity: '900',
        conversionFactor: '0.001',
        wastePercentage: '10',
      })
      expect(ratio).toEqual({ numerator: BigInt(1), denominator: BigInt(1) })
      expect(formatConsumptionBaseQuantity(ratio)).toBe('1.0000000000000')
      expect(calculateConsumptionCost(ratio, '1.200', 'KWD')).toEqual({
        amount: '1.200',
        minor: BigInt(1200),
      })
    })

    it('rejects non-positive yield/portions and out-of-range waste percentages', () => {
      expectUomCode(
        () => calculateConsumptionBaseRatio({ quantity: '100', conversionFactor: '0.001', recipeYield: '0' }),
        'UOM_QTY_INVALID',
      )
      expectUomCode(
        () => calculateConsumptionBaseRatio({ quantity: '100', conversionFactor: '0.001', recipeYield: '-1' }),
        'UOM_QTY_INVALID',
      )
      expectUomCode(
        () => calculateConsumptionBaseRatio({ quantity: '100', conversionFactor: '0.001', orderedPortions: '0' }),
        'UOM_QTY_INVALID',
      )
      expectUomCode(
        () => calculateConsumptionBaseRatio({ quantity: '100', conversionFactor: '0.001', orderedPortions: '-2' }),
        'UOM_QTY_INVALID',
      )
      expectUomCode(
        () => calculateConsumptionBaseRatio({ quantity: '100', conversionFactor: '0.001', wastePercentage: '-1' }),
        'UOM_QTY_INVALID',
      )
      expectUomCode(
        () => calculateConsumptionBaseRatio({ quantity: '100', conversionFactor: '0.001', wastePercentage: '100' }),
        'UOM_DEFINITION_INVALID',
      )
      expectUomCode(
        () => calculateConsumptionBaseRatio({ quantity: '100', conversionFactor: '0.001', wastePercentage: '105' }),
        'UOM_DEFINITION_INVALID',
      )
    })
  })

  describe('planIngredientConsumption', () => {
    it('refuses a single 2.5000 g contribution at the inventory precision boundary (FR-080)', () => {
      expectUomCode(
        () =>
          planIngredientConsumption([
            {
              itemId: ITEM_A,
              warehouseId: WH_1,
              direction: 'deduct',
              quantity: '2.5000',
              conversionFactor: '0.001',
              itemUnitId: UNIT_G,
            },
          ]),
        'UOM_QTY_NOT_REPRESENTABLE',
      )
    })

    it('aggregates two 2.5000 g contributions into 0.005 kg and 0.020 KWD at 4.000/kg (FR-080)', () => {
      const plan = planIngredientConsumption([
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          lineRef: 'line-1',
          direction: 'deduct',
          quantity: '2.5000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
        },
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          lineRef: 'line-2',
          direction: 'deduct',
          quantity: '2.5000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
        },
      ])

      expect(plan.groups).toHaveLength(1)
      expect(plan.groups[0]).toMatchObject({
        itemId: ITEM_A,
        warehouseId: WH_1,
        direction: 'deduct',
        baseQuantityMills: BigInt(5),
        baseQuantityText: '0.005',
      })
      expect(calculateConsumptionCost(plan.groups[0].baseRatio, '4.000', 'KWD')).toEqual({
        amount: '0.020',
        minor: BigInt(20),
      })
    })

    it('refuses unresolved legacy contributions without inferred density (FR-084)', () => {
      expectUomCode(
        () =>
          planIngredientConsumption([
            {
              itemId: ITEM_A,
              warehouseId: WH_1,
              direction: 'deduct',
              quantity: '1.0000',
              itemUnitId: null,
              baseQuantity: null,
              conversionFactor: null,
            },
          ]),
        'UOM_INCOMPATIBLE_UNIT',
      )
    })

    it('never nets opposite directions for the same item and warehouse', () => {
      const plan = planIngredientConsumption([
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          direction: 'deduct',
          quantity: '250.0000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
        },
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          direction: 'restore',
          quantity: '250.0000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
        },
      ])

      expect(plan.groups).toHaveLength(2)
      expect(plan.groups.map((group) => [group.direction, group.baseQuantityText])).toEqual([
        ['deduct', '0.250'],
        ['restore', '0.250'],
      ])
      expect(plan.lockItemIds).toEqual([ITEM_A])
      expect(plan.stockPairs).toEqual([{ itemId: ITEM_A, warehouseId: WH_1 }])
    })

    it('returns deterministic unique sorted lockItemIds and stockPairs', () => {
      const plan = planIngredientConsumption([
        {
          itemId: ITEM_B.toUpperCase(),
          warehouseId: WH_2.toUpperCase(),
          direction: 'deduct',
          quantity: '100.0000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
        },
        {
          itemId: ITEM_A,
          warehouseId: WH_2,
          direction: 'deduct',
          quantity: '200.0000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
        },
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          direction: 'deduct',
          quantity: '300.0000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
        },
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          direction: 'restore',
          quantity: '50.0000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
        },
      ])

      expect(plan.lockItemIds).toEqual([ITEM_A, ITEM_B])
      expect(plan.stockPairs).toEqual([
        { itemId: ITEM_A, warehouseId: WH_1 },
        { itemId: ITEM_A, warehouseId: WH_2 },
        { itemId: ITEM_B, warehouseId: WH_2 },
      ])
    })

    it('applies orderedPortions and recipeYield once to stored baseQuantity', () => {
      const plan = planIngredientConsumption([
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          direction: 'deduct',
          quantity: '250.0000',
          baseQuantity: '0.2500000000000',
          orderedPortions: 4,
          recipeYield: 1,
        },
      ])

      expect(plan.groups).toHaveLength(1)
      expect(plan.groups[0]).toMatchObject({
        itemId: ITEM_A,
        warehouseId: WH_1,
        direction: 'deduct',
        baseQuantityMills: BigInt(1000),
        baseQuantityText: '1.000',
      })
    })

    it('applies wastePercentage once to stored baseQuantity', () => {
      const plan = planIngredientConsumption([
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          direction: 'deduct',
          quantity: '900.0000',
          baseQuantity: '0.9000000000000',
          wastePercentage: 10,
        },
      ])

      expect(plan.groups).toHaveLength(1)
      expect(plan.groups[0]).toMatchObject({
        itemId: ITEM_A,
        warehouseId: WH_1,
        direction: 'deduct',
        baseQuantityMills: BigInt(1000),
        baseQuantityText: '1.000',
      })
    })

    it('rejects stored baseQuantity of zero with UOM_SNAPSHOT_INVALID', () => {
      expectUomCode(
        () =>
          planIngredientConsumption([
            {
              itemId: ITEM_A,
              warehouseId: WH_1,
              direction: 'deduct',
              quantity: '1.0000',
              baseQuantity: '0',
            },
          ]),
        'UOM_SNAPSHOT_INVALID',
      )
    })

    it('rejects itemUnitId without baseQuantity or conversionFactor with UOM_SNAPSHOT_INVALID', () => {
      expectUomCode(
        () =>
          planIngredientConsumption([
            {
              itemId: ITEM_A,
              warehouseId: WH_1,
              direction: 'deduct',
              quantity: '1.0000',
              itemUnitId: UNIT_G,
              baseQuantity: null,
              conversionFactor: null,
            },
          ]),
        'UOM_SNAPSHOT_INVALID',
      )
    })

    it('rejects whole: true on a fractional grouped total with UOM_QTY_NOT_DIVISIBLE', () => {
      expectUomCode(
        () =>
          planIngredientConsumption([
            {
              itemId: ITEM_A,
              warehouseId: WH_1,
              direction: 'deduct',
              quantity: '500.0000',
              conversionFactor: '0.001',
              itemUnitId: UNIT_G,
              whole: true,
            },
          ]),
        'UOM_QTY_NOT_DIVISIBLE',
      )
    })

    it('accepts whole: true when the grouped total is a whole base unit', () => {
      const plan = planIngredientConsumption([
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          lineRef: 'half-1',
          direction: 'deduct',
          quantity: '500.0000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
          whole: true,
        },
        {
          itemId: ITEM_A,
          warehouseId: WH_1,
          lineRef: 'half-2',
          direction: 'deduct',
          quantity: '500.0000',
          conversionFactor: '0.001',
          itemUnitId: UNIT_G,
          whole: true,
        },
      ])

      expect(plan.groups).toHaveLength(1)
      expect(plan.groups[0]).toMatchObject({
        itemId: ITEM_A,
        warehouseId: WH_1,
        direction: 'deduct',
        baseQuantityMills: BigInt(1000),
        baseQuantityText: '1.000',
      })
    })
  })
})
