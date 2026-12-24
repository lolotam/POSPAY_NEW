/** @jest-environment node */
import {
  createRealDeviceTimingTemplate,
  evaluateRealDeviceTimingCohort,
  REAL_DEVICE_012_MIN_TRIALS,
  validateRealDeviceTimingEvidence,
  type RealDeviceTimingCohort,
  type RealDeviceTimingEvidence,
} from '../real-device-timing-evidence'

const VALID_SHA = 'a'.repeat(40)

function makeCohort(overrides: Record<string, unknown> = {}): RealDeviceTimingCohort {
  return {
    action: 'clock_in',
    deviceFamily: 'iphone_safari',
    os: 'iOS 18.2',
    browser: 'Safari 18.2',
    buildSha: VALID_SHA,
    emulated: false,
    clockStandard: '011-SC-001',
    eligibleDenominator: 20,
    successCount: 20,
    durationsMs: Array.from({ length: 20 }, (_, i) => 2000 + i * 100),
    nativeFallback: {
      mode: 'native',
      fallbackLoadedOnNativeSuccess: false,
      deferredDecoderLoaded: false,
      succeeded: true,
    },
    ...overrides,
  } as RealDeviceTimingCohort
}

function makeValidEvidence(): RealDeviceTimingEvidence {
  return {
    buildSha: VALID_SHA,
    cohorts: [
      makeCohort({ action: 'clock_in', deviceFamily: 'iphone_safari', clockStandard: '011-SC-001' }),
      makeCohort({ action: 'clock_out', deviceFamily: 'iphone_safari', clockStandard: '011-SC-001' }),
      makeCohort({
        action: 'clock_in',
        deviceFamily: 'android',
        os: 'Android 15',
        browser: 'Chrome 131',
        clockStandard: '011-SC-001',
        nativeFallback: {
          mode: 'fallback',
          fallbackLoadedOnNativeSuccess: false,
          deferredDecoderLoaded: true,
          succeeded: true,
        },
      }),
      makeCohort({
        action: 'clock_out',
        deviceFamily: 'android',
        os: 'Android 15',
        browser: 'Chrome 131',
        clockStandard: '011-SC-001',
      }),
      makeCohort({ action: 'clock_in', deviceFamily: 'iphone_safari', clockStandard: '012-SC-001' }),
      makeCohort({ action: 'clock_out', deviceFamily: 'iphone_safari', clockStandard: '012-SC-001' }),
      makeCohort({
        action: 'clock_in',
        deviceFamily: 'android',
        os: 'Android 15',
        browser: 'Chrome 131',
        clockStandard: '012-SC-001',
      }),
      makeCohort({
        action: 'clock_out',
        deviceFamily: 'android',
        os: 'Android 15',
        browser: 'Chrome 131',
        clockStandard: '012-SC-001',
      }),
    ],
  }
}

const FORBIDDEN_KEYS = [
  'email',
  'phone',
  'latitude',
  'longitude',
  'lat',
  'lng',
  'gps',
  'photo',
  'imageData',
  'token',
  'cookie',
  'ipAddress',
] as const

describe('real-device-timing-evidence (T099)', () => {
  it('validates per-action, per-device-family evidence with separate 011 SC-001, 012 SC-001, and 011 SC-013 observations', () => {
    const result = validateRealDeviceTimingEvidence(makeValidEvidence())
    expect(result).toEqual({ ok: true, errors: [] })
  })

  it('evaluates individual trials against 10,000 ms and requires >= 95% qualifying share for 011 SC-001', () => {
    const passing = evaluateRealDeviceTimingCohort(
      makeCohort({
        eligibleDenominator: 20,
        successCount: 20,
        durationsMs: [...Array.from({ length: 19 }, () => 10_000), 10_001],
      }),
    )
    expect(passing.thresholdMs).toBe(10_000)
    expect(passing.withinThresholdCount).toBe(19)
    expect(passing.qualifyingShare).toBeCloseTo(0.95, 5)
    expect(passing.passed).toBe(true)
    expect(passing.trials[18]).toEqual({ durationMs: 10_000, passed: true })
    expect(passing.trials[19]).toEqual({ durationMs: 10_001, passed: false })

    const failing = evaluateRealDeviceTimingCohort(
      makeCohort({
        eligibleDenominator: 20,
        successCount: 20,
        durationsMs: [...Array.from({ length: 18 }, () => 4000), 10_001, 12_000],
      }),
    )
    expect(failing.withinThresholdCount).toBe(18)
    expect(failing.qualifyingShare).toBeCloseTo(0.9, 5)
    expect(failing.passed).toBe(false)
  })

  it('evaluates 012-SC-001 against 15,000 ms and rejects missing 012-SC-001 clock_out', () => {
    const passing = evaluateRealDeviceTimingCohort(
      makeCohort({
        clockStandard: '012-SC-001',
        eligibleDenominator: 20,
        successCount: 20,
        durationsMs: [...Array.from({ length: 18 }, () => 14_500), 15_000, 15_001],
      }),
    )
    expect(passing.thresholdMs).toBe(15_000)
    expect(passing.withinThresholdCount).toBe(19)
    expect(passing.qualifyingShare).toBeCloseTo(0.95, 5)
    expect(passing.passed).toBe(true)
    expect(passing.trials[0]).toEqual({ durationMs: 14_500, passed: true })
    expect(passing.trials[18]).toEqual({ durationMs: 15_000, passed: true })
    expect(passing.trials[19]).toEqual({ durationMs: 15_001, passed: false })

    for (const family of ['iphone_safari', 'android'] as const) {
      const missingClockOut = makeValidEvidence()
      missingClockOut.cohorts = missingClockOut.cohorts.filter(
        c => !(c.clockStandard === '012-SC-001' && c.deviceFamily === family && c.action === 'clock_out'),
      )
      expect(validateRealDeviceTimingEvidence(missingClockOut).ok).toBe(false)
    }
  })

  it('requires at least 20 eligible trials for 012-SC-001 cohorts (Codex Bot P2)', () => {
    expect(REAL_DEVICE_012_MIN_TRIALS).toBe(20)

    for (const count of [1, 19] as const) {
      const evaluation = evaluateRealDeviceTimingCohort(
        makeCohort({
          clockStandard: '012-SC-001',
          eligibleDenominator: count,
          successCount: count,
          durationsMs: Array.from({ length: count }, () => 4_000),
        }),
      )
      expect(evaluation.thresholdMs).toBe(15_000)
      expect(evaluation.withinThresholdCount).toBe(count)
      expect(evaluation.qualifyingShare).toBe(1)
      expect(evaluation.passed).toBe(false)
    }

    const passing = evaluateRealDeviceTimingCohort(
      makeCohort({
        clockStandard: '012-SC-001',
        eligibleDenominator: 20,
        successCount: 20,
        durationsMs: [...Array.from({ length: 19 }, () => 15_000), 15_001],
      }),
    )
    expect(passing.withinThresholdCount).toBe(19)
    expect(passing.qualifyingShare).toBeCloseTo(0.95, 5)
    expect(passing.passed).toBe(true)

    for (const count of [1, 19] as const) {
      const evidence = makeValidEvidence()
      const targetIndex = evidence.cohorts.findIndex(c => c.clockStandard === '012-SC-001')
      evidence.cohorts[targetIndex] = makeCohort({
        ...evidence.cohorts[targetIndex],
        eligibleDenominator: count,
        successCount: count,
        durationsMs: Array.from({ length: count }, () => 4_000),
      })
      const result = validateRealDeviceTimingEvidence(evidence)
      expect(result.ok).toBe(false)
      const joined = result.errors.join(' ')
      expect(joined).toContain('20')
      expect(joined).toContain('012-SC-001')
      expect(joined).not.toContain('below 95%')
    }
  })

  it('rejects invalid 011-SC-013 native/fallback observations and missing mode coverage', () => {
    const missingNativeFallback = makeValidEvidence()
    missingNativeFallback.cohorts[0] = {
      ...missingNativeFallback.cohorts[0],
      nativeFallback: undefined,
    } as unknown as ReturnType<typeof makeCohort>
    expect(validateRealDeviceTimingEvidence(missingNativeFallback).ok).toBe(false)

    const fallbackLoadedOnNative = makeValidEvidence()
    fallbackLoadedOnNative.cohorts[0] = makeCohort({
      nativeFallback: {
        mode: 'native',
        fallbackLoadedOnNativeSuccess: true,
        deferredDecoderLoaded: false,
        succeeded: true,
      },
    })
    expect(validateRealDeviceTimingEvidence(fallbackLoadedOnNative).ok).toBe(false)

    const deferredOnNative = makeValidEvidence()
    deferredOnNative.cohorts[0] = makeCohort({
      nativeFallback: {
        mode: 'native',
        fallbackLoadedOnNativeSuccess: false,
        deferredDecoderLoaded: true,
        succeeded: true,
      },
    })
    expect(validateRealDeviceTimingEvidence(deferredOnNative).ok).toBe(false)

    const deferredMissingOnFallback = makeValidEvidence()
    deferredMissingOnFallback.cohorts[2] = makeCohort({
      action: 'clock_in',
      deviceFamily: 'android',
      os: 'Android 15',
      browser: 'Chrome 131',
      clockStandard: '011-SC-001',
      nativeFallback: {
        mode: 'fallback',
        fallbackLoadedOnNativeSuccess: false,
        deferredDecoderLoaded: false,
        succeeded: true,
      },
    })
    expect(validateRealDeviceTimingEvidence(deferredMissingOnFallback).ok).toBe(false)

    const nativeOnly = makeValidEvidence()
    nativeOnly.cohorts = nativeOnly.cohorts.map(c => ({
      ...c,
      nativeFallback: {
        mode: 'native' as const,
        fallbackLoadedOnNativeSuccess: false,
        deferredDecoderLoaded: false,
        succeeded: true,
      },
    }))
    expect(validateRealDeviceTimingEvidence(nativeOnly).ok).toBe(false)

    const fallbackOnly = makeValidEvidence()
    fallbackOnly.cohorts = fallbackOnly.cohorts.map(c => ({
      ...c,
      nativeFallback: {
        mode: 'fallback' as const,
        fallbackLoadedOnNativeSuccess: false,
        deferredDecoderLoaded: true,
        succeeded: true,
      },
    }))
    expect(validateRealDeviceTimingEvidence(fallbackOnly).ok).toBe(false)
  })

  it('rejects missing or empty iphone_safari or android cohorts', () => {
    const missingAndroid = makeValidEvidence()
    missingAndroid.cohorts = missingAndroid.cohorts.filter(c => c.deviceFamily !== 'android')
    expect(validateRealDeviceTimingEvidence(missingAndroid).ok).toBe(false)

    const missingIphone = makeValidEvidence()
    missingIphone.cohorts = missingIphone.cohorts.filter(c => c.deviceFamily !== 'iphone_safari')
    expect(validateRealDeviceTimingEvidence(missingIphone).ok).toBe(false)

    const emptyDurations = makeValidEvidence()
    emptyDurations.cohorts[0] = makeCohort({
      eligibleDenominator: 20,
      successCount: 20,
      durationsMs: [],
    })
    expect(validateRealDeviceTimingEvidence(emptyDurations).ok).toBe(false)
  })

  it('rejects pooled-average-only entries without individual durationsMs', () => {
    const pooled = makeValidEvidence()
    pooled.cohorts[0] = {
      ...makeCohort(),
      durationsMs: undefined as unknown as number[],
      averageMs: 3200,
    } as ReturnType<typeof makeCohort>
    expect(validateRealDeviceTimingEvidence(pooled).ok).toBe(false)
  })

  it('rejects cohorts with qualifying share below 95%', () => {
    const evidence = makeValidEvidence()
    evidence.cohorts[0] = makeCohort({
      eligibleDenominator: 20,
      successCount: 20,
      durationsMs: [...Array.from({ length: 18 }, () => 3000), 10_001, 11_000],
    })
    const result = validateRealDeviceTimingEvidence(evidence)
    expect(result.ok).toBe(false)
    expect(result.errors.length).toBeGreaterThan(0)
  })

  it('rejects emulated markers and invalid buildSha values', () => {
    const emulated = makeValidEvidence()
    emulated.cohorts[0] = makeCohort({ emulated: true })
    expect(validateRealDeviceTimingEvidence(emulated).ok).toBe(false)

    for (const badSha of ['abc', 'z'.repeat(40), 'a'.repeat(39), '']) {
      const badEvidence = makeValidEvidence()
      badEvidence.buildSha = badSha
      badEvidence.cohorts = badEvidence.cohorts.map(c => ({ ...c, buildSha: badSha }))
      expect(validateRealDeviceTimingEvidence(badEvidence).ok).toBe(false)
    }
  })

  it.each(FORBIDDEN_KEYS)('rejects forbidden personal or sensor key "%s"', key => {
    const evidence = makeValidEvidence()
    const contaminated = {
      ...evidence,
      cohorts: evidence.cohorts.map((cohort, index) =>
        index === 0 ? { ...cohort, [key]: 'redacted-test-value' } : cohort,
      ),
    }
    const result = validateRealDeviceTimingEvidence(contaminated)
    expect(result.ok).toBe(false)
    expect(result.errors.join(' ')).toMatch(new RegExp(key, 'i'))
  })

  it('creates a clean sanitized skeleton template ready for T100 (OQ-10)', () => {
    const template = createRealDeviceTimingTemplate(VALID_SHA)
    expect(template.buildSha).toBe(VALID_SHA)
    const families = new Set(template.cohorts.map((c: { deviceFamily: string }) => c.deviceFamily))
    const actions = new Set(template.cohorts.map((c: { action: string }) => c.action))
    const standards = new Set(template.cohorts.map((c: { clockStandard: string }) => c.clockStandard))
    expect(families.has('iphone_safari')).toBe(true)
    expect(families.has('android')).toBe(true)
    expect(actions.has('clock_in')).toBe(true)
    expect(actions.has('clock_out')).toBe(true)
    expect(standards.has('011-SC-001')).toBe(true)
    expect(standards.has('012-SC-001')).toBe(true)
    const serialized = JSON.stringify(template)
    for (const key of FORBIDDEN_KEYS) {
      expect(serialized).not.toContain(`"${key}"`)
    }
    for (const cohort of template.cohorts) {
      expect(cohort.emulated).toBe(false)
      expect(cohort.durationsMs).toEqual([])
      expect(cohort.nativeFallback).toBeDefined()
    }
    // An unfilled template must fail final evidence validation until real trials are recorded.
    expect(validateRealDeviceTimingEvidence(template).ok).toBe(false)
  })
})
