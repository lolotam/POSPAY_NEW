import {
  unitVocabularyInputSchema,
  itemUnitMappingInputSchema,
  itemUnitsConfigurationSchema,
  commercialUomContractSchema,
  normalizeUnitCode,
} from '@/lib/validation/schemas/uom'
import { parseCommercialUomRequest } from '@/lib/uom/resolve'
import { isUomError, uomError } from '@/lib/uom/errors'

const ITEM_ID = '11111111-1111-4111-8111-111111111111'
const UNIT_ID = '22222222-2222-4222-8222-222222222222'
const MAPPING_ID = '33333333-3333-4333-8333-333333333333'

function expectCode(fn: () => unknown, code: string) {
  try {
    fn()
    throw new Error('Expected refusal ' + code)
  } catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
  }
}

function mappingInput(overrides: Record<string, unknown> = {}) {
  return {
    unitId: UNIT_ID,
    conversionFactor: '24.000000000',
    quantityIncrement: '1.0000',
    allowPurchase: true,
    allowSale: true,
    allowConsumption: false,
    ...overrides,
  }
}

describe('uom validation schemas', () => {
  describe('unitVocabularyInputSchema', () => {
    it('accepts a complete vocabulary entry and defaults isActive to true', () => {
      const parsed = unitVocabularyInputSchema.parse({
        code: ' CTN ',
        nameEn: 'Carton',
        nameAr: 'كرتون',
      })
      expect(parsed).toEqual({ code: ' CTN ', nameEn: 'Carton', nameAr: 'كرتون', isActive: true })
      expect(normalizeUnitCode(parsed.code)).toBe('ctn')
    })

    it('rejects blank names, missing codes and oversized text', () => {
      expect(unitVocabularyInputSchema.safeParse({ code: '', nameEn: 'X', nameAr: 'س' }).success).toBe(false)
      expect(unitVocabularyInputSchema.safeParse({ code: '   ', nameEn: 'X', nameAr: 'س' }).success).toBe(false)
      expect(unitVocabularyInputSchema.safeParse({ code: 'X', nameEn: '   ', nameAr: 'س' }).success).toBe(false)
      expect(unitVocabularyInputSchema.safeParse({ code: 'X', nameEn: 'X', nameAr: '  ' }).success).toBe(false)
      expect(unitVocabularyInputSchema.safeParse({ code: 'X'.repeat(51), nameEn: 'X', nameAr: 'س' }).success).toBe(false)
      expect(unitVocabularyInputSchema.safeParse({ nameEn: 'X', nameAr: 'س' }).success).toBe(false)
    })
  })

  describe('itemUnitMappingInputSchema', () => {
    it('accepts a full mapping and defaults optional flags', () => {
      const parsed = itemUnitMappingInputSchema.parse(mappingInput({ id: MAPPING_ID, sellingPrice: '7.800' }))
      expect(parsed.isBase).toBe(false)
      expect(parsed.isDefaultPurchase).toBe(false)
      expect(parsed.isDefaultSale).toBe(false)
      expect(parsed.isActive).toBe(true)
      expect(parsed.sellingPrice).toBe('7.800')
    })

    it('keeps an explicit isBase flag', () => {
      expect(itemUnitMappingInputSchema.parse(mappingInput({ isBase: true })).isBase).toBe(true)
    })

    it('accepts null, zero and omitted selling prices within scale 3', () => {
      expect(itemUnitMappingInputSchema.parse(mappingInput({ sellingPrice: null })).sellingPrice).toBeNull()
      expect(itemUnitMappingInputSchema.parse(mappingInput()).sellingPrice).toBeUndefined()
      expect(itemUnitMappingInputSchema.parse(mappingInput({ sellingPrice: '0.000' })).sellingPrice).toBe('0.000')
      expect(itemUnitMappingInputSchema.parse(mappingInput({ sellingPrice: '12345678901.123' })).sellingPrice)
        .toBe('12345678901.123')
    })

    it('rejects selling prices that are negative, over-precise, non-decimal or non-string', () => {
      for (const bad of ['-1.000', '1.2345', '1e3', 'abc', '', '123456789012.000']) {
        const result = itemUnitMappingInputSchema.safeParse(mappingInput({ sellingPrice: bad }))
        expect(result.success).toBe(false)
      }
      const numeric = itemUnitMappingInputSchema.safeParse(mappingInput({ sellingPrice: 8.4 }))
      expect(numeric.success).toBe(false)
    })

    it('rejects malformed factor and increment strings at the field level', () => {
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({ conversionFactor: '0' })).success).toBe(false)
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({ conversionFactor: 'abc' })).success).toBe(false)
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({ quantityIncrement: '0' })).success).toBe(false)
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({ quantityIncrement: '0.00001' })).success).toBe(false)
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({ unitId: 'not-a-uuid' })).success).toBe(false)
    })

    it('FR-009: rejects 0.0001 increments when purchase or sale is enabled', () => {
      const purchase = itemUnitMappingInputSchema.safeParse(mappingInput({
        quantityIncrement: '0.0001', allowPurchase: true, allowSale: false, allowConsumption: false,
      }))
      expect(purchase.success).toBe(false)
      if (!purchase.success) {
        expect(purchase.error.issues.some((issue) => issue.path.join('.') === 'quantityIncrement')).toBe(true)
      }
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({
        quantityIncrement: '0.0001', allowPurchase: false, allowSale: true, allowConsumption: false,
      })).success).toBe(false)
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({
        quantityIncrement: '0.0001', allowPurchase: true, allowSale: true, allowConsumption: true,
      })).success).toBe(false)
    })

    it('FR-009: accepts a 0.0001 increment for a consumption-only mapping and 0.001 steps for sale', () => {
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({
        quantityIncrement: '0.0001', allowPurchase: false, allowSale: false, allowConsumption: true,
      })).success).toBe(true)
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({
        quantityIncrement: '0.0010', allowPurchase: false, allowSale: true, allowConsumption: false,
      })).success).toBe(true)
      expect(itemUnitMappingInputSchema.safeParse(mappingInput({
        quantityIncrement: '1.0000', allowPurchase: true, allowSale: false, allowConsumption: false,
      })).success).toBe(true)
    })
  })

  describe('itemUnitsConfigurationSchema', () => {
    it('parses a configuration using the mappings key', () => {
      const parsed = itemUnitsConfigurationSchema.parse({
        itemId: ITEM_ID,
        requiresWholeQuantity: true,
        mappings: [mappingInput({ isBase: true, quantityIncrement: '1.0000' })],
      })
      expect(parsed.mappings).toHaveLength(1)
      expect(parsed.mappings[0].isBase).toBe(true)
      expect(parsed.requiresWholeQuantity).toBe(true)
    })

    it('requires at least one mapping and rejects the legacy units key', () => {
      expect(itemUnitsConfigurationSchema.safeParse({ itemId: ITEM_ID, mappings: [] }).success).toBe(false)
      expect(itemUnitsConfigurationSchema.safeParse({
        itemId: ITEM_ID, units: [mappingInput()],
      }).success).toBe(false)
      expect(itemUnitsConfigurationSchema.safeParse({
        itemId: ITEM_ID, mappings: [mappingInput()], units: [mappingInput()],
      }).success).toBe(true)
    })

    it('rejects a configuration containing a FR-009 violating mapping', () => {
      const result = itemUnitsConfigurationSchema.safeParse({
        itemId: ITEM_ID,
        mappings: [mappingInput({ quantityIncrement: '0.0001', allowPurchase: true, allowSale: false })],
      })
      expect(result.success).toBe(false)
    })
  })

  describe('commercialUomContractSchema and parseCommercialUomRequest', () => {
    it('rejects non-object bodies at the root contract', () => {
      expect(commercialUomContractSchema.safeParse(null).success).toBe(false)
      expect(commercialUomContractSchema.safeParse([]).success).toBe(false)
      expect(commercialUomContractSchema.safeParse('body').success).toBe(false)
    })

    it('marks an unmarked request legacy and keeps the schema as a DB-free envelope check', () => {
      const legacy = parseCommercialUomRequest({ items: [{ itemId: ITEM_ID, quantity: '1' }] })
      expect(legacy.version).toBe('legacy')
      expect(legacy.lines[0].legacy).toBe(true)

      const raw = { items: [{ itemId: ITEM_ID, quantity: '1' }] }
      const result = commercialUomContractSchema.safeParse(raw)
      expect(result.success).toBe(true)
      if (result.success) expect(result.data).toEqual(raw)
    })

    it('rejects legacy null, blank or malformed itemUnitId references', () => {
      for (const itemUnitId of [null, '', '   ', 'not-a-uuid', 42]) {
        expectCode(
          () => parseCommercialUomRequest({ items: [{ itemId: ITEM_ID, itemUnitId }] }),
          'UOM_REFERENCE_INVALID',
        )
      }
    })

    it('runs explicitMappingCheck before refusing legacy metadata without the marker', () => {
      const calls: Array<Record<string, unknown>> = []
      expectCode(
        () => parseCommercialUomRequest(
          { items: [{ itemId: ITEM_ID, itemUnitId: MAPPING_ID }] },
          { explicitMappingCheck: (line) => { calls.push(line) } },
        ),
        'UOM_SNAPSHOT_INVALID',
      )
      expect(calls).toHaveLength(1)

      expectCode(
        () => parseCommercialUomRequest(
          { items: [{ itemId: ITEM_ID, itemUnitId: MAPPING_ID }] },
          { explicitMappingCheck: () => { throw uomError('UOM_REFERENCE_INVALID') } },
        ),
        'UOM_REFERENCE_INVALID',
      )
      // Without a verifier the parser fails closed rather than claiming the
      // reference is merely missing the root marker.
      expectCode(
        () => parseCommercialUomRequest({ items: [{ itemId: ITEM_ID, itemUnitId: MAPPING_ID }] }),
        'UOM_REFERENCE_INVALID',
      )
    })

    it('checks explicit references on every line before an earlier metadata refusal', () => {
      const calls: Array<Record<string, unknown>> = []
      expectCode(
        () => parseCommercialUomRequest(
          {
            items: [
              { itemId: ITEM_ID, unitVersion: 1 },
              { itemId: ITEM_ID, itemUnitId: MAPPING_ID },
            ],
          },
          { explicitMappingCheck: (line) => { calls.push(line); throw uomError('UOM_REFERENCE_INVALID') } },
        ),
        'UOM_REFERENCE_INVALID',
      )
      expect(calls).toHaveLength(1)
      expect(calls[0].itemUnitId).toBe(MAPPING_ID)
    })

    it('accepts a marked v1 request with mandatory selection fields', () => {
      const raw = {
        uomContractVersion: 1,
        items: [{
          itemId: ITEM_ID,
          itemUnitId: MAPPING_ID,
          unitVersion: 1,
          conversionFactor: '24.000000000',
          baseQuantity: '24.0000',
        }],
      }
      const parsed = parseCommercialUomRequest(raw)
      expect(parsed.version).toBe('v1')
      expect(parsed.lines[0]).toEqual({
        itemId: ITEM_ID,
        itemUnitId: MAPPING_ID,
        unitVersion: 1,
        conversionFactor: '24.000000000',
        baseQuantity: '24.0000',
        legacy: false,
      })
      expectCode(
        () => parseCommercialUomRequest({ uomContractVersion: 1, items: [{ itemId: ITEM_ID }] }),
        'UOM_UNIT_REQUIRED',
      )
      expectCode(
        () => parseCommercialUomRequest({
          uomContractVersion: 1,
          items: [{ itemId: ITEM_ID, itemUnitId: MAPPING_ID }],
        }),
        'UOM_SNAPSHOT_INVALID',
      )
      expectCode(
        () => parseCommercialUomRequest({
          uomContractVersion: 1,
          items: [{ itemId: ITEM_ID, itemUnitId: MAPPING_ID, unitVersion: 1, conversionFactor: null }],
        }),
        'UOM_SNAPSHOT_INVALID',
      )
    })
  })
})
