import { parseConversionFactor } from '../decimal'
import {
  readRootContractVersion,
  validateLegacyRequestLines,
  parseStructuredLineSelection,
  assertUnitVersionMatches,
  assertFactorAssertion,
  assertBaseQuantityAssertion,
  buildStructuredSnapshot,
  validateAcceptedSnapshot,
  resolveAcceptedBaseQuantity,
  parseHeldSaleLine,
} from '../snapshot'
import { isUomError, uomError } from '../errors'

function expectCode(fn: () => unknown, code: string) {
  try { fn(); throw new Error('Expected refusal ' + code) }
  catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
  }
}

const ITEM_UNIT = '11111111-1111-4111-8111-111111111111'

describe('US8 FR-092 FR-089 root contract and legacy interpretation', () => {
  it('accepts only an absent marker or integer v1', () => {
    expect(readRootContractVersion({})).toBe('legacy')
    expect(readRootContractVersion({ uomContractVersion: 1 })).toBe('v1')
    for (const bad of [null, 0, 2, '1', 1.5, true]) {
      expectCode(() => readRootContractVersion({ uomContractVersion: bad }), 'UOM_SNAPSHOT_INVALID')
    }
    expectCode(() => readRootContractVersion(null), 'UOM_SNAPSHOT_INVALID')
  })

  it('treats only metadata-free unversioned lines as legacy', () => {
    expect(validateLegacyRequestLines([{ itemId: ITEM_UNIT, quantity: '2' }])).toBe('legacy')
    expectCode(
      () => validateLegacyRequestLines([{ itemId: ITEM_UNIT, quantity: '2', itemUnitId: ITEM_UNIT }]),
      'UOM_REFERENCE_INVALID',
    )
    expectCode(
      () => validateLegacyRequestLines(
        [{ itemId: ITEM_UNIT, quantity: '2', itemUnitId: ITEM_UNIT }],
        { explicitMappingCheck: () => undefined },
      ),
      'UOM_SNAPSHOT_INVALID',
    )
    expectCode(
      () => validateLegacyRequestLines([{ itemId: ITEM_UNIT, quantity: '2', unitVersion: 1, itemUnitId: null }]),
      'UOM_REFERENCE_INVALID',
    )
    expectCode(
      () => validateLegacyRequestLines([{ itemId: ITEM_UNIT, quantity: '2', unitVersion: 1 }]),
      'UOM_SNAPSHOT_INVALID',
    )
  })

  it('rejects an explicit invalid mapping with reference code before metadata refusal', () => {
    expectCode(
      () => validateLegacyRequestLines(
        [{ itemId: ITEM_UNIT, quantity: '2', itemUnitId: 'does-not-exist' }],
        { explicitMappingCheck: () => { throw uomError('UOM_REFERENCE_INVALID') } },
      ),
      'UOM_REFERENCE_INVALID',
    )
    // An earlier metadata line must not conceal a later invalid reference.
    expectCode(
      () => validateLegacyRequestLines(
        [
          { itemId: ITEM_UNIT, quantity: '2', unitVersion: 1 },
          { itemId: ITEM_UNIT, quantity: '2', itemUnitId: ITEM_UNIT },
        ],
        { explicitMappingCheck: () => { throw uomError('UOM_REFERENCE_INVALID') } },
      ),
      'UOM_REFERENCE_INVALID',
    )
  })

  it('rejects misplaced version markers in lines', () => {
    expectCode(
      () => parseStructuredLineSelection({ itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT, unitVersion: 1, uomContractVersion: 1 }),
      'UOM_SNAPSHOT_INVALID',
    )
  })
})

describe('US1/US8 FR-092 v1 structured selection', () => {
  it('requires itemUnitId and validates its shape without legacy fallback', () => {
    expectCode(() => parseStructuredLineSelection({ itemId: ITEM_UNIT, unitVersion: 1 }), 'UOM_UNIT_REQUIRED')
    for (const bad of [null, '', '   ', 'abc', 42]) {
      expectCode(
        () => parseStructuredLineSelection({ itemId: ITEM_UNIT, itemUnitId: bad, unitVersion: 1 }),
        'UOM_REFERENCE_INVALID',
      )
    }
    const parsed = parseStructuredLineSelection({ itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT, unitVersion: 3 })
    expect(parsed.itemUnitId).toBe(ITEM_UNIT)
    expect(parsed.unitVersion).toBe(3)
  })

  it('requires a positive integer unitVersion and detects stale revisions', () => {
    for (const bad of [undefined, null, 0, -1, 1.5, '1']) {
      expectCode(
        () => parseStructuredLineSelection({ itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT, unitVersion: bad }),
        'UOM_SNAPSHOT_INVALID',
      )
    }
    assertUnitVersionMatches(3, 3)
    expectCode(() => assertUnitVersionMatches(2, 3), 'UOM_CONFIG_STALE')
    assertUnitVersionMatches(2, 3, { historical: true })
  })

  it('validates optional assertions and refuses null or malformed assertions', () => {
    const authoritative = parseConversionFactor('24')
    expect(assertFactorAssertion(undefined, authoritative)).toBeUndefined()
    expect(assertFactorAssertion(parseConversionFactor('24.000'), authoritative)?.scaled9).toBe(authoritative.scaled9)
    for (const bad of [null, '', 'abc', 24]) {
      expectCode(
        () => parseStructuredLineSelection({ itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT, unitVersion: 1, conversionFactor: bad }),
        'UOM_SNAPSHOT_INVALID',
      )
    }
    expectCode(() => assertFactorAssertion(parseConversionFactor('12'), authoritative), 'UOM_FACTOR_MISMATCH')
    expectCode(
      () => parseStructuredLineSelection({ itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT, unitVersion: 1, baseQuantity: null }),
      'UOM_SNAPSHOT_INVALID',
    )
    const matching = parseStructuredLineSelection({
      itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT, unitVersion: 1, baseQuantity: '48.000',
    })
    expect(assertBaseQuantityAssertion(matching.baseQuantity, BigInt(48000))).toBe(matching.baseQuantity)
    const mismatched = parseStructuredLineSelection({
      itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT, unitVersion: 1, baseQuantity: '47.000',
    })
    expectCode(
      () => assertBaseQuantityAssertion(mismatched.baseQuantity, BigInt(48000)),
      'UOM_BASE_QTY_MISMATCH',
    )
  })
})

describe('US8 FR-015 FR-089 structured snapshots and historical authority', () => {
  const built = () => buildStructuredSnapshot({
    itemId: ITEM_UNIT,
    itemUnitId: ITEM_UNIT,
    unitCode: 'carton',
    baseUnitCode: 'pcs',
    conversionFactor: '24',
    quantityIncrement: '1',
    unitVersion: 3,
    quantity: '1',
    whole: true,
  })

  it('builds a complete snapshot and refuses partial metadata', () => {
    expect(built()).toEqual({
      itemId: ITEM_UNIT,
      itemUnitId: ITEM_UNIT,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      conversionFactor: '24.000000000',
      quantityIncrement: '1.0000',
      unitVersion: 3,
      baseQuantity: '24.000',
    })
    expectCode(() => buildStructuredSnapshot({
      itemId: ITEM_UNIT,
      itemUnitId: ITEM_UNIT,
      unitCode: '',
      baseUnitCode: 'pcs',
      conversionFactor: '24',
      quantityIncrement: '1',
      unitVersion: 3,
      quantity: '1',
    }), 'UOM_SNAPSHOT_INVALID')
    expectCode(() => validateAcceptedSnapshot({ itemUnitId: ITEM_UNIT, unitCode: 'carton' }), 'UOM_SNAPSHOT_INVALID')
  })

  it('validates accepted snapshots internally and refuses forged quantities', () => {
    const snapshot = built()
    expect(validateAcceptedSnapshot(snapshot).baseMills).toBe(BigInt(24000))
    expect(resolveAcceptedBaseQuantity(snapshot, '1').baseMills).toBe(BigInt(24000))
    expectCode(() => resolveAcceptedBaseQuantity(snapshot, '2'), 'UOM_SNAPSHOT_INVALID')
    // Passing the already converted base quantity must not convert it a second time.
    expectCode(() => resolveAcceptedBaseQuantity(snapshot, '24'), 'UOM_SNAPSHOT_INVALID')
    expectCode(
      () => validateAcceptedSnapshot({ ...snapshot, baseQuantity: '24000.000' }, { quantity: '1' }),
      'UOM_SNAPSHOT_INVALID',
    )
    expectCode(() => validateAcceptedSnapshot({ ...snapshot, conversionFactor: '0' }), 'UOM_SNAPSHOT_INVALID')
    // A representable conversion that violates the saved increment is still refused.
    const incrementViolation = { ...snapshot, baseQuantity: '12.000' }
    expectCode(() => validateAcceptedSnapshot(incrementViolation, { quantity: '0.5' }), 'UOM_QTY_INCREMENT')
    expectCode(() => resolveAcceptedBaseQuantity(incrementViolation, '0.5'), 'UOM_QTY_INCREMENT')
  })

  it('builds and validates signed base quantities for returns only when allowed', () => {
    const negative = buildStructuredSnapshot({
      itemId: ITEM_UNIT,
      itemUnitId: ITEM_UNIT,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      conversionFactor: '24',
      quantityIncrement: '1',
      unitVersion: 3,
      quantity: '-2',
      whole: true,
      allowNegative: true,
    })
    expect(negative.baseQuantity).toBe('-48.000')
    expect(validateAcceptedSnapshot(negative, { quantity: '-2' }).baseMills).toBe(BigInt(-48000))
    expect(resolveAcceptedBaseQuantity(negative, '-2').baseMills).toBe(BigInt(-48000))
    expectCode(() => resolveAcceptedBaseQuantity(negative, '2'), 'UOM_SNAPSHOT_INVALID')
    expectCode(() => buildStructuredSnapshot({
      itemId: ITEM_UNIT,
      itemUnitId: ITEM_UNIT,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      conversionFactor: '24',
      quantityIncrement: '1',
      unitVersion: 3,
      quantity: '-2',
      whole: true,
    }), 'UOM_SNAPSHOT_INVALID')
  })

  it('refuses quantities that are not a multiple of the selected increment before conversion', () => {
    const base = {
      itemId: ITEM_UNIT,
      itemUnitId: ITEM_UNIT,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      conversionFactor: '24',
      unitVersion: 3,
    }
    // 0.5 * 24 = 12.000 is representable, but a whole carton cannot take a fractional quantity.
    expectCode(() => buildStructuredSnapshot({
      ...base, quantityIncrement: '1', quantity: '0.5',
    }), 'UOM_QTY_INCREMENT')
    expectCode(() => buildStructuredSnapshot({
      ...base, quantityIncrement: '0.001', quantity: '0.0005',
    }), 'UOM_QTY_INCREMENT')
    expect(buildStructuredSnapshot({
      ...base, quantityIncrement: '0.001', quantity: '1.234', whole: false,
    }).baseQuantity).toBe('29.616')
    expect(buildStructuredSnapshot({
      ...base,
      unitCode: 'g',
      baseUnitCode: 'kg',
      conversionFactor: '0.001',
      quantityIncrement: '0.0010',
      quantity: '100',
      whole: false,
    }).baseQuantity).toBe('0.100')
  })

  it('keeps historical snapshots authoritative after configuration changes', () => {
    const snapshot = built()
    // Current catalogue factor changes to 20; the accepted snapshot stays at 24.
    const currentFactor = parseConversionFactor('20')
    expect(currentFactor.scaled9).not.toBe(parseConversionFactor(snapshot.conversionFactor).scaled9)
    expect(resolveAcceptedBaseQuantity(snapshot, '1').baseMills).toBe(BigInt(24000))
    // The accepted snapshot keeps its own recorded revision; no current setting overrides it.
    expect(validateAcceptedSnapshot({ ...snapshot, unitVersion: 1 }).snapshot.unitVersion).toBe(1)
  })
})

describe('US5 FR-046 held-sale JSON snapshots', () => {
  it('accepts legacy metadata-free holds and complete structured holds', () => {
    expect(parseHeldSaleLine({ itemId: ITEM_UNIT, quantity: '2', unitPrice: '3.000' })).toEqual({ mode: 'legacy' })
    const structured = parseHeldSaleLine({
      itemId: ITEM_UNIT,
      itemUnitId: ITEM_UNIT,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      unitVersion: 1,
      conversionFactor: '24.000000000',
      quantityIncrement: '1.0000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '7.800',
    })
    expect(structured.mode).toBe('structured')
    if (structured.mode === 'structured') expect(structured.baseMills).toBe(BigInt(24000))
  })

  it('refuses partially structured holds and forged stored quantities', () => {
    expectCode(() => parseHeldSaleLine({ itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT }), 'UOM_SNAPSHOT_INVALID')
    expectCode(() => parseHeldSaleLine({
      itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT, unitCode: 'carton', baseUnitCode: 'pcs', unitVersion: 1,
      conversionFactor: '24', quantityIncrement: '1', quantity: '1', baseQuantity: '20.000',
    }), 'UOM_SNAPSHOT_INVALID')
    // Pricing or measurement metadata alone must not silently fall back to legacy semantics.
    // A held line whose saved increment refuses its stored quantity is not restored.
    expectCode(() => parseHeldSaleLine({
      itemId: ITEM_UNIT, itemUnitId: ITEM_UNIT, unitCode: 'carton', baseUnitCode: 'pcs', unitVersion: 1,
      conversionFactor: '24', quantityIncrement: '1.0000', quantity: '0.500', baseQuantity: '12.000',
    }), 'UOM_QTY_INCREMENT')
    expectCode(() => parseHeldSaleLine({ itemId: ITEM_UNIT, pricingBaseAmount: '8.400' }), 'UOM_SNAPSHOT_INVALID')
    expectCode(() => parseHeldSaleLine({ itemId: ITEM_UNIT, measuredQuantity: '0.350' }), 'UOM_SNAPSHOT_INVALID')
    expectCode(() => parseHeldSaleLine({ itemId: ITEM_UNIT, measurementUnitCode: 'kg' }), 'UOM_SNAPSHOT_INVALID')
  })
})
