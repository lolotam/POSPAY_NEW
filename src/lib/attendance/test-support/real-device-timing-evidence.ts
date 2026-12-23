export const REAL_DEVICE_TIMING_THRESHOLD_MS = 10_000
export const REAL_DEVICE_012_TIMING_THRESHOLD_MS = 15_000
export const REAL_DEVICE_012_MIN_TRIALS = 20
export const REAL_DEVICE_TIMING_MIN_QUALIFYING_SHARE = 0.95
export const REAL_DEVICE_TIMING_STANDARDS = ['011-SC-001', '012-SC-001', '011-SC-013'] as const
export const REAL_DEVICE_FAMILIES = ['iphone_safari', 'android'] as const
export const REAL_DEVICE_ACTIONS = ['clock_in', 'clock_out'] as const

export type RealDeviceFamily = (typeof REAL_DEVICE_FAMILIES)[number]
export type RealDeviceAction = (typeof REAL_DEVICE_ACTIONS)[number]
export type RealDeviceClockStandard = (typeof REAL_DEVICE_TIMING_STANDARDS)[number]

export type NativeFallbackObservation = {
  mode: 'native' | 'fallback'
  fallbackLoadedOnNativeSuccess: boolean
  deferredDecoderLoaded: boolean
  succeeded: boolean
}

export type RealDeviceTimingCohort = {
  action: RealDeviceAction
  deviceFamily: RealDeviceFamily
  os: string
  browser: string
  buildSha: string
  emulated: false
  clockStandard: RealDeviceClockStandard
  eligibleDenominator: number
  successCount: number
  durationsMs: number[]
  nativeFallback: NativeFallbackObservation
}

export type RealDeviceTimingEvidence = {
  buildSha: string
  cohorts: RealDeviceTimingCohort[]
}

export type RealDeviceTimingTrial = {
  durationMs: number
  passed: boolean
}

export type RealDeviceTimingEvaluation = {
  thresholdMs: number
  withinThresholdCount: number
  qualifyingShare: number
  passed: boolean
  trials: RealDeviceTimingTrial[]
}

const BUILD_SHA_PATTERN = /^[0-9a-f]{40}$/
const FORBIDDEN_KEYS = new Set([
  'email', 'phone', 'latitude', 'longitude', 'lat', 'lng', 'gps', 'photo',
  'imageData', 'token', 'cookie', 'ipAddress',
].map(key => key.toLowerCase()))

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function createRealDeviceTimingTemplate(buildSha: string): RealDeviceTimingEvidence {
  const cohorts: RealDeviceTimingCohort[] = []
  const standards: RealDeviceClockStandard[] = ['011-SC-001', '012-SC-001']
  for (const clockStandard of standards) {
    for (const action of REAL_DEVICE_ACTIONS) {
      for (const deviceFamily of REAL_DEVICE_FAMILIES) {
        cohorts.push({
          action,
          deviceFamily,
          os: '',
          browser: '',
          buildSha,
          emulated: false,
          clockStandard,
          eligibleDenominator: 0,
          successCount: 0,
          durationsMs: [],
          nativeFallback: {
            mode: 'native',
            fallbackLoadedOnNativeSuccess: false,
            deferredDecoderLoaded: false,
            succeeded: false,
          },
        })
      }
    }
  }
  return { buildSha, cohorts }
}

export type RealDeviceTimingCohortInput = {
  durationsMs?: unknown
  eligibleDenominator?: unknown
  clockStandard?: unknown
}

export function evaluateRealDeviceTimingCohort(cohort: RealDeviceTimingCohortInput): RealDeviceTimingEvaluation {
  const thresholdMs = cohort.clockStandard === '012-SC-001'
    ? REAL_DEVICE_012_TIMING_THRESHOLD_MS : REAL_DEVICE_TIMING_THRESHOLD_MS
  const durations: unknown[] = Array.isArray(cohort.durationsMs) ? cohort.durationsMs : []
  const trials: RealDeviceTimingTrial[] = durations.map(durationMs => ({
    durationMs: typeof durationMs === 'number' ? durationMs : Number.NaN,
    passed: typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0
      && durationMs <= thresholdMs,
  }))
  const withinThresholdCount = trials.filter(trial => trial.passed).length
  const denominator = typeof cohort.eligibleDenominator === 'number'
    && Number.isInteger(cohort.eligibleDenominator) && cohort.eligibleDenominator > 0
    ? cohort.eligibleDenominator : 0
  const qualifyingShare = denominator > 0 ? withinThresholdCount / denominator : 0
  const minTrials = cohort.clockStandard === '012-SC-001' ? REAL_DEVICE_012_MIN_TRIALS : 1
  const passed = denominator >= minTrials && qualifyingShare >= REAL_DEVICE_TIMING_MIN_QUALIFYING_SHARE
  return {
    thresholdMs,
    withinThresholdCount,
    qualifyingShare,
    passed,
    trials,
  }
}

function collectForbiddenKeys(value: unknown, path: string, errors: string[]) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectForbiddenKeys(item, path + '[' + index + ']', errors))
    return
  }
  if (!isRecord(value)) return
  for (const [key, child] of Object.entries(value)) {
    const nextPath = path ? path + '.' + key : key
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) {
      errors.push('forbidden personal or sensor key "' + key + '" at ' + nextPath)
    }
    collectForbiddenKeys(child, nextPath, errors)
  }
}

function validateNativeFallback(value: unknown, prefix: string, errors: string[]) {
  if (!isRecord(value)) {
    errors.push(prefix + '.nativeFallback must be an object')
    return
  }
  if (value.mode !== 'native' && value.mode !== 'fallback') {
    errors.push(prefix + '.nativeFallback.mode must be native or fallback')
  }
  for (const field of ['fallbackLoadedOnNativeSuccess', 'deferredDecoderLoaded', 'succeeded'] as const) {
    if (typeof value[field] !== 'boolean') {
      errors.push(prefix + '.nativeFallback.' + field + ' must be a boolean')
    }
  }
  if (value.fallbackLoadedOnNativeSuccess === true) {
    errors.push(prefix + '.nativeFallback.fallbackLoadedOnNativeSuccess must be false for native success (011 SC-013)')
  }
  if (value.mode === 'fallback' && value.deferredDecoderLoaded !== true) {
    errors.push(prefix + '.nativeFallback.deferredDecoderLoaded must be true for fallback success (011 SC-013)')
  }
  if (value.mode === 'native' && value.deferredDecoderLoaded === true) {
    errors.push(prefix + '.nativeFallback.deferredDecoderLoaded must be false when mode is native (011 SC-013)')
  }
  if (value.succeeded !== true) {
    errors.push(prefix + '.nativeFallback.succeeded must be true (011 SC-013)')
  }
}

function validateCohort(cohort: unknown, index: number, buildSha: string, errors: string[]) {
  const prefix = 'cohorts[' + index + ']'
  if (!isRecord(cohort)) {
    errors.push(prefix + ' must be an object')
    return
  }
  if (typeof cohort.buildSha !== 'string' || !BUILD_SHA_PATTERN.test(cohort.buildSha)) {
    errors.push(prefix + '.buildSha must be a 40-character lowercase hexadecimal revision')
  } else if (cohort.buildSha !== buildSha) {
    errors.push(prefix + '.buildSha must match the evidence buildSha')
  }
  if (!(REAL_DEVICE_ACTIONS as readonly unknown[]).includes(cohort.action)) {
    errors.push(prefix + '.action must be clock_in or clock_out')
  }
  if (!(REAL_DEVICE_FAMILIES as readonly unknown[]).includes(cohort.deviceFamily)) {
    errors.push(prefix + '.deviceFamily must be iphone_safari or android')
  }
  if (!(REAL_DEVICE_TIMING_STANDARDS as readonly unknown[]).includes(cohort.clockStandard)) {
    errors.push(prefix + '.clockStandard must be 011-SC-001, 012-SC-001, or 011-SC-013')
  }
  if (typeof cohort.os !== 'string' || !cohort.os.trim()) {
    errors.push(prefix + '.os must be a nonempty string')
  }
  if (typeof cohort.browser !== 'string' || !cohort.browser.trim()) {
    errors.push(prefix + '.browser must be a nonempty string')
  }
  if (cohort.emulated !== false) {
    errors.push(prefix + '.emulated must be false')
  }
  if ('averageMs' in cohort) {
    errors.push(prefix + ' must not record pooled averageMs; individual durationsMs are required')
  }
  if (!Array.isArray(cohort.durationsMs) || cohort.durationsMs.length === 0) {
    errors.push(prefix + '.durationsMs must be a nonempty array of individual trial durations')
  } else if (cohort.durationsMs.some(duration => typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0)) {
    errors.push(prefix + '.durationsMs must contain finite nonnegative numbers')
  }
  if (!Number.isInteger(cohort.eligibleDenominator) || (cohort.eligibleDenominator as number) < 1) {
    errors.push(prefix + '.eligibleDenominator must be a positive integer')
  }
  if (cohort.clockStandard === '012-SC-001' && Number.isInteger(cohort.eligibleDenominator)
    && (cohort.eligibleDenominator as number) < REAL_DEVICE_012_MIN_TRIALS) {
    errors.push(prefix + '.eligibleDenominator must be at least ' + REAL_DEVICE_012_MIN_TRIALS + ' for 012-SC-001')
  }
  if (!Number.isInteger(cohort.successCount) || (cohort.successCount as number) < 0) {
    errors.push(prefix + '.successCount must be a nonnegative integer')
  }
  if (Number.isInteger(cohort.eligibleDenominator) && Number.isInteger(cohort.successCount)
    && (cohort.successCount as number) > (cohort.eligibleDenominator as number)) {
    errors.push(prefix + '.successCount must not exceed eligibleDenominator')
  }
  if (Array.isArray(cohort.durationsMs) && Number.isInteger(cohort.successCount)
    && cohort.durationsMs.length !== cohort.successCount) {
    errors.push(prefix + '.durationsMs must contain one duration per successCount')
  }
  validateNativeFallback(cohort.nativeFallback, prefix, errors)
  if (Array.isArray(cohort.durationsMs) && Number.isInteger(cohort.eligibleDenominator)) {
    const thresholdMs = cohort.clockStandard === '012-SC-001'
      ? REAL_DEVICE_012_TIMING_THRESHOLD_MS : REAL_DEVICE_TIMING_THRESHOLD_MS
    const evaluation = evaluateRealDeviceTimingCohort({
      durationsMs: cohort.durationsMs as number[],
      eligibleDenominator: cohort.eligibleDenominator as number,
      clockStandard: cohort.clockStandard,
    })
    if (!evaluation.passed && evaluation.qualifyingShare < REAL_DEVICE_TIMING_MIN_QUALIFYING_SHARE) {
      errors.push(prefix + ' qualifying share ' + evaluation.qualifyingShare + ' is below 95% within '
        + thresholdMs + ' ms')
    }
  }
}

export function validateRealDeviceTimingEvidence(evidence: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = []
  collectForbiddenKeys(evidence, '', errors)
  if (!isRecord(evidence)) {
    return { ok: false, errors: [...errors, 'evidence must be an object'] }
  }
  const buildSha = typeof evidence.buildSha === 'string' && BUILD_SHA_PATTERN.test(evidence.buildSha)
    ? evidence.buildSha : ''
  if (!buildSha) {
    errors.push('buildSha must be a 40-character lowercase hexadecimal revision')
  }
  const cohorts = Array.isArray(evidence.cohorts) ? evidence.cohorts : []
  if (!Array.isArray(evidence.cohorts) || evidence.cohorts.length === 0) {
    errors.push('cohorts must be a nonempty array')
  }
  cohorts.forEach((cohort, index) => validateCohort(cohort, index, buildSha, errors))
  const validCohorts = cohorts.filter(isRecord)
  for (const family of REAL_DEVICE_FAMILIES) {
    if (!validCohorts.some(cohort => cohort.deviceFamily === family)) {
      errors.push('missing nonempty cohort for deviceFamily ' + family)
    }
    for (const clockStandard of ['011-SC-001', '012-SC-001'] as const) {
      for (const action of REAL_DEVICE_ACTIONS) {
        if (!validCohorts.some(cohort => cohort.deviceFamily === family && cohort.action === action
          && cohort.clockStandard === clockStandard)) {
          errors.push('missing ' + clockStandard + ' cohort for ' + family + ' ' + action)
        }
      }
    }
  }
  if (!validCohorts.some(cohort => cohort.clockStandard === '011-SC-001')) {
    errors.push('missing 011-SC-001 cohort')
  }
  if (!validCohorts.some(cohort => cohort.clockStandard === '012-SC-001')) {
    errors.push('missing 012-SC-001 cohort')
  }
  if (!validCohorts.some(cohort => isRecord(cohort.nativeFallback) && cohort.nativeFallback.mode === 'native')) {
    errors.push('missing cohort with nativeFallback.mode native (011 SC-013)')
  }
  if (!validCohorts.some(cohort => isRecord(cohort.nativeFallback) && cohort.nativeFallback.mode === 'fallback')) {
    errors.push('missing cohort with nativeFallback.mode fallback (011 SC-013)')
  }
  return { ok: errors.length === 0, errors }
}
