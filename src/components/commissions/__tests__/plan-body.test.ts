import {
  amountText,
  bpsToPercent,
  buildPlanBody,
  draftFromBody,
  emptyDraft,
  firstDraftError,
  multiplierText,
  percentToBps,
  planDraftEquals,
  sessionsText,
  validatePlanDraft,
  type PlanBodyDraft,
  type TierThresholdKind,
  type WirePlanBody,
} from '@/components/commissions/plan-body'

describe('plan-body conversions and builder', () => {
  describe('percent <-> bps round trip', () => {
    it.each([
      ['12.5', 1250, '12.5'],
      ['0', 0, '0'],
      ['100', 10000, '100'],
      ['12.34', 1234, '12.34'],
      ['12.50', 1250, '12.5'],
      ['0.05', 5, '0.05'],
      [' 7.5 ', 750, '7.5'],
    ])('converts %s -> %i bps -> %s', (input, expectedBps, expectedRoundTrip) => {
      const bps = percentToBps(input)
      expect(bps).toBe(expectedBps)
      expect(bpsToPercent(bps!)).toBe(expectedRoundTrip)
    })

    it.each(['', '  ', '100.01', '150', '-1', 'abc', '12.', '.5', '12.345', '0.005'])(
      'rejects invalid percent %j in percentToBps',
      (invalid) => {
        expect(percentToBps(invalid)).toBeNull()
      },
    )

    it('refuses a percentage with more than two decimals instead of rounding it', () => {
      expect(percentToBps('12.345')).toBeNull()
      expect(percentToBps('12.34')).toBe(1234)
    })
  })

  describe('money 3 decimals (amountText)', () => {
    it.each([
      ['12', '12.000'],
      ['12.5', '12.500'],
      ['12.34', '12.340'],
      ['12.345', '12.345'],
      ['0012.345', '12.345'],
      ['0', '0.000'],
      ['000', '0.000'],
      [' 0.1 ', '0.100'],
    ])('normalizes %s -> %s', (input, expected) => {
      expect(amountText(input)).toBe(expected)
    })

    it.each(['', ' ', '-5', '12.3456', '123456789012', 'abc', '12.', '.5'])(
      'rejects invalid money %j',
      (invalid) => {
        expect(amountText(invalid)).toBeNull()
      },
    )

    it('validates whole session counts', () => {
      expect(sessionsText('5')).toBe(5)
      expect(sessionsText(' 0 ')).toBe(0)
      expect(sessionsText('1.5')).toBeNull()
      expect(sessionsText('-1')).toBeNull()
      expect(sessionsText('')).toBeNull()
    })
  })

  describe('buildPlanBody and draftFromBody', () => {
    function assertNoDisallowedEngineFeatures(body: WirePlanBody, allowSalaryMultiple = false) {
      expect(body.package_sale).toEqual({ enabled: false })
      if (!allowSalaryMultiple) {
        for (const step of body.tiers.steps ?? []) {
          expect(step.from.kind).not.toBe('SALARY_MULTIPLE')
        }
        expect(JSON.stringify(body)).not.toContain('SALARY_MULTIPLE')
      }
    }

    it('builds PER_ITEM_PCT with bps and round-trips through draftFromBody', () => {
      const draft: PlanBodyDraft = {
        ...emptyDraft(),
        kind: 'PER_ITEM_PCT',
        percent: '12.5',
      }
      const body = buildPlanBody(draft)

      expect(body).toEqual({
        base: { enabled: true, calc: { kind: 'PCT', bps: 1250 } },
        tiers: { enabled: false },
        package_sale: { enabled: false },
        commissionableLines: 'services',
      })
      assertNoDisallowedEngineFeatures(body)

      const restored = draftFromBody(body)
      expect(restored.kind).toBe('PER_ITEM_PCT')
      expect(restored.percent).toBe('12.5')
    })

    it('builds REVENUE_PCT as WHOLE tiers starting at 0.000 and round-trips', () => {
      const draft: PlanBodyDraft = {
        ...emptyDraft(),
        kind: 'REVENUE_PCT',
        percent: '8.25',
      }
      const body = buildPlanBody(draft)

      expect(body).toEqual({
        base: { enabled: false },
        tiers: {
          enabled: true,
          mode: 'WHOLE',
          accumulator: 'AMOUNT',
          steps: [{ from: { kind: 'AMOUNT', value: '0.000' }, calc: { kind: 'PCT', bps: 825 } }],
        },
        package_sale: { enabled: false },
        commissionableLines: 'services',
      })
      assertNoDisallowedEngineFeatures(body)

      const restored = draftFromBody(body)
      expect(restored.kind).toBe('REVENUE_PCT')
      expect(restored.percent).toBe('8.25')
    })

    it('builds FIXED with 3-decimal amount and round-trips', () => {
      const draft: PlanBodyDraft = {
        ...emptyDraft(),
        kind: 'FIXED',
        amount: '3.5',
      }
      const body = buildPlanBody(draft)

      expect(body).toEqual({
        base: { enabled: true, calc: { kind: 'FIXED', amount: '3.500' } },
        tiers: { enabled: false },
        package_sale: { enabled: false },
        commissionableLines: 'services',
      })
      assertNoDisallowedEngineFeatures(body)

      const restored = draftFromBody(body)
      expect(restored.kind).toBe('FIXED')
      expect(restored.amount).toBe('3.500')
    })

    it('builds MARGINAL TIERED bands in order for AMOUNT accumulator and preserves keptBase', () => {
      const draft: PlanBodyDraft = {
        kind: 'TIERED',
        percent: '0',
        amount: '0',
        accumulator: 'AMOUNT',
        commissionableLines: 'services',
        bands: [
          { from: '0', calcKind: 'PCT', value: '5' },
          { from: '500.5', calcKind: 'PCT', value: '12.5' },
          { from: '1000', calcKind: 'FIXED', value: '25.25' },
        ],
        keptBase: {
          kind: 'TIERED',
          component: { enabled: true, calc: { kind: 'PCT', bps: 200 } },
        },
      }
      const body = buildPlanBody(draft)

      expect(body).toEqual({
        base: { enabled: true, calc: { kind: 'PCT', bps: 200 } },
        tiers: {
          enabled: true,
          mode: 'MARGINAL',
          accumulator: 'AMOUNT',
          steps: [
            { from: { kind: 'AMOUNT', value: '0.000' }, calc: { kind: 'PCT', bps: 500 } },
            { from: { kind: 'AMOUNT', value: '500.500' }, calc: { kind: 'PCT', bps: 1250 } },
            { from: { kind: 'AMOUNT', value: '1000.000' }, calc: { kind: 'FIXED', amount: '25.250' } },
          ],
        },
        package_sale: { enabled: false },
        commissionableLines: 'services',
      })
      assertNoDisallowedEngineFeatures(body)

      const restored = draftFromBody(body)
      expect(restored.kind).toBe('TIERED')
      expect(restored.accumulator).toBe('AMOUNT')
      expect(restored.keptBase).toEqual({
        kind: 'TIERED',
        component: { enabled: true, calc: { kind: 'PCT', bps: 200 } },
      })
      expect(restored.bands).toEqual([
        { from: '0.000', calcKind: 'PCT', value: '5' },
        { from: '500.500', calcKind: 'PCT', value: '12.5' },
        { from: '1000.000', calcKind: 'FIXED', value: '25.250' },
      ])
    })

    it('builds MARGINAL TIERED bands in order for SESSIONS accumulator', () => {
      const draft: PlanBodyDraft = {
        kind: 'TIERED',
        percent: '0',
        amount: '0',
        accumulator: 'SESSIONS',
        commissionableLines: 'services',
        bands: [
          { from: '1', calcKind: 'PCT', value: '10' },
          { from: '10', calcKind: 'FIXED', value: '2.5' },
        ],
      }
      const body = buildPlanBody(draft)

      expect(body.tiers).toEqual({
        enabled: true,
        mode: 'MARGINAL',
        accumulator: 'SESSIONS',
        steps: [
          { from: { kind: 'SESSIONS', value: 1 }, calc: { kind: 'PCT', bps: 1000 } },
          { from: { kind: 'SESSIONS', value: 10 }, calc: { kind: 'FIXED', amount: '2.500' } },
        ],
      })
      assertNoDisallowedEngineFeatures(body)
    })
  })

  describe('a change of the kind of the rule drops the kept base', () => {
    const perItemBody: WirePlanBody = {
      base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
      tiers: { enabled: false },
      package_sale: { enabled: false },
    }

    const compositeBody: WirePlanBody = {
      base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
      tiers: {
        enabled: true,
        mode: 'MARGINAL',
        accumulator: 'AMOUNT',
        steps: [
          { from: { kind: 'AMOUNT', value: '500.000' }, calc: { kind: 'PCT', bps: 2000 } },
        ],
      },
      package_sale: { enabled: false },
    }

    it('drops the base of a PER_ITEM_PCT rule when the rule becomes REVENUE_PCT', () => {
      const draft = draftFromBody(perItemBody)
      expect(draft.kind).toBe('PER_ITEM_PCT')
      expect(draft.percent).toBe('10')
      expect(draft.keptBase).toBeUndefined()

      const changed: PlanBodyDraft = { ...draft, kind: 'REVENUE_PCT', percent: '20' }
      const body = buildPlanBody(changed)

      // The base of the old rule is not submitted with the new one: the plan
      // pays 20% and not 30%.
      expect(body.base).toEqual({ enabled: false })
      expect(body.tiers).toEqual({
        enabled: true,
        mode: 'WHOLE',
        accumulator: 'AMOUNT',
        steps: [{ from: { kind: 'AMOUNT', value: '0.000' }, calc: { kind: 'PCT', bps: 2000 } }],
      })
    })

    it('drops the base of a PER_ITEM_PCT rule when the rule becomes TIERED', () => {
      const draft = draftFromBody(perItemBody)

      const changed: PlanBodyDraft = {
        ...draft,
        kind: 'TIERED',
        bands: [{ from: '0', calcKind: 'PCT', value: '5' }],
      }
      const body = buildPlanBody(changed)

      expect(body.base).toEqual({ enabled: false })
      expect(body.tiers.enabled).toBe(true)
      expect(body.tiers.mode).toBe('MARGINAL')
      expect(body.tiers.steps).toEqual([
        { from: { kind: 'AMOUNT', value: '0.000' }, calc: { kind: 'PCT', bps: 500 } },
      ])
    })

    it('keeps the base of a composite plan whose kind did not change', () => {
      const draft = draftFromBody(compositeBody)
      expect(draft.kind).toBe('TIERED')
      expect(draft.keptBase).toEqual({
        kind: 'TIERED',
        component: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
      })

      const body = buildPlanBody(draft)

      expect(body.base).toEqual({ enabled: true, calc: { kind: 'PCT', bps: 1000 } })
      expect(body.tiers.enabled).toBe(true)
    })

    it('drops the base of a composite plan when its kind changes', () => {
      const draft = draftFromBody(compositeBody)

      const changed: PlanBodyDraft = { ...draft, kind: 'REVENUE_PCT', percent: '20' }
      const body = buildPlanBody(changed)

      expect(body.base).toEqual({ enabled: false })
      expect(body.tiers.mode).toBe('WHOLE')
    })
  })

  describe('validatePlanDraft', () => {
    it('accepts valid drafts for all rule kinds', () => {
      expect(validatePlanDraft({ ...emptyDraft(), kind: 'PER_ITEM_PCT', percent: '12.5' })).toEqual({})
      expect(validatePlanDraft({ ...emptyDraft(), kind: 'REVENUE_PCT', percent: '100' })).toEqual({})
      expect(validatePlanDraft({ ...emptyDraft(), kind: 'FIXED', amount: '10.250' })).toEqual({})
      expect(
        validatePlanDraft({
          ...emptyDraft(),
          kind: 'TIERED',
          accumulator: 'AMOUNT',
          bands: [
            { from: '0', calcKind: 'PCT', value: '5' },
            { from: '100', calcKind: 'FIXED', value: '2.5' },
          ],
        }),
      ).toEqual({})
    })

    it('rejects percent > 100, >2 decimals, empty, or invalid', () => {
      expect(validatePlanDraft({ ...emptyDraft(), percent: '100.01' })).toEqual({
        percent: 'percentRange',
      })
      expect(validatePlanDraft({ ...emptyDraft(), kind: 'REVENUE_PCT', percent: '120' })).toEqual({
        percent: 'percentRange',
      })
      expect(validatePlanDraft({ ...emptyDraft(), percent: '12.345' })).toEqual({
        percent: 'percentPrecision',
      })
      expect(validatePlanDraft({ ...emptyDraft(), percent: '  ' })).toEqual({
        percent: 'percentRequired',
      })
      expect(validatePlanDraft({ ...emptyDraft(), percent: '-5' })).toEqual({
        percent: 'percentInvalid',
      })
    })

    it('rejects invalid fixed amounts', () => {
      expect(validatePlanDraft({ ...emptyDraft(), kind: 'FIXED', amount: '' })).toEqual({
        amount: 'amountRequired',
      })
      expect(validatePlanDraft({ ...emptyDraft(), kind: 'FIXED', amount: '1.2345' })).toEqual({
        amount: 'amountPrecision',
      })
      expect(validatePlanDraft({ ...emptyDraft(), kind: 'FIXED', amount: '-1' })).toEqual({
        amount: 'amountInvalid',
      })
    })

    it('rejects empty tiers and non-ascending bands', () => {
      const emptyTiers = validatePlanDraft({
        ...emptyDraft(),
        kind: 'TIERED',
        bands: [],
      })
      expect(emptyTiers).toEqual({ bands: 'bandsRequired' })
      expect(firstDraftError(emptyTiers)).toBe('bandsRequired')

      const equalBands = validatePlanDraft({
        ...emptyDraft(),
        kind: 'TIERED',
        accumulator: 'AMOUNT',
        bands: [
          { from: '100', calcKind: 'PCT', value: '5' },
          { from: '100.000', calcKind: 'PCT', value: '10' },
        ],
      })
      expect(equalBands).toEqual({ bands: 'bandsAscending' })

      const descendingBands = validatePlanDraft({
        ...emptyDraft(),
        kind: 'TIERED',
        accumulator: 'AMOUNT',
        bands: [
          { from: '500', calcKind: 'PCT', value: '5' },
          { from: '200', calcKind: 'PCT', value: '10' },
        ],
      })
      expect(descendingBands).toEqual({ bands: 'bandsAscending' })
    })

    it('rejects invalid band bounds and band rates', () => {
      expect(
        validatePlanDraft({
          ...emptyDraft(),
          kind: 'TIERED',
          accumulator: 'SESSIONS',
          bands: [{ from: '1.5', calcKind: 'PCT', value: '5' }],
        }),
      ).toEqual({ bands: 'bandBoundSessions' })

      expect(
        validatePlanDraft({
          ...emptyDraft(),
          kind: 'TIERED',
          accumulator: 'AMOUNT',
          bands: [{ from: '0', calcKind: 'PCT', value: '101' }],
        }),
      ).toEqual({ bands: 'percentRange' })

      expect(
        validatePlanDraft({
          ...emptyDraft(),
          kind: 'TIERED',
          accumulator: 'AMOUNT',
          bands: [{ from: '0', calcKind: 'FIXED', value: '1.2345' }],
        }),
      ).toEqual({ bands: 'amountPrecision' })
    })
  })

  describe('salary multiple thresholds (Q3/D5)', () => {
    function assertNoDisallowedEngineFeatures(body: WirePlanBody, allowSalaryMultiple = false) {
      expect(body.package_sale).toEqual({ enabled: false })
      if (!allowSalaryMultiple) {
        for (const step of body.tiers.steps ?? []) {
          expect(step.from.kind).not.toBe('SALARY_MULTIPLE')
        }
        expect(JSON.stringify(body)).not.toContain('SALARY_MULTIPLE')
      }
    }

    it.each([
      ['2', '2.00'],
      ['1.5', '1.50'],
      ['002.05', '2.05'],
      ['0.01', '0.01'],
      [' 3.25 ', '3.25'],
    ])('normalizes valid salary multiple %s -> %s', (input, expected) => {
      expect(multiplierText(input)).toBe(expected)
    })

    it.each(['', ' ', '0', '0.00', '-1', '1.234', '1234567890', 'abc', '2.', '.5'])(
      'rejects invalid salary multiple %j',
      (invalid) => {
        expect(multiplierText(invalid)).toBeNull()
      },
    )

    it('builds SALARY_MULTIPLE bands and round-trips through draftFromBody', () => {
      const thresholdKind: TierThresholdKind = 'SALARY_MULTIPLE'
      const draft: PlanBodyDraft = {
        ...emptyDraft(),
        kind: 'TIERED',
        accumulator: 'AMOUNT',
        thresholdKind,
        bands: [
          { from: '1.5', calcKind: 'PCT', value: '10' },
          { from: '3', calcKind: 'FIXED', value: '20.5' },
        ],
      }
      const body = buildPlanBody(draft)

      expect(body).toEqual({
        base: { enabled: false },
        tiers: {
          enabled: true,
          mode: 'MARGINAL',
          accumulator: 'AMOUNT',
          steps: [
            { from: { kind: 'SALARY_MULTIPLE', value: '1.50' }, calc: { kind: 'PCT', bps: 1000 } },
            { from: { kind: 'SALARY_MULTIPLE', value: '3.00' }, calc: { kind: 'FIXED', amount: '20.500' } },
          ],
        },
        package_sale: { enabled: false },
        commissionableLines: 'services',
      })
      assertNoDisallowedEngineFeatures(body, true)

      const restored = draftFromBody(body)
      expect(restored.kind).toBe('TIERED')
      expect(restored.accumulator).toBe('AMOUNT')
      expect(restored.thresholdKind).toBe('SALARY_MULTIPLE')
      expect(restored.bands).toEqual([
        { from: '1.50', calcKind: 'PCT', value: '10' },
        { from: '3.00', calcKind: 'FIXED', value: '20.500' },
      ])
    })

    it('detects thresholdKind changes in planDraftEquals', () => {
      const base: PlanBodyDraft = {
        ...emptyDraft(),
        kind: 'TIERED',
        accumulator: 'AMOUNT',
        bands: [{ from: '2.00', calcKind: 'PCT', value: '10' }],
      }
      expect(planDraftEquals(base, { ...base, thresholdKind: 'AMOUNT' })).toBe(true)
      expect(planDraftEquals(base, { ...base, thresholdKind: 'SALARY_MULTIPLE' })).toBe(false)
      expect(
        planDraftEquals(
          { ...base, thresholdKind: 'AMOUNT' },
          { ...base, thresholdKind: 'SALARY_MULTIPLE' },
        ),
      ).toBe(false)
    })

    it('validates SALARY_MULTIPLE bounds for positivity, precision, and ascending order', () => {
      const base: PlanBodyDraft = {
        ...emptyDraft(),
        kind: 'TIERED',
        accumulator: 'AMOUNT',
        thresholdKind: 'SALARY_MULTIPLE',
      }

      expect(
        validatePlanDraft({ ...base, bands: [{ from: '0', calcKind: 'PCT', value: '10' }] }),
      ).toEqual({ bands: 'bandBoundMultiplePositive' })
      expect(
        validatePlanDraft({ ...base, bands: [{ from: '0.00', calcKind: 'PCT', value: '10' }] }),
      ).toEqual({ bands: 'bandBoundMultiplePositive' })
      expect(
        validatePlanDraft({ ...base, bands: [{ from: '1.234', calcKind: 'PCT', value: '10' }] }),
      ).toEqual({ bands: 'bandBoundMultiplePrecision' })
      expect(
        validatePlanDraft({ ...base, bands: [{ from: '-1', calcKind: 'PCT', value: '10' }] }),
      ).toEqual({ bands: 'bandBoundMultiplePositive' })
      expect(
        validatePlanDraft({ ...base, bands: [{ from: '-1.50', calcKind: 'PCT', value: '10' }] }),
      ).toEqual({ bands: 'bandBoundMultiplePositive' })
      expect(
        validatePlanDraft({
          ...base,
          bands: [
            { from: '2.00', calcKind: 'PCT', value: '10' },
            { from: '2.00', calcKind: 'PCT', value: '15' },
          ],
        }),
      ).toEqual({ bands: 'bandsAscending' })
      expect(
        validatePlanDraft({
          ...base,
          bands: [
            { from: '2.00', calcKind: 'PCT', value: '10' },
            { from: '1.99', calcKind: 'PCT', value: '15' },
          ],
        }),
      ).toEqual({ bands: 'bandsAscending' })
      expect(
        validatePlanDraft({
          ...base,
          bands: [
            { from: '1.5', calcKind: 'PCT', value: '10' },
            { from: '3', calcKind: 'PCT', value: '15' },
          ],
        }),
      ).toEqual({})
    })

    it('never emits SALARY_MULTIPLE for REVENUE_PCT (WHOLE) or SESSIONS drafts', () => {
      const revenueBody = buildPlanBody({
        ...emptyDraft(),
        kind: 'REVENUE_PCT',
        percent: '10',
        thresholdKind: 'SALARY_MULTIPLE',
      })
      assertNoDisallowedEngineFeatures(revenueBody)

      const sessionsBody = buildPlanBody({
        ...emptyDraft(),
        kind: 'TIERED',
        accumulator: 'SESSIONS',
        thresholdKind: 'SALARY_MULTIPLE',
        bands: [{ from: '2', calcKind: 'PCT', value: '10' }],
      })
      assertNoDisallowedEngineFeatures(sessionsBody)
    })
  })
})
