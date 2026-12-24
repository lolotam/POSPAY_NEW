import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  APIResponse,
  Browser,
  Locator,
  Page,
  Response as PlaywrightResponse,
  Route,
} from '@playwright/test'
import type pg from 'pg'
import { assertClosureRuntimeReady } from '../../salon-closure.config'
import {
  assertControlCompanyUnchanged,
  assertZeroExternalEgress,
  captureControlCompanySnapshot,
  createIsolatedContext,
  createValidatedClosurePool,
  expect,
  isolatedApiRequest,
  loginAsSalonPersona,
  probeBlockedExternalEgress,
  SALON_CLOSURE_LAYOUTS,
  seedSalonClosureDataset,
  teardownSalonClosureDataset,
  test,
  type EgressAuditLog,
  type SalonClosureDataset,
  type SalonPersonaAccount,
  type ValidatedClosurePool,
} from './fixtures'
import {
  auditSalonViewportSurface,
  resolveBaselineSha,
  writeSanitizedClosureEvidence,
  type ClosureLayout,
  type ViewportMeasurementRecord,
} from './layout'

type JsonObject = Record<string, unknown>

const TIMEZONE_KUWAIT = 'Asia/Kuwait'
const TIMEZONE_DUBAI = 'Asia/Dubai'
const KUWAIT_OFFSET_MINUTES = 180
const DUBAI_OFFSET_MINUTES = 240
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function asRecord(value: unknown, label = 'record'): JsonObject {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as JsonObject
  }
  throw new Error(`Expected JSON object for "${label}", received ${typeof value}.`)
}

function asArray(value: unknown, label = 'array'): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`Expected JSON array for "${label}", received ${typeof value}.`)
  }
  return value
}

function asString(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Expected string for "${label}", received ${typeof value}.`)
  }
  return value
}

function asNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Expected finite number for "${label}", received ${String(value)}.`)
  }
  return value
}

function closureLayout(key: string): ClosureLayout {
  const layout = SALON_CLOSURE_LAYOUTS.find((item) => item.key === key)
  if (!layout) throw new Error(`Unknown salon closure layout key "${key}".`)
  return layout
}

function civilDateInTz(timeZone: string, offsetDays = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  const shifted = new Date(`${today}T00:00:00Z`)
  shifted.setUTCDate(shifted.getUTCDate() + offsetDays)
  return shifted.toISOString().slice(0, 10)
}

function localDateToUtcIso(date: string, hhmm: string, offsetMinutes: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = hhmm.split(':').map(Number)
  return new Date(
    Date.UTC(year, month - 1, day, hour, minute, 0) - offsetMinutes * 60_000,
  ).toISOString()
}

async function withTenantClient<T>(
  pool: pg.Pool,
  tenantId: string,
  run: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)`,
      [tenantId],
    )
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function withActorPage<T>(args: {
  readonly browser: Browser
  readonly baseURL: string
  readonly allowedOrigins: readonly string[]
  readonly audit: EgressAuditLog
  readonly tenantSlug: string
  readonly tenantId: string
  readonly actor: SalonPersonaAccount
  readonly locale: ClosureLayout['locale']
  readonly viewport?: { readonly width: number; readonly height: number }
  readonly run: (page: Page) => Promise<T>
}): Promise<T> {
  const context = await createIsolatedContext(
    args.browser,
    args.baseURL,
    args.allowedOrigins,
    args.audit,
  )
  try {
    const page = await context.newPage()
    if (args.viewport) {
      await page.setViewportSize({
        width: args.viewport.width,
        height: args.viewport.height,
      })
    }
    await loginAsSalonPersona(
      page,
      args.baseURL,
      args.tenantSlug,
      args.tenantId,
      args.actor,
      args.locale,
      args.allowedOrigins,
      args.audit,
    )
    return await args.run(page)
  } finally {
    await context.close()
  }
}

async function apiJson(
  page: Page,
  method: string,
  url: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  options?: {
    readonly data?: unknown
    readonly idempotencyKey?: string
    readonly headers?: Readonly<Record<string, string>>
  },
): Promise<{ readonly response: APIResponse; readonly status: number; readonly json: unknown }> {
  const headers: Record<string, string> = { ...(options?.headers ?? {}) }
  if (options?.idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = options.idempotencyKey
  }
  if (
    options?.data !== undefined &&
    !Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')
  ) {
    headers['Content-Type'] = 'application/json'
  }
  const response = await isolatedApiRequest(page.request, method, url, allowedOrigins, audit, {
    ...(options?.data !== undefined ? { data: options.data } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  })
  const status = response.status()
  let json: unknown = null
  try {
    json = await response.json()
  } catch {
    json = null
  }
  return { response, status, json }
}

function waitGetResponse(page: Page, pathname: string): Promise<PlaywrightResponse> {
  return page.waitForResponse((response) => {
    try {
      const url = new URL(response.url())
      return url.pathname === pathname && response.request().method() === 'GET'
    } catch {
      return false
    }
  })
}

function waitPostResponse(page: Page, pathname: string): Promise<PlaywrightResponse> {
  return page.waitForResponse((response) => {
    try {
      const url = new URL(response.url())
      return url.pathname === pathname && response.request().method() === 'POST'
    } catch {
      return false
    }
  })
}

async function readOwnerPasswordHash(
  pool: pg.Pool,
  tenantId: string,
  ownerId: string,
): Promise<string> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{ password_hash: string }>(
      `SELECT password_hash FROM public.users WHERE tenant_id = $1 AND id = $2`,
      [tenantId, ownerId],
    )
    const hash = result.rows[0]?.password_hash
    if (!hash) throw new Error('Owner password hash was not found for seeding.')
    return hash
  })
}

async function insertActiveUserWithProfile(
  client: pg.PoolClient,
  input: {
    readonly id: string
    readonly tenantId: string
    readonly email: string
    readonly passwordHash: string
    readonly fullName: string
    readonly role: string
    readonly accessMode: string
    readonly employeeCode?: string
  },
): Promise<void> {
  await client.query(
    `INSERT INTO public.users (
       id, tenant_id, email, password_hash, full_name, role, access_mode, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, true)`,
    [
      input.id,
      input.tenantId,
      input.email.toLowerCase(),
      input.passwordHash,
      input.fullName,
      input.role,
      input.accessMode,
    ],
  )
  if (input.employeeCode !== undefined) {
    await client.query(
      `INSERT INTO public.employee_profiles (
         id, tenant_id, user_id, employee_code, employment_type, employment_status,
         base_salary, salary_frequency
       ) VALUES ($1, $2, $3, $4, 'full_time', 'active', '1200.000', 'monthly')`,
      [randomUUID(), input.tenantId, input.id, input.employeeCode],
    )
  }
}

// ============================================================================
// T089 helpers
// ============================================================================

async function seedT089Staff(
  pool: pg.Pool,
  company: SalonClosureDataset['companyA'],
): Promise<Array<{ readonly id: string; readonly email: string; readonly fullName: string }>> {
  const passwordHash = await readOwnerPasswordHash(pool, company.id, company.personas.owner.id)
  const emailDomain = `${company.slug}.t089.e2e.test`.toLowerCase()
  const existing = await countActiveStaff(pool, company.id)
  const toInsert = Math.max(0, 50 - existing)
  const seeded: Array<{ readonly id: string; readonly email: string; readonly fullName: string }> = []
  await withTenantClient(pool, company.id, async (client) => {
    for (let index = 1; index <= toInsert; index += 1) {
      const suffix = String(index).padStart(2, '0')
      const id = randomUUID()
      const email = `staff-t089-${suffix}@${emailDomain}`.toLowerCase()
      const fullName = `T089 Staff ${suffix}`
      await client.query(
        `INSERT INTO public.users (
           id, tenant_id, email, password_hash, full_name, role, access_mode, is_active
         ) VALUES ($1, $2, $3, $4, $5, 'technician', 'company', true)`,
        [id, company.id, email, passwordHash, fullName],
      )
      seeded.push({ id, email, fullName })
    }
  })
  return seeded
}

async function countActiveStaff(pool: pg.Pool, tenantId: string): Promise<number> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.users WHERE tenant_id = $1 AND is_active = true`,
      [tenantId],
    )
    return result.rows[0]?.count ?? 0
  })
}

async function countActiveBranches(pool: pg.Pool, tenantId: string): Promise<number> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.branches WHERE tenant_id = $1 AND is_active = true`,
      [tenantId],
    )
    return result.rows[0]?.count ?? 0
  })
}

function staffRow(page: Page, fullName: string): Locator {
  return page
    .locator('table tbody tr')
    .filter({ has: page.getByText(fullName, { exact: true }) })
}

function scopeSection(page: Page): Locator {
  return page.locator('section[aria-labelledby="user-scope-heading"]')
}

async function waitScopeReady(page: Page): Promise<Locator> {
  const section = scopeSection(page)
  await expect(page.locator('#user-scope-heading')).toBeVisible()
  await expect(section.locator('[role="status"]')).toHaveCount(0)
  await expect(section.locator('[role="radio"]')).toHaveCount(3)
  await expect(
    section.locator(
      '[role="radio"][aria-disabled="true"], [role="radio"][disabled], [role="radio"][data-disabled]',
    ),
  ).toHaveCount(0)
  return section
}

async function closeStaffDialog(page: Page, closeLabel: string): Promise<void> {
  const dialog = page.locator('[role="dialog"]')
  if ((await dialog.count()) > 0) {
    await dialog.getByRole('button', { name: closeLabel, exact: true }).click()
  }
  await expect(page.locator('[role="dialog"]')).toHaveCount(0)
}

async function waitStaffRows(page: Page): Promise<void> {
  await expect
    .poll(() => page.locator('table tbody tr').count(), { timeout: 20_000 })
    .toBeGreaterThanOrEqual(50)
}

// ============================================================================
// T105 helpers
// ============================================================================

interface BookingInput {
  readonly branchId: string
  readonly staffUserId: string
  readonly customerId: string
  readonly serviceItemIds: readonly string[]
  readonly scheduledDate: string
  readonly scheduledTime: string
}

async function postBookingPreview(
  page: Page,
  baseURL: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  input: BookingInput,
): Promise<{ readonly status: number; readonly json: unknown }> {
  const result = await apiJson(
    page,
    'POST',
    `${baseURL}/api/service-appointments/preview`,
    allowedOrigins,
    audit,
    {
      data: {
        branchId: input.branchId,
        staffUserId: input.staffUserId,
        customerId: input.customerId,
        serviceItemIds: [...input.serviceItemIds],
        scheduledDate: input.scheduledDate,
        scheduledTime: input.scheduledTime,
      },
    },
  )
  return { status: result.status, json: result.json }
}

async function createBookingApi(
  page: Page,
  baseURL: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  input: BookingInput & { readonly previewRevision: string },
): Promise<{ readonly status: number; readonly json: unknown }> {
  const result = await apiJson(
    page,
    'POST',
    `${baseURL}/api/service-appointments`,
    allowedOrigins,
    audit,
    {
      idempotencyKey: randomUUID(),
      data: {
        branchId: input.branchId,
        staffUserId: input.staffUserId,
        customerId: input.customerId,
        serviceItemIds: [...input.serviceItemIds],
        scheduledDate: input.scheduledDate,
        scheduledTime: input.scheduledTime,
        previewRevision: input.previewRevision,
      },
    },
  )
  return { status: result.status, json: result.json }
}

async function previewAndCreateBookingApi(
  page: Page,
  baseURL: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  input: BookingInput,
): Promise<{
  readonly previewStatus: number
  readonly previewJson: JsonObject
  readonly createStatus: number
  readonly createJson: JsonObject
}> {
  const preview = await postBookingPreview(page, baseURL, allowedOrigins, audit, input)
  expect(preview.status, 'booking preview must succeed').toBe(200)
  const previewJson = asRecord(preview.json, 'bookingPreview')
  const previewRevision = asString(previewJson.previewRevision, 'bookingPreview.previewRevision')
  const created = await createBookingApi(page, baseURL, allowedOrigins, audit, {
    ...input,
    previewRevision,
  })
  return {
    previewStatus: preview.status,
    previewJson,
    createStatus: created.status,
    createJson: asRecord(created.json, 'bookingCreate'),
  }
}

function fieldByLabel(root: Locator, label: string): Locator {
  return root
    .getByText(label, { exact: true })
    .first()
    .locator('xpath=ancestor::*[.//*[@role="spinbutton"]][1]')
}

type SpinbuttonField = 'year' | 'month' | 'day' | 'hour' | 'minute'

interface SpinbuttonMetadata {
  readonly index: number
  readonly dataSegment: string
  readonly dataPart: string
  readonly dataType: string
  readonly ariaLabel: string
  readonly ariaValueMax: string
}

interface SpinbuttonTarget {
  readonly field: SpinbuttonField
  readonly value: string
  readonly index: number
}

function localizedFieldLabel(locale: string, field: SpinbuttonField): string | undefined {
  try {
    const label = new Intl.DisplayNames([locale], { type: 'dateTimeField' }).of(field)
    return label?.trim().toLowerCase()
  } catch {
    return undefined
  }
}

async function resolveSpinbuttonIndices<Field extends SpinbuttonField>(
  root: Locator,
  fields: readonly Field[],
  locale: string,
): Promise<Readonly<Record<Field, number>>> {
  const segments = root.getByRole('spinbutton')
  const metadata = await segments.evaluateAll((elements): SpinbuttonMetadata[] =>
    elements.map((element, index) => ({
      index,
      dataSegment: element.getAttribute('data-segment') ?? '',
      dataPart: element.getAttribute('data-part') ?? '',
      dataType: element.getAttribute('data-type') ?? '',
      ariaLabel: element.getAttribute('aria-label') ?? '',
      ariaValueMax: element.getAttribute('aria-valuemax') ?? '',
    })),
  )
  const summary = JSON.stringify(metadata)
  expect(
    metadata.length,
    `Expected ${fields.length} spinbutton(s) for [${fields.join(', ')}] in locale "${locale}", found ${metadata.length}. Inspected spinbuttons: ${summary}`,
  ).toBe(fields.length)

  const attributeMatches = (item: SpinbuttonMetadata, field: SpinbuttonField): boolean =>
    [item.dataSegment, item.dataPart, item.dataType].some(
      (value) => value.trim().toLowerCase() === field,
    )

  const labelMatches = (item: SpinbuttonMetadata, field: SpinbuttonField): boolean => {
    const label = item.ariaLabel.trim().toLowerCase()
    if (!label) return false
    if (label === field) return true
    const localized = localizedFieldLabel(locale, field)
    return localized !== undefined && localized !== '' && label === localized
  }

  const valueMaxMatches = (item: SpinbuttonMetadata, field: SpinbuttonField): boolean => {
    const max = Number.parseInt(item.ariaValueMax.trim(), 10)
    if (!Number.isFinite(max)) return false
    if (field === 'year') return max >= 1000
    if (field === 'month') return max === 12
    if (field === 'day') return max >= 28 && max <= 31
    if (field === 'hour') return max === 23 || max === 12 || max === 24
    return max === 59
  }

  const resolved: Partial<Record<SpinbuttonField, number>> = {}
  for (const field of fields) {
    const matchers: readonly ((item: SpinbuttonMetadata) => boolean)[] = [
      (item) => attributeMatches(item, field),
      (item) => labelMatches(item, field),
      (item) => valueMaxMatches(item, field),
    ]
    let candidates: readonly number[] = []
    for (const matches of matchers) {
      const found = metadata.filter(matches).map((item) => item.index)
      if (found.length > 0) {
        candidates = found
        break
      }
    }
    const [onlyIndex] = candidates
    if (candidates.length !== 1 || onlyIndex === undefined) {
      const reason =
        candidates.length === 0
          ? 'no matching spinbutton'
          : `ambiguous spinbutton matches at indices ${candidates.join(', ')}`
      throw new Error(
        `Unable to resolve "${field}" in locale "${locale}": ${reason}. Inspected spinbuttons: ${summary}`,
      )
    }
    resolved[field] = onlyIndex
  }

  const owners = new Map<number, SpinbuttonField>()
  for (const field of fields) {
    const index = resolved[field]
    if (index === undefined) {
      throw new Error(
        `Unable to resolve "${field}" in locale "${locale}". Inspected spinbuttons: ${summary}`,
      )
    }
    const existing = owners.get(index)
    if (existing !== undefined) {
      throw new Error(
        `"${existing}" and "${field}" both resolved to spinbutton index ${index} in locale "${locale}". Inspected spinbuttons: ${summary}`,
      )
    }
    owners.set(index, field)
  }

  return resolved as Readonly<Record<Field, number>>
}

async function readSpinbuttonValue(segment: Locator): Promise<string> {
  return segment.evaluate((element) => {
    const value = (element as unknown as { readonly value?: unknown }).value
    if (typeof value === 'string') return value
    return element.getAttribute('aria-valuenow') ?? ''
  })
}

async function clearSpinbutton(page: Page, segment: Locator): Promise<void> {
  await segment.click()
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if ((await readSpinbuttonValue(segment)).trim() === '') return
    await page.keyboard
      .press(attempt % 2 === 0 ? 'Delete' : 'Backspace')
      .catch(() => undefined)
    if ((await readSpinbuttonValue(segment)).trim() === '') return
    await segment.click()
  }
}

async function fillSpinbuttonSegment(
  page: Page,
  segment: Locator,
  value: string,
  field: SpinbuttonField,
): Promise<void> {
  const expected = Number(value)
  const read = async (): Promise<string> => (await readSpinbuttonValue(segment)).trim()
  const matches = async (): Promise<boolean> => {
    const raw = await read()
    return raw !== '' && Number(raw) === expected
  }
  const typeDigits = async (digits: string): Promise<void> => {
    for (const digit of digits) {
      await page.keyboard.type(digit, { delay: 20 })
      const stillFocused = await segment.evaluate((el) => document.activeElement === el)
      if (!stillFocused && (await matches())) return
    }
  }

  await clearSpinbutton(page, segment)
  await segment.click()
  await typeDigits(value)
  await segment.blur().catch(() => undefined)
  if (!(await matches())) {
    // A leading zero can make the segment auto-advance; retry without zero padding.
    await clearSpinbutton(page, segment)
    await segment.click()
    await typeDigits(String(expected))
    await segment.blur().catch(() => undefined)
  }
  if (!(await matches())) {
    await segment.fill(value).catch(() => undefined)
    await segment.blur().catch(() => undefined)
  }

  const actual = await read()
  expect(
    actual !== '' && Number(actual) === expected,
    `Failed to fill ${field} spinbutton with "${value}"; actual value was "${actual}".`,
  ).toBe(true)
}

async function fillSpinbuttonFields(
  page: Page,
  segments: Locator,
  targets: readonly SpinbuttonTarget[],
): Promise<void> {
  for (const target of targets) {
    await fillSpinbuttonSegment(page, segments.nth(target.index), target.value, target.field)
  }
  if (targets.length > 0) await segments.nth(targets[targets.length - 1].index).blur().catch(() => undefined)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let repaired = false
    for (const target of targets) {
      const segment = segments.nth(target.index)
      const raw = (await readSpinbuttonValue(segment)).trim()
      if (raw !== '' && Number(raw) === Number(target.value)) continue
      repaired = true
      await fillSpinbuttonSegment(page, segment, target.value, target.field)
    }
    if (targets.length > 0) await segments.nth(targets[targets.length - 1].index).blur().catch(() => undefined)
    if (!repaired) return
  }
  const observed: string[] = []
  for (const target of targets) {
    const raw = await readSpinbuttonValue(segments.nth(target.index))
    observed.push(`${target.field}="${raw}" (expected "${target.value}")`)
  }
  throw new Error(`Spinbutton values did not persist after filling: ${observed.join(', ')}.`)
}

async function fillDateSpinbuttons(
  page: Page,
  root: Locator,
  isoDate: string,
  locale: string,
): Promise<void> {
  expect(
    /^\d{4}-\d{2}-\d{2}$/.test(isoDate),
    `Expected an ISO date (YYYY-MM-DD) for date spinbuttons, received "${isoDate}".`,
  ).toBe(true)
  const year = isoDate.slice(0, 4)
  const month = isoDate.slice(5, 7)
  const day = isoDate.slice(8, 10)
  const indices = await resolveSpinbuttonIndices(root, ['year', 'month', 'day'], locale)
  const segments = root.getByRole('spinbutton')
  await fillSpinbuttonFields(page, segments, [
    { field: 'year', value: year, index: indices.year },
    { field: 'month', value: month, index: indices.month },
    { field: 'day', value: day, index: indices.day },
  ])
}

async function fillTimeSpinbuttons(
  page: Page,
  root: Locator,
  hhmm: string,
  locale: string,
): Promise<void> {
  expect(
    /^\d{2}:\d{2}$/.test(hhmm),
    `Expected a 24-hour time (HH:MM) for time spinbuttons, received "${hhmm}".`,
  ).toBe(true)
  const hour = hhmm.slice(0, 2)
  const minute = hhmm.slice(3, 5)
  const indices = await resolveSpinbuttonIndices(root, ['hour', 'minute'], locale)
  const segments = root.getByRole('spinbutton')
  await fillSpinbuttonFields(page, segments, [
    { field: 'hour', value: hour, index: indices.hour },
    { field: 'minute', value: minute, index: indices.minute },
  ])
}

async function selectComboboxOption(
  page: Page,
  scope: Locator,
  comboboxName: string,
  optionName: string,
): Promise<void> {
  await scope.getByRole('combobox', { name: comboboxName, exact: true }).click()
  await page.getByRole('option', { name: optionName, exact: true }).click()
}

async function fillBookingEditor(args: {
  readonly page: Page
  readonly dialog: Locator
  readonly staffName: string
  readonly customerName: string
  readonly serviceNames: readonly string[]
  readonly date: string
  readonly time: string
}): Promise<void> {
  await selectComboboxOption(args.page, args.dialog, 'Employee', args.staffName)
  await selectComboboxOption(args.page, args.dialog, 'Customer', args.customerName)
  for (const serviceName of args.serviceNames) {
    await selectComboboxOption(args.page, args.dialog, 'Service', serviceName)
    await args.dialog.getByRole('button', { name: 'Add service', exact: true }).click()
  }
  await fillDateSpinbuttons(
    args.page,
    fieldByLabel(args.dialog, 'Tenant date'),
    args.date,
    'en',
  )
  await fillTimeSpinbuttons(
    args.page,
    fieldByLabel(args.dialog, 'Tenant time'),
    args.time,
    'en',
  )
  await expect(
    args.dialog.getByRole('button', { name: 'Preview', exact: true }),
  ).toBeEnabled({ timeout: 15_000 })
}

interface T105Seed {
  readonly serviceAId: string
  readonly serviceBId: string
  readonly serviceAName: string
  readonly serviceBName: string
  readonly staffEast: { readonly id: string; readonly fullName: string }
  readonly staffWest: { readonly id: string; readonly fullName: string }
  readonly raceStaffEast: { readonly id: string; readonly fullName: string }
  readonly paginateStaff: readonly { readonly id: string; readonly fullName: string }[]
  readonly eastOnlyMgr: SalonPersonaAccount
  readonly raceManager: SalonPersonaAccount
  readonly day1: string
  readonly day2: string
  readonly dayPaginate: string
  readonly westOccurrenceId: string
}

async function seedT105(
  pool: pg.Pool,
  dataset: SalonClosureDataset,
): Promise<T105Seed> {
  const company = dataset.companyA
  const tenantId = company.id
  const owner = company.personas.owner
  const passwordHash = await readOwnerPasswordHash(pool, tenantId, owner.id)
  const emailDomain = `${company.slug}.t105.e2e.test`.toLowerCase()

  const serviceAName = 'T105 Service A'
  const serviceBName = 'T105 Service B'
  const serviceAId = randomUUID()
  const serviceBId = randomUUID()
  const staffEastId = randomUUID()
  const staffWestId = randomUUID()
  const staffEastFullName = 'T105 Stylist East'
  const staffWestFullName = 'T105 Stylist West'
  const paginateStaff = Array.from({ length: 6 }, (_, index) => ({
    id: randomUUID(),
    fullName: `T105 Paginate Stylist ${index + 1}`,
  }))
  const eastOnlyMgrId = randomUUID()
  const eastOnlyMgrEmail = `t105.east.mgr@${emailDomain}`.toLowerCase()
  const eastOnlyMgr: SalonPersonaAccount = {
    key: 'branchManager',
    id: eastOnlyMgrId,
    email: eastOnlyMgrEmail,
    fullName: 'T105 East Only Manager',
    role: 'manager',
    accessMode: 'scoped',
    branchId: company.branches.east.id,
    password: owner.password,
  }
  const raceManagerId = randomUUID()
  const raceManagerEmail = `t105.race.mgr@${emailDomain}`.toLowerCase()
  const raceManager: SalonPersonaAccount = {
    key: 'branchManager',
    id: raceManagerId,
    email: raceManagerEmail,
    fullName: 'T105 Race Manager',
    role: 'manager',
    accessMode: 'company',
    branchId: null,
    password: owner.password,
  }

  const day1 = civilDateInTz(TIMEZONE_KUWAIT, 2)
  const day2 = civilDateInTz(TIMEZONE_KUWAIT, 3)
  const dayPaginate = civilDateInTz(TIMEZONE_KUWAIT, 4)

  const eastDefinitionId = randomUUID()
  const westDefinitionId = randomUUID()
  const eastDay1OccurrenceId = randomUUID()
  const eastRaceOccurrenceId = randomUUID()
  const eastDay2OccurrenceId = randomUUID()
  const westOccurrenceId = randomUUID()

  await withTenantClient(pool, tenantId, async (client) => {
    await client.query(`UPDATE public.tenants SET time_format = '24h' WHERE id = $1`, [tenantId])
    await client.query(`UPDATE public.tenants SET date_format = 'YYYY-MM-DD' WHERE id = $1`, [
      tenantId,
    ])
    // Services: A 30m + 10m buffer, B 20m + 5m buffer => 50m service / 65m blocked.
    await client.query(
      `INSERT INTO public.items (
         id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,
         track_stock, track_batches, track_serial_numbers, is_active
       ) VALUES
         ($1, $3, $4, '10.000', '0.000', 'service', 30, false, false, false, true),
         ($2, $3, $5, '8.000', '0.000', 'service', 20, false, false, false, true)`,
      [serviceAId, serviceBId, tenantId, serviceAName, serviceBName],
    )
    await client.query(
      `INSERT INTO public.service_booking_buffers (
         tenant_id, item_id, updated_by, buffer_minutes, version
       ) VALUES
         ($1, $2, $4, 10, 1),
         ($1, $3, $4, 5, 1)`,
      [tenantId, serviceAId, serviceBId, owner.id],
    )

    await insertActiveUserWithProfile(client, {
      id: staffEastId,
      tenantId,
      email: `t105.staff.east@${emailDomain}`.toLowerCase(),
      passwordHash,
      fullName: staffEastFullName,
      role: 'technician',
      accessMode: 'company',
      employeeCode: 'T105-EAST',
    })
    await insertActiveUserWithProfile(client, {
      id: staffWestId,
      tenantId,
      email: `t105.staff.west@${emailDomain}`.toLowerCase(),
      passwordHash,
      fullName: staffWestFullName,
      role: 'technician',
      accessMode: 'company',
      employeeCode: 'T105-WEST',
    })
    for (let index = 0; index < paginateStaff.length; index += 1) {
      await insertActiveUserWithProfile(client, {
        id: paginateStaff[index].id,
        tenantId,
        email: `t105.paginate.${index + 1}@${emailDomain}`.toLowerCase(),
        passwordHash,
        fullName: paginateStaff[index].fullName,
        role: 'technician',
        accessMode: 'company',
        employeeCode: `T105-PAG-${index + 1}`,
      })
    }

    await insertActiveUserWithProfile(client, {
      id: eastOnlyMgrId,
      tenantId,
      email: eastOnlyMgrEmail,
      passwordHash,
      fullName: eastOnlyMgr.fullName,
      role: 'manager',
      accessMode: 'scoped',
    })
    await client.query(
      `INSERT INTO public.user_scopes (
         id, tenant_id, user_id, activity_id, branch_id, created_by
       ) VALUES ($1, $2, $3, NULL, $4, $5)`,
      [randomUUID(), tenantId, eastOnlyMgrId, company.branches.east.id, owner.id],
    )

    // Second authorized company-scoped manager for the dual-session race.
    await insertActiveUserWithProfile(client, {
      id: raceManagerId,
      tenantId,
      email: raceManagerEmail,
      passwordHash,
      fullName: raceManager.fullName,
      role: 'manager',
      accessMode: 'company',
      employeeCode: 'T105-RACE-MGR',
    })

    // East shifts on day1/day2 (Asia/Kuwait), West shift on day1 (Asia/Dubai).
    await client.query(
      `INSERT INTO public.attendance_shift_definitions (
         id, tenant_id, branch_id, name, start_time, end_time, retired, version, updated_by
       ) VALUES
         ($1, $3, $4, 'T105 East Shift', '09:00', '17:00', false, 1, $6),
         ($2, $3, $5, 'T105 West Shift', '09:00', '17:00', false, 1, $6)`,
      [
        eastDefinitionId,
        westDefinitionId,
        tenantId,
        company.branches.east.id,
        company.branches.west.id,
        owner.id,
      ],
    )
    const shiftRows: Array<{
      readonly occurrenceId: string
      readonly definitionId: string
      readonly branchId: string
      readonly userId: string
      readonly name: string
      readonly workingDate: string
      readonly timeZone: string
      readonly offsetMinutes: number
    }> = [
      {
        occurrenceId: eastDay1OccurrenceId,
        definitionId: eastDefinitionId,
        branchId: company.branches.east.id,
        userId: staffEastId,
        name: 'T105 East Shift',
        workingDate: day1,
        timeZone: TIMEZONE_KUWAIT,
        offsetMinutes: KUWAIT_OFFSET_MINUTES,
      },
      {
        occurrenceId: eastRaceOccurrenceId,
        definitionId: eastDefinitionId,
        branchId: company.branches.east.id,
        userId: paginateStaff[0].id,
        name: 'T105 East Shift',
        workingDate: day1,
        timeZone: TIMEZONE_KUWAIT,
        offsetMinutes: KUWAIT_OFFSET_MINUTES,
      },
      {
        occurrenceId: eastDay2OccurrenceId,
        definitionId: eastDefinitionId,
        branchId: company.branches.east.id,
        userId: staffEastId,
        name: 'T105 East Shift',
        workingDate: day2,
        timeZone: TIMEZONE_KUWAIT,
        offsetMinutes: KUWAIT_OFFSET_MINUTES,
      },
      {
        occurrenceId: westOccurrenceId,
        definitionId: westDefinitionId,
        branchId: company.branches.west.id,
        userId: staffWestId,
        name: 'T105 West Shift',
        workingDate: day1,
        timeZone: TIMEZONE_DUBAI,
        offsetMinutes: DUBAI_OFFSET_MINUTES,
      },
    ]
    for (const row of shiftRows) {
      const startsAt = localDateToUtcIso(row.workingDate, '09:00', row.offsetMinutes)
      const endsAt = localDateToUtcIso(row.workingDate, '17:00', row.offsetMinutes)
      await client.query(
        `INSERT INTO public.attendance_occurrences (
           id, tenant_id, definition_id, definition_version, branch_id, user_id, name,
           working_date, end_date, time_zone, start_time, end_time,
           start_offset_minutes, end_offset_minutes, starts_at, ends_at,
           grace_minutes, policy_version, published_by, published_at
         ) VALUES (
           $1, $2, $3, 1, $4, $5, $6,
           $7::date, $7::date, $8, '09:00', '17:00',
           $9, $9, $10::timestamptz, $11::timestamptz,
           5, 1, $12, clock_timestamp()
         )`,
        [
          row.occurrenceId,
          tenantId,
          row.definitionId,
          row.branchId,
          row.userId,
          row.name,
          row.workingDate,
          row.timeZone,
          row.offsetMinutes,
          startsAt,
          endsAt,
          owner.id,
        ],
      )
    }

    // Approved leave on day2 for staffEast (leave_types, leave_allowances,
    // leave_requests, leave_dates).
    const leaveTypeId = randomUUID()
    const leaveRequestId = randomUUID()
    const leaveYear = Number(day2.slice(0, 4))
    await client.query(
      `INSERT INTO public.leave_types (
         id, tenant_id, name, paid, retired, created_by
       ) VALUES ($1, $2, 'T105 Annual Leave', true, false, $3)`,
      [leaveTypeId, tenantId, owner.id],
    )
    await client.query(
      `INSERT INTO public.leave_allowances (
         id, tenant_id, user_id, type_id, calendar_year, opening_days, created_by
       ) VALUES ($1, $2, $3, $4, $5, 10, $6)`,
      [randomUUID(), tenantId, staffEastId, leaveTypeId, leaveYear, owner.id],
    )
    await client.query(
      `INSERT INTO public.leave_requests (
         id, tenant_id, user_id, branch_id, type_id, type_name, paid,
         start_date, end_date, time_zone, state, version
       ) VALUES (
         $1, $2, $3, $4, $5, 'T105 Annual Leave', true,
         $6::date, $6::date, $7, 'approved', 2
       )`,
      [
        leaveRequestId,
        tenantId,
        staffEastId,
        company.branches.east.id,
        leaveTypeId,
        day2,
        TIMEZONE_KUWAIT,
      ],
    )
    await client.query(
      `INSERT INTO public.leave_dates (
         id, tenant_id, request_id, user_id, branch_id, day, occurrence_id,
         binding_revision, active
       ) VALUES ($1, $2, $3, $4, $5, $6::date, $7, 't105-binding-v1', true)`,
      [
        randomUUID(),
        tenantId,
        leaveRequestId,
        staffEastId,
        company.branches.east.id,
        day2,
        eastDay2OccurrenceId,
      ],
    )

    // 52 non-overlapping appointments on dayPaginate at East across 6 seeded staff.
    const slotsPerStaff = [9, 9, 9, 9, 8, 8]
    let created = 0
    for (let staffIndex = 0; staffIndex < paginateStaff.length; staffIndex += 1) {
      const staff = paginateStaff[staffIndex]
      for (let slotIndex = 0; slotIndex < slotsPerStaff[staffIndex]; slotIndex += 1) {
        const hour = 8 + slotIndex
        const scheduledTime = `${String(hour).padStart(2, '0')}:00`
        const startsAt = localDateToUtcIso(dayPaginate, scheduledTime, KUWAIT_OFFSET_MINUTES)
        const blockedUntil = new Date(Date.parse(startsAt) + 20 * 60_000).toISOString()
        const appointmentId = randomUUID()
        await client.query(
          `INSERT INTO public.service_appointments (
             id, tenant_id, branch_id, staff_user_id, customer_id, created_by,
             version, status, scheduled_date, scheduled_time, time_zone,
             offset_minutes, starts_at, duration_minutes, buffer_minutes, blocked_until
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             1, 'scheduled', $7::date, $8, $9,
             $10, $11::timestamptz, 20, 0, $12::timestamptz
           )`,
          [
            appointmentId,
            tenantId,
            company.branches.east.id,
            staff.id,
            company.customer.id,
            owner.id,
            dayPaginate,
            scheduledTime,
            TIMEZONE_KUWAIT,
            KUWAIT_OFFSET_MINUTES,
            startsAt,
            blockedUntil,
          ],
        )
        await client.query(
          `INSERT INTO public.service_appointment_lines (
             tenant_id, appointment_id, item_id, position, service_name,
             duration_minutes, buffer_minutes
           ) VALUES ($1, $2, $3, 1, $4, 20, 0)`,
          [tenantId, appointmentId, serviceAId, serviceAName],
        )
        await client.query(
          `INSERT INTO public.service_appointment_events (
             tenant_id, appointment_id, version, actor_id, branch_id, staff_user_id,
             status, starts_at, blocked_until, kind
           ) VALUES (
             $1, $2, 1, $3, $4, $5,
             'scheduled', $6::timestamptz, $7::timestamptz, 'created'
           )`,
          [
            tenantId,
            appointmentId,
            owner.id,
            company.branches.east.id,
            staff.id,
            startsAt,
            blockedUntil,
          ],
        )
        created += 1
      }
    }
    if (created !== 52) throw new Error(`Expected 52 seeded appointments, got ${created}.`)
  })

  return {
    serviceAId,
    serviceBId,
    serviceAName,
    serviceBName,
    staffEast: { id: staffEastId, fullName: staffEastFullName },
    staffWest: { id: staffWestId, fullName: staffWestFullName },
    raceStaffEast: { id: paginateStaff[0].id, fullName: paginateStaff[0].fullName },
    paginateStaff,
    eastOnlyMgr,
    raceManager,
    day1,
    day2,
    dayPaginate,
    westOccurrenceId,
  }
}

// ============================================================================
// Test 1 — T089 staff scope performance + concurrent 409
// ============================================================================

test('T089: /c/[slug]/settings/staff UserScopeSection p95 <= 2.0s over 30 warm openings per locale (50 staff, 2 branches) + true concurrent 409', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('ar-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const controlBefore = await captureControlCompanySnapshot(
      poolHandle.pool,
      dataset.companyB.id,
    )
    const seededStaff = await seedT089Staff(poolHandle.pool, company)
    const targetUser = company.personas.branchManager
    const conflictUser = seededStaff[0]
    const staffCount = await countActiveStaff(poolHandle.pool, company.id)
    const branchCount = await countActiveBranches(poolHandle.pool, company.id)
    expect(staffCount).toBe(50)
    expect(branchCount).toBe(2)

    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug
    const tenantId = company.id

    const localeLabels = {
      ar: {
        edit: 'تعديل',
        close: 'إغلاق النافذة',
        branchesLabel: 'فروع محددة',
      },
      en: {
        edit: 'Edit',
        close: 'Close dialog',
        branchesLabel: 'Chosen branches',
      },
    } as const

    const perLocale: Record<
      'ar' | 'en',
      {
        readonly coldMs: number
        readonly sortedWarmMs: readonly number[]
        readonly p95Ms: number
        readonly routeBreakdown: {
          readonly cold: { readonly scopeMs: number; readonly activitiesMs: number; readonly branchesMs: number }
          readonly warmP95Ms: { readonly scopeMs: number; readonly activitiesMs: number; readonly branchesMs: number }
        }
      }
    > = {
      ar: {
        coldMs: 0,
        sortedWarmMs: [],
        p95Ms: 0,
        routeBreakdown: {
          cold: { scopeMs: 0, activitiesMs: 0, branchesMs: 0 },
          warmP95Ms: { scopeMs: 0, activitiesMs: 0, branchesMs: 0 },
        },
      },
      en: {
        coldMs: 0,
        sortedWarmMs: [],
        p95Ms: 0,
        routeBreakdown: {
          cold: { scopeMs: 0, activitiesMs: 0, branchesMs: 0 },
          warmP95Ms: { scopeMs: 0, activitiesMs: 0, branchesMs: 0 },
        },
      },
    }

    for (const locale of ['ar', 'en'] as const) {
      const labels = localeLabels[locale]
      await withActorPage({
        browser,
        baseURL,
        allowedOrigins,
        audit: egressAudit,
        tenantSlug: slug,
        tenantId,
        actor: company.personas.owner,
        locale,
        viewport: { width: 1440, height: 900 },
        run: async (page) => {
          if (locale === 'ar') {
            const probeBlocked = await probeBlockedExternalEgress(page, egressAudit)
            expect(probeBlocked).toBe(true)
          }
          await page.goto(`${baseURL}/c/${slug}/settings/staff`, {
            waitUntil: 'domcontentloaded',
          })
          await waitStaffRows(page)
          const editButton = staffRow(page, targetUser.fullName).getByRole('button', {
            name: labels.edit,
            exact: true,
          })

          const openAndMeasure = async (): Promise<{
            readonly elapsedMs: number
            readonly route: {
              readonly scopeMs: number
              readonly activitiesMs: number
              readonly branchesMs: number
            }
            readonly section: Locator
          }> => {
            const started = performance.now()
            let scopeMs = 0
            let activitiesMs = 0
            let branchesMs = 0
            const scopePromise = waitGetResponse(
              page,
              `/api/users/${targetUser.id}/scope`,
            ).then((response) => {
              scopeMs = Math.round(performance.now() - started)
              return response
            })
            const activitiesPromise = waitGetResponse(page, '/api/activities').then(
              (response) => {
                activitiesMs = Math.round(performance.now() - started)
                return response
              },
            )
            const branchesPromise = waitGetResponse(page, '/api/branches').then(
              (response) => {
                branchesMs = Math.round(performance.now() - started)
                return response
              },
            )
            await editButton.click()
            const [scopeRes, activitiesRes, branchesRes] = await Promise.all([
              scopePromise,
              activitiesPromise,
              branchesPromise,
            ])
            expect(scopeRes.status()).toBe(200)
            expect(activitiesRes.status()).toBe(200)
            expect(branchesRes.status()).toBe(200)
            const section = await waitScopeReady(page)
            await expect(section.getByText('EAST', { exact: true })).toBeVisible()
            await expect(section.getByText('WEST', { exact: true })).toBeVisible()
            await expect(section.locator('[role="checkbox"]')).toHaveCount(2)
            await expect(
              section.locator(
                '[role="checkbox"][aria-disabled="true"], [role="checkbox"][disabled], [role="checkbox"][data-disabled]',
              ),
            ).toHaveCount(0)
            const eastCheckbox = section
              .locator('label')
              .filter({ hasText: 'EAST' })
              .locator('[role="checkbox"]')
            await expect(eastCheckbox).toHaveCount(1)
            await expect(eastCheckbox).toBeVisible()
            await expect
              .poll(() =>
                eastCheckbox.evaluate(
                  (el) =>
                    el.getAttribute('aria-checked') === 'true' || el.hasAttribute('data-checked'),
                ),
              )
              .toBe(true)
            const elapsedMs = Math.round(performance.now() - started)
            return {
              elapsedMs,
              route: { scopeMs, activitiesMs, branchesMs },
              section,
            }
          }

          // Cold opening: recorded separately and excluded from the 30 warm openings.
          const cold = await openAndMeasure()
          const coldSection = cold.section
          await expect(coldSection.getByText(labels.branchesLabel, { exact: true })).toBeVisible()
          await coldSection.locator('[role="radio"]').nth(2).click()
          await expect(coldSection.getByText('EAST', { exact: true })).toBeVisible()
          await expect(coldSection.getByText('WEST', { exact: true })).toBeVisible()
          const branchCheckboxes = coldSection.locator('[role="checkbox"]')
          await expect(branchCheckboxes).toHaveCount(2)
          await expect(
            coldSection.locator(
              '[role="checkbox"][aria-disabled="true"], [role="checkbox"][disabled], [role="checkbox"][data-disabled]',
            ),
          ).toHaveCount(0)
          const westCheckbox = coldSection
            .locator('label')
            .filter({ hasText: 'WEST' })
            .locator('[role="checkbox"]')
          await expect(westCheckbox).toHaveCount(1)
          await expect(westCheckbox).toBeVisible()
          await westCheckbox.click()
          await expect
            .poll(() =>
              westCheckbox.evaluate(
                (el) =>
                  el.getAttribute('aria-checked') === 'true' || el.hasAttribute('data-checked'),
              ),
            )
            .toBe(true)
          await closeStaffDialog(page, labels.close)

          // 1 warm-up opening (discarded).
          await openAndMeasure()
          await closeStaffDialog(page, labels.close)

          // 30 warm openings.
          const warmElapsed: number[] = []
          const warmRoutes: Array<{
            readonly scopeMs: number
            readonly activitiesMs: number
            readonly branchesMs: number
          }> = []
          for (let index = 0; index < 30; index += 1) {
            const opening = await openAndMeasure()
            warmElapsed.push(opening.elapsedMs)
            warmRoutes.push(opening.route)
            await closeStaffDialog(page, labels.close)
          }

          const sortedWarm = [...warmElapsed].sort((left, right) => left - right)
          expect(sortedWarm).toHaveLength(30)
          const p95Ms = sortedWarm[28]
          expect(
            p95Ms,
            `Warm scope opening p95 (sorted[28]) for ${locale} was ${p95Ms}ms (budget 2000ms).`,
          ).toBeLessThanOrEqual(2000)

          const routeP95 = (values: readonly number[]): number => {
            const sortedValues = [...values].sort((left, right) => left - right)
            return sortedValues[28]
          }
          perLocale[locale] = {
            coldMs: cold.elapsedMs,
            sortedWarmMs: sortedWarm,
            p95Ms,
            routeBreakdown: {
              cold: cold.route,
              warmP95Ms: {
                scopeMs: routeP95(warmRoutes.map((row) => row.scopeMs)),
                activitiesMs: routeP95(warmRoutes.map((row) => row.activitiesMs)),
                branchesMs: routeP95(warmRoutes.map((row) => row.branchesMs)),
              },
            },
          }
        },
      })
    }

    // True concurrent 409 (USER_CONFLICT): browser holds a stale expectedUpdatedAt.
    let concurrent409Verified = false
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: company.personas.owner,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        await page.goto(`${baseURL}/c/${slug}/settings/staff`, {
          waitUntil: 'domcontentloaded',
        })
        await waitStaffRows(page)
        const conflictEdit = staffRow(page, conflictUser.fullName).getByRole('button', {
          name: 'Edit',
          exact: true,
        })
        await conflictEdit.click()
        const section = await waitScopeReady(page)

        const usersResult = await apiJson(
          page,
          'GET',
          `${baseURL}/api/users`,
          allowedOrigins,
          egressAudit,
        )
        expect(usersResult.status).toBe(200)
        const users = asArray(usersResult.json, 'users').map((entry) => asRecord(entry, 'user'))
        const conflictRow = users.find((entry) => entry.id === conflictUser.id)
        const currentUpdatedAt = asString(
          asRecord(conflictRow, 'conflictUser').updatedAt,
          'conflictUser.updatedAt',
        )

        const secondWriter = await apiJson(
          page,
          'PUT',
          `${baseURL}/api/users/${conflictUser.id}/scope`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              accessMode: 'scoped',
              activityIds: [],
              branchIds: [company.branches.east.id],
              expectedUpdatedAt: currentUpdatedAt,
            },
          },
        )
        expect(
          secondWriter.status,
          `Second scope writer must succeed: ${JSON.stringify(secondWriter.json)}`,
        ).toBe(200)

        await expect(section.getByText('Chosen branches', { exact: true })).toBeVisible()
        await section.locator('[role="radio"]').nth(2).click()
        const saveButton = section.getByRole('button', { name: 'Save', exact: true })
        await expect(saveButton).toBeEnabled()
        const putScopePromise = page.waitForResponse((response) => {
          try {
            const url = new URL(response.url())
            return (
              url.pathname === `/api/users/${conflictUser.id}/scope` &&
              response.request().method() === 'PUT'
            )
          } catch {
            return false
          }
        })
        await saveButton.click()
        const conflictResponse = await putScopePromise
        expect(conflictResponse.status()).toBe(409)
        const conflictBody = asRecord(await conflictResponse.json(), 'scopeConflict')
        expect(conflictBody.reason).toBe('USER_CONFLICT')
        await expect(section.getByRole('alert')).toHaveText(
          'This staff member was modified by another user. Refresh and try again.',
        )
        concurrent409Verified = true
      },
    })

    expect(concurrent409Verified).toBe(true)
    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    const evidence = {
      baselineSha,
      staffCount,
      branchCount,
      locales: perLocale,
      concurrent409Verified,
    }
    const evidencePath = testInfo.outputPath('salon-t089-staff-scope-perf-evidence.json')
    mkdirSync(dirname(evidencePath), { recursive: true })
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8')
  } finally {
    try {
      if (dataset !== null) {
        await teardownSalonClosureDataset(poolHandle, dataset)
      }
    } finally {
      await poolHandle.end()
    }
  }
})

// ============================================================================
// Test 2 — T105 4.10 appointments remaining checks
// ============================================================================

test('T105: 4.10 Appointments Per Staff remaining checks (dual-TZ AC8, multi-service AC10, single-branch AC14, off-shift/leave/TZ AC15, /appointments 404 AC16, 1024px layout, EN 503 banner, >50 pagination)', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('ar-1024')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const controlBefore = await captureControlCompanySnapshot(
      poolHandle.pool,
      dataset.companyB.id,
    )
    const seed = await seedT105(poolHandle.pool, dataset)
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug
    const tenantId = company.id
    const eastId = company.branches.east.id
    const westId = company.branches.west.id
    const customerId = company.customer.id
    const owner = company.personas.owner

    const auditRecords: ViewportMeasurementRecord[] = []

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const probeBlocked = await probeBlockedExternalEgress(page, egressAudit)
        expect(probeBlocked).toBe(true)

        // AC16: old workshop appointments route is 404 on a salon; service appointments is 200.
        const oldAppointments = await apiJson(
          page,
          'GET',
          `${baseURL}/c/${slug}/appointments`,
          allowedOrigins,
          egressAudit,
        )
        expect(oldAppointments.status).toBe(404)
        const serviceAppointmentsPage = await apiJson(
          page,
          'GET',
          `${baseURL}/c/${slug}/service-appointments`,
          allowedOrigins,
          egressAudit,
        )
        expect(serviceAppointmentsPage.status).toBe(200)

        // AC15: off-shift on day1 (20:00) refused.
        const offShift = await postBookingPreview(page, baseURL, allowedOrigins, egressAudit, {
          branchId: eastId,
          staffUserId: seed.staffEast.id,
          customerId,
          serviceItemIds: [seed.serviceAId],
          scheduledDate: seed.day1,
          scheduledTime: '20:00',
        })
        expect(offShift.status).toBe(409)
        expect(asRecord(offShift.json, 'offShift').code).toBe('STAFF_UNAVAILABLE')

        // AC15: approved leave on day2 (10:00) refused.
        const onLeave = await postBookingPreview(page, baseURL, allowedOrigins, egressAudit, {
          branchId: eastId,
          staffUserId: seed.staffEast.id,
          customerId,
          serviceItemIds: [seed.serviceAId],
          scheduledDate: seed.day2,
          scheduledTime: '10:00',
        })
        expect(onLeave.status).toBe(409)
        expect(asRecord(onLeave.json, 'onLeave').code).toBe('STAFF_UNAVAILABLE')

        // AC15: West preview exposes distinct tenant timeZone vs branchTimeZone.
        const westPreview = await postBookingPreview(
          page,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: westId,
            staffUserId: seed.staffWest.id,
            customerId,
            serviceItemIds: [seed.serviceAId],
            scheduledDate: seed.day1,
            scheduledTime: '12:00',
          },
        )
        expect(westPreview.status).toBe(200)
        const westPreviewJson = asRecord(westPreview.json, 'westPreview')
        expect(westPreviewJson.timeZone).toBe(TIMEZONE_KUWAIT)
        expect(westPreviewJson.branchTimeZone).toBe(TIMEZONE_DUBAI)
        expect(westPreviewJson.timeZone).not.toBe(westPreviewJson.branchTimeZone)

        // AC8: dual timezone proof. West shift 09:00 Asia/Dubai starts 05:00Z,
        // so 10:00 Dubai is 06:00Z; Kuwait 10:00 resolves to 07:00Z.
        const westShiftProof = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const result = await client.query<{
            time_zone: string
            start_offset_minutes: number
            starts_at: Date
          }>(
            `SELECT time_zone, start_offset_minutes, starts_at
             FROM public.attendance_occurrences
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, seed.westOccurrenceId],
          )
          const row = result.rows[0]
          if (!row) throw new Error('Seeded West shift occurrence was not found.')
          return row
        })
        expect(westShiftProof.time_zone).toBe(TIMEZONE_DUBAI)
        expect(westShiftProof.start_offset_minutes).toBe(DUBAI_OFFSET_MINUTES)
        const westStartsAt = new Date(westShiftProof.starts_at).toISOString()
        expect(westStartsAt).toBe(`${seed.day1}T05:00:00.000Z`)
        const tenAmDubai = new Date(Date.parse(westStartsAt) + 60 * 60_000).toISOString()
        expect(tenAmDubai).toBe(`${seed.day1}T06:00:00.000Z`)

        // AC10: multi-service UI booking (SvcA 30+10 and SvcB 20+5 => 50m/65m).
        await page.goto(`${baseURL}/c/${slug}/service-appointments`, {
          waitUntil: 'domcontentloaded',
        })
        await page
          .getByRole('heading', { level: 1, name: 'Service appointments' })
          .waitFor({ state: 'visible', timeout: 15_000 })
        await page.getByRole('button', { name: 'New appointment', exact: true }).click()
        const dialog = page.locator('[role="dialog"]')
        await expect(dialog).toBeVisible()
        await fillBookingEditor({
          page,
          dialog,
          staffName: seed.staffEast.fullName,
          customerName: company.customer.name,
          serviceNames: [seed.serviceAName, seed.serviceBName],
          date: seed.day1,
          time: '12:00',
        })
        const previewPromise = waitPostResponse(page, '/api/service-appointments/preview')
        await dialog.getByRole('button', { name: 'Preview', exact: true }).click()
        const previewRes = await previewPromise
        expect(previewRes.status()).toBe(200)
        expect(
          asRecord(previewRes.request().postDataJSON(), 'ac10PreviewRequest').scheduledTime,
        ).toBe('12:00')
        const previewJson = asRecord(await previewRes.json(), 'uiBookingPreview')
        const uiStartsAt = asString(previewJson.startsAt, 'uiBookingPreview.startsAt')
        const uiServiceEndsAt = asString(
          previewJson.serviceEndsAt,
          'uiBookingPreview.serviceEndsAt',
        )
        const uiBlockedUntil = asString(previewJson.blockedUntil, 'uiBookingPreview.blockedUntil')
        expect(asNumber(previewJson.durationMinutes, 'uiBookingPreview.durationMinutes')).toBe(50)
        expect(asNumber(previewJson.bufferMinutes, 'uiBookingPreview.bufferMinutes')).toBe(15)
        expect(Date.parse(uiServiceEndsAt) - Date.parse(uiStartsAt)).toBe(50 * 60_000)
        expect(Date.parse(uiBlockedUntil) - Date.parse(uiStartsAt)).toBe(65 * 60_000)
        expect(previewJson.timeZone).toBe(TIMEZONE_KUWAIT)
        expect(previewJson.branchTimeZone).toBe(TIMEZONE_KUWAIT)
        const startParagraph = dialog.locator('p', { hasText: 'Start' })
        await expect(startParagraph).toContainText('12:00')
        await expect(startParagraph).toContainText('Asia/Kuwait')
        const finishParagraph = dialog.locator('p', { hasText: 'Customer finish' })
        await expect(finishParagraph).toContainText('12:50')
        await expect(finishParagraph).not.toContainText('13:05')
        const releaseParagraph = dialog.locator('p', { hasText: 'Staff release' })
        await expect(releaseParagraph).toContainText('13:05')
        await expect(releaseParagraph).not.toContainText('12:50')
        await expect(dialog).toContainText(
          'Preview only. Availability is checked again when you save.',
        )
        const uiSavePromise = waitPostResponse(page, '/api/service-appointments')
        await dialog.getByRole('button', { name: 'Save', exact: true }).click()
        const uiSaveRes = await uiSavePromise
        expect(uiSaveRes.status()).toBe(201)
        const uiSaved = asRecord(await uiSaveRes.json(), 'uiBookingCreate')
        expect(asString(uiSaved.id, 'uiBookingCreate.id')).toMatch(UUID_PATTERN)
        await expect(page.locator('[role="dialog"]')).toHaveCount(0)

        // AC8: East base booking + overlap refusal (10:00 Kuwait = 07:00Z).
        const eastBase = await previewAndCreateBookingApi(
          page,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: eastId,
            staffUserId: seed.staffEast.id,
            customerId,
            serviceItemIds: [seed.serviceAId],
            scheduledDate: seed.day1,
            scheduledTime: '10:00',
          },
        )
        expect(eastBase.createStatus).toBe(201)
        expect(asString(eastBase.previewJson.startsAt, 'eastPreview.startsAt')).toBe(
          `${seed.day1}T07:00:00.000Z`,
        )
        expect(eastBase.previewJson.timeZone).toBe(TIMEZONE_KUWAIT)
        const eastOverlap = await postBookingPreview(
          page,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: eastId,
            staffUserId: seed.staffEast.id,
            customerId,
            serviceItemIds: [seed.serviceAId],
            scheduledDate: seed.day1,
            scheduledTime: '10:20',
          },
        )
        expect(eastOverlap.status).toBe(409)
        expect(asRecord(eastOverlap.json, 'eastOverlap').code).toBe('STAFF_UNAVAILABLE')

        // AC8: West base booking + overlap refusal (branch zone Asia/Dubai).
        const westBase = await previewAndCreateBookingApi(
          page,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: westId,
            staffUserId: seed.staffWest.id,
            customerId,
            serviceItemIds: [seed.serviceAId],
            scheduledDate: seed.day1,
            scheduledTime: '10:00',
          },
        )
        expect(westBase.createStatus).toBe(201)
        expect(westBase.previewJson.branchTimeZone).toBe(TIMEZONE_DUBAI)
        expect(westBase.previewJson.timeZone).toBe(TIMEZONE_KUWAIT)
        expect(asString(westBase.previewJson.startsAt, 'westBase.startsAt')).toBe(
          `${seed.day1}T07:00:00.000Z`,
        )
        const westOverlap = await postBookingPreview(
          page,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: westId,
            staffUserId: seed.staffWest.id,
            customerId,
            serviceItemIds: [seed.serviceAId],
            scheduledDate: seed.day1,
            scheduledTime: '10:20',
          },
        )
        expect(westOverlap.status).toBe(409)
        expect(asRecord(westOverlap.json, 'westOverlap').code).toBe('STAFF_UNAVAILABLE')

        // AC8: true simultaneous same-slot race from two distinct authenticated
        // sessions (owner + company-scoped raceManager), in both East and West.
        const raceContext = await createIsolatedContext(
          browser,
          baseURL,
          allowedOrigins,
          egressAudit,
        )
        try {
          const racePage = await raceContext.newPage()
          await loginAsSalonPersona(
            racePage,
            baseURL,
            slug,
            tenantId,
            seed.raceManager,
            'en',
            allowedOrigins,
            egressAudit,
          )

          const runSameSlotRace = async (input: BookingInput) => {
            const [previewA, previewB] = await Promise.all([
              postBookingPreview(page, baseURL, allowedOrigins, egressAudit, input),
              postBookingPreview(racePage, baseURL, allowedOrigins, egressAudit, input),
            ])
            expect(previewA.status, 'session A preview').toBe(200)
            expect(previewB.status, 'session B preview').toBe(200)
            const revisionA = asString(
              asRecord(previewA.json, 'racePreviewA').previewRevision,
              'racePreviewA.previewRevision',
            )
            const revisionB = asString(
              asRecord(previewB.json, 'racePreviewB').previewRevision,
              'racePreviewB.previewRevision',
            )
            const startsAt = asString(
              asRecord(previewA.json, 'racePreviewA').startsAt,
              'racePreviewA.startsAt',
            )
            const [raceA, raceB] = await Promise.all([
              createBookingApi(page, baseURL, allowedOrigins, egressAudit, {
                ...input,
                previewRevision: revisionA,
              }),
              createBookingApi(racePage, baseURL, allowedOrigins, egressAudit, {
                ...input,
                previewRevision: revisionB,
              }),
            ])
            const statuses = [raceA.status, raceB.status].sort((left, right) => left - right)
            expect(statuses).toEqual([201, 409])
            const loser = raceA.status === 409 ? raceA : raceB
            const winner = raceA.status === 201 ? raceA : raceB
            expect(asRecord(loser.json, 'raceLoser').code).toBe('STAFF_UNAVAILABLE')
            const winnerId = asString(
              asRecord(winner.json, 'raceWinner').id,
              'raceWinner.id',
            )
            expect(winnerId).toMatch(UUID_PATTERN)
            return { winnerId, startsAt }
          }

          // East race: 13:00 tenant time (Asia/Kuwait) => 10:00Z, on the race shift.
          const eastRace = await runSameSlotRace({
            branchId: eastId,
            staffUserId: seed.raceStaffEast.id,
            customerId,
            serviceItemIds: [seed.serviceAId],
            scheduledDate: seed.day1,
            scheduledTime: '13:00',
          })
          expect(eastRace.startsAt).toBe(`${seed.day1}T10:00:00.000Z`)

          // West race: 13:00 tenant time (Asia/Kuwait) => 10:00Z = 14:00 Asia/Dubai.
          const westRace = await runSameSlotRace({
            branchId: westId,
            staffUserId: seed.staffWest.id,
            customerId,
            serviceItemIds: [seed.serviceAId],
            scheduledDate: seed.day1,
            scheduledTime: '13:00',
          })
          expect(westRace.startsAt).toBe(`${seed.day1}T10:00:00.000Z`)

          // Verify West bookings' startsAt directly from the API responses and
          // the persisted agenda row, not from recomputed seed values.
          const westAgenda = await apiJson(
            page,
            'GET',
            `${baseURL}/api/service-appointments?branchId=${westId}&day=${seed.day1}`,
            allowedOrigins,
            egressAudit,
          )
          expect(westAgenda.status).toBe(200)
          const westRows = asArray(
            asRecord(westAgenda.json, 'westAgenda').rows,
            'westAgenda.rows',
          ).map((row) => asRecord(row, 'westAgendaRow'))
          const westBaseId = asString(westBase.createJson.id, 'westBase.create.id')
          const westBaseRow = westRows.find((row) => row.id === westBaseId)
          expect(westBaseRow, 'westBase row must be in West agenda').toBeDefined()
          expect(
            new Date(asString(westBaseRow?.startsAt, 'westBaseRow.startsAt')).toISOString(),
          ).toBe(`${seed.day1}T07:00:00.000Z`)
          const westRaceRow = westRows.find((row) => row.id === westRace.winnerId)
          expect(westRaceRow, 'westRace winner row must be in West agenda').toBeDefined()
          expect(
            new Date(asString(westRaceRow?.startsAt, 'westRaceRow.startsAt')).toISOString(),
          ).toBe(`${seed.day1}T10:00:00.000Z`)

          // AC8: shift-boundary timezone contract (scheduledTime is interpreted
          // in the tenant zone Asia/Kuwait UTC+03:00; shift bounds use branch zone).
          // 08:00 Kuwait = 05:00Z = 09:00 Dubai => West shift (09:00-17:00 Dubai)
          // accepts, East shift (09:00-17:00 Kuwait = 06:00Z-14:00Z) refuses.
          const westEarly = await previewAndCreateBookingApi(
            page,
            baseURL,
            allowedOrigins,
            egressAudit,
            {
              branchId: westId,
              staffUserId: seed.staffWest.id,
              customerId,
              serviceItemIds: [seed.serviceAId],
              scheduledDate: seed.day1,
              scheduledTime: '08:00',
            },
          )
          expect(westEarly.previewStatus).toBe(200)
          expect(westEarly.createStatus).toBe(201)
          expect(asString(westEarly.previewJson.startsAt, 'westEarly.startsAt')).toBe(
            `${seed.day1}T05:00:00.000Z`,
          )
          const eastEarly = await postBookingPreview(
            page,
            baseURL,
            allowedOrigins,
            egressAudit,
            {
              branchId: eastId,
              staffUserId: seed.staffEast.id,
              customerId,
              serviceItemIds: [seed.serviceAId],
              scheduledDate: seed.day1,
              scheduledTime: '08:00',
            },
          )
          expect(eastEarly.status).toBe(409)
          expect(asRecord(eastEarly.json, 'eastEarly').code).toBe('STAFF_UNAVAILABLE')

          // 16:00 Kuwait = 13:00Z = 17:00 Dubai => East shift accepts,
          // West shift (ends 17:00 Dubai = 13:00Z) refuses.
          const eastLate = await previewAndCreateBookingApi(
            page,
            baseURL,
            allowedOrigins,
            egressAudit,
            {
              branchId: eastId,
              staffUserId: seed.staffEast.id,
              customerId,
              serviceItemIds: [seed.serviceAId],
              scheduledDate: seed.day1,
              scheduledTime: '16:00',
            },
          )
          expect(eastLate.previewStatus).toBe(200)
          expect(eastLate.createStatus).toBe(201)
          expect(asString(eastLate.previewJson.startsAt, 'eastLate.startsAt')).toBe(
            `${seed.day1}T13:00:00.000Z`,
          )
          const westLate = await postBookingPreview(
            page,
            baseURL,
            allowedOrigins,
            egressAudit,
            {
              branchId: westId,
              staffUserId: seed.staffWest.id,
              customerId,
              serviceItemIds: [seed.serviceAId],
              scheduledDate: seed.day1,
              scheduledTime: '16:00',
            },
          )
          expect(westLate.status).toBe(409)
          expect(asRecord(westLate.json, 'westLate').code).toBe('STAFF_UNAVAILABLE')
        } finally {
          await raceContext.close()
        }

        // > 50 pagination API: pageSize=50 returns 50 + nextCursor, page 2 returns 2 + null.
        const pageOne = await apiJson(
          page,
          'GET',
          `${baseURL}/api/service-appointments?branchId=${eastId}&day=${seed.dayPaginate}&pageSize=50`,
          allowedOrigins,
          egressAudit,
        )
        expect(pageOne.status).toBe(200)
        const pageOneJson = asRecord(pageOne.json, 'paginationPageOne')
        const pageOneRows = asArray(pageOneJson.rows, 'paginationPageOne.rows').map((row) =>
          asRecord(row, 'paginationRow'),
        )
        expect(pageOneRows).toHaveLength(50)
        const nextCursor = asString(pageOneJson.nextCursor, 'paginationPageOne.nextCursor')
        expect(nextCursor.length).toBeGreaterThan(0)
        const pageTwo = await apiJson(
          page,
          'GET',
          `${baseURL}/api/service-appointments?branchId=${eastId}&day=${seed.dayPaginate}&pageSize=50&cursor=${encodeURIComponent(nextCursor)}`,
          allowedOrigins,
          egressAudit,
        )
        expect(pageTwo.status).toBe(200)
        const pageTwoJson = asRecord(pageTwo.json, 'paginationPageTwo')
        const pageTwoRows = asArray(pageTwoJson.rows, 'paginationPageTwo.rows').map((row) =>
          asRecord(row, 'paginationRow'),
        )
        expect(pageTwoRows).toHaveLength(2)
        expect(pageTwoJson.nextCursor).toBeNull()
        const allIds = new Set<string>()
        for (const row of [...pageOneRows, ...pageTwoRows]) {
          allIds.add(asString(row.id, 'paginationRow.id'))
        }
        expect(allIds.size).toBe(52)

        // > 50 pagination UI: Load more loads the remaining 2 rows and disappears.
        await page.goto(`${baseURL}/c/${slug}/service-appointments`, {
          waitUntil: 'domcontentloaded',
        })
        await page
          .getByRole('heading', { level: 1, name: 'Service appointments' })
          .waitFor({ state: 'visible', timeout: 15_000 })
        const main = page.locator('div.p-5 > main')
        await expect(main).toHaveCount(1)
        const paginateFirstPage = page.waitForResponse((response) => {
          try {
            const url = new URL(response.url())
            return (
              url.pathname === '/api/service-appointments' &&
              response.request().method() === 'GET' &&
              url.searchParams.get('day') === seed.dayPaginate &&
              url.searchParams.get('branchId') === eastId &&
              url.searchParams.get('cursor') === null
            )
          } catch {
            return false
          }
        })
        await fillDateSpinbuttons(page, fieldByLabel(main, 'Branch date'), seed.dayPaginate, 'en')
        const paginateFirstRes = await paginateFirstPage
        expect(paginateFirstRes.status()).toBe(200)
        const agendaSection = main.locator('section[aria-label="Appointments agenda"]')
        const agendaRows = agendaSection.locator('table tbody tr')
        await expect(agendaRows).toHaveCount(50, { timeout: 15_000 })
        const loadMore = agendaSection.getByRole('button', { name: 'Load more', exact: true })
        await expect(loadMore).toBeVisible()
        const paginateSecondPage = page.waitForResponse((response) => {
          try {
            const url = new URL(response.url())
            return (
              url.pathname === '/api/service-appointments' &&
              response.request().method() === 'GET' &&
              url.searchParams.get('day') === seed.dayPaginate &&
              url.searchParams.get('branchId') === eastId &&
              url.searchParams.get('cursor') !== null
            )
          } catch {
            return false
          }
        })
        await loadMore.click()
        const paginateSecondRes = await paginateSecondPage
        expect(paginateSecondRes.status()).toBe(200)
        await expect(agendaRows).toHaveCount(52, { timeout: 15_000 })
        await expect(agendaSection.getByRole('button', { name: 'Load more', exact: true })).toHaveCount(0)

        // English 503 BOOKING_PAYROLL_CLOSING banner + same-key retry -> 201.
        await page.goto(`${baseURL}/c/${slug}/service-appointments`, {
          waitUntil: 'domcontentloaded',
        })
        await page
          .getByRole('heading', { level: 1, name: 'Service appointments' })
          .waitFor({ state: 'visible', timeout: 15_000 })
        await page.getByRole('button', { name: 'New appointment', exact: true }).click()
        const retryDialog = page.locator('[role="dialog"]')
        await expect(retryDialog).toBeVisible()
        await fillBookingEditor({
          page,
          dialog: retryDialog,
          staffName: seed.staffEast.fullName,
          customerName: company.customer.name,
          serviceNames: [seed.serviceAName],
          date: seed.day1,
          time: '14:00',
        })
        const retryPreviewPromise = waitPostResponse(page, '/api/service-appointments/preview')
        await retryDialog.getByRole('button', { name: 'Preview', exact: true }).click()
        const retryPreviewRes = await retryPreviewPromise
        expect(retryPreviewRes.status()).toBe(200)
        expect(
          asRecord(retryPreviewRes.request().postDataJSON(), 'retryPreviewRequest').scheduledTime,
        ).toBe('14:00')
        const seenKeys: string[] = []
        let interceptedOnce = false
        const expectedOrigin = new URL(baseURL).origin
        const createUrlPredicate = (url: URL): boolean =>
          url.origin === expectedOrigin && url.pathname === '/api/service-appointments'
        const routeHandler = async (route: Route): Promise<void> => {
          if (route.request().method() !== 'POST') {
            await route.fallback()
            return
          }
          seenKeys.push(route.request().headers()['idempotency-key'] ?? '')
          if (!interceptedOnce) {
            interceptedOnce = true
            await route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({ code: 'BOOKING_PAYROLL_CLOSING' }),
            })
            return
          }
          await route.fallback()
        }
        await page.route(createUrlPredicate, routeHandler)
        try {
          await retryDialog.getByRole('button', { name: 'Save', exact: true }).click()
          await expect(retryDialog.getByRole('alert')).toHaveText('Payroll is closing. Try again.')
          const retryButton = retryDialog.getByRole('button', {
            name: 'Retry the same request',
            exact: true,
          })
          await expect(retryButton).toBeVisible()
          expect(seenKeys.length).toBe(1)
          expect(seenKeys[0]).toMatch(UUID_PATTERN)
          const retryWritePromise = waitPostResponse(page, '/api/service-appointments')
          await retryButton.click()
          const retryWriteRes = await retryWritePromise
          expect(retryWriteRes.status()).toBe(201)
          expect(seenKeys.length).toBeGreaterThanOrEqual(2)
          expect(seenKeys[1]).toBe(seenKeys[0])
          expect(retryWriteRes.request().headers()['idempotency-key']).toBe(seenKeys[0])
          await expect(page.locator('[role="dialog"]')).toHaveCount(0)
        } finally {
          await page.unroute(createUrlPredicate, routeHandler)
        }
      },
    })

    // AC14: single-branch scoped manager can use East only and UI lists East only.
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: seed.eastOnlyMgr,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const eastAgenda = await apiJson(
          page,
          'GET',
          `${baseURL}/api/service-appointments?branchId=${eastId}&day=${seed.day1}`,
          allowedOrigins,
          egressAudit,
        )
        expect(eastAgenda.status).toBe(200)
        const westAgenda = await apiJson(
          page,
          'GET',
          `${baseURL}/api/service-appointments?branchId=${westId}&day=${seed.day1}`,
          allowedOrigins,
          egressAudit,
        )
        expect([403, 404]).toContain(westAgenda.status)
        const westPreviewRefused = await postBookingPreview(
          page,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: westId,
            staffUserId: seed.staffWest.id,
            customerId,
            serviceItemIds: [seed.serviceAId],
            scheduledDate: seed.day1,
            scheduledTime: '10:00',
          },
        )
        expect([403, 404]).toContain(westPreviewRefused.status)

        await page.goto(`${baseURL}/c/${slug}/service-appointments`, {
          waitUntil: 'domcontentloaded',
        })
        await page
          .getByRole('heading', { level: 1, name: 'Service appointments' })
          .waitFor({ state: 'visible', timeout: 15_000 })
        const branchCombo = page.getByRole('combobox', { name: 'Branch', exact: true })
        await expect(branchCombo).toContainText('East')
        await branchCombo.click()
        const options = page.getByRole('option')
        await expect(options.filter({ hasText: 'East' })).toHaveCount(1)
        await expect(options.filter({ hasText: 'West' })).toHaveCount(0)
        await page.keyboard.press('Escape')
      },
    })

    // 1024px responsive audit in both ar RTL and en LTR (Constitution V policy).
    for (const locale of ['ar', 'en'] as const) {
      const auditLayout = closureLayout(`${locale}-1024`)
      const heading = locale === 'ar' ? 'مواعيد الخدمات' : 'Service appointments'
      const agendaLabel = locale === 'ar' ? 'جدول المواعيد' : 'Appointments agenda'
      const dayLabel = locale === 'ar' ? 'تاريخ الفرع' : 'Branch date'
      const headers =
        locale === 'ar'
          ? [
              'العميل',
              'الموظف',
              'الحالة',
              'البداية',
              'انتهاء خدمة العميل',
              'نهاية حجز الموظف',
              'التفاصيل',
            ]
          : [
              'Customer',
              'Employee',
              'Status',
              'Start',
              'Customer finish',
              'Staff release',
              'Details',
            ]
      const availability =
        locale === 'ar'
          ? 'تحقق من التوفر في نموذج الموعد قبل الحجز.'
          : 'Check availability in the editor before booking.'
      await withActorPage({
        browser,
        baseURL,
        allowedOrigins,
        audit: egressAudit,
        tenantSlug: slug,
        tenantId,
        actor: owner,
        locale,
        viewport: { width: 1024, height: 900 },
        run: async (page) => {
          await page.goto(`${baseURL}/c/${slug}/service-appointments`, {
            waitUntil: 'domcontentloaded',
          })
          await page
            .getByRole('heading', { level: 1, name: heading })
            .waitFor({ state: 'visible', timeout: 15_000 })
          const main = page.locator('div.p-5 > main')
          await expect(main).toHaveCount(1)
          const dayResponsePromise = page.waitForResponse((response) => {
            try {
              const url = new URL(response.url())
              return (
                url.pathname === '/api/service-appointments' &&
                response.request().method() === 'GET' &&
                url.searchParams.get('day') === seed.day1 &&
                url.searchParams.get('branchId') === eastId &&
                url.searchParams.get('cursor') === null
              )
            } catch {
              return false
            }
          })
          await fillDateSpinbuttons(page, fieldByLabel(main, dayLabel), seed.day1, locale)
          const dayResponse = await dayResponsePromise
          expect(dayResponse.status()).toBe(200)
          const agendaSection = page.locator(`section[aria-label="${agendaLabel}"]`)
          await expect(agendaSection).toBeVisible({ timeout: 15_000 })
          const agendaTable = agendaSection.locator('table')
          await expect(agendaTable).toBeVisible({ timeout: 15_000 })
          await expect(agendaTable.locator('thead th')).toHaveCount(7, { timeout: 15_000 })
          for (const header of headers) {
            await expect(
              agendaTable.getByRole('columnheader', { name: header, exact: true }),
            ).toBeVisible({ timeout: 15_000 })
          }
          await expect(agendaTable.locator('tbody tr').first()).toBeVisible({
            timeout: 15_000,
          })
          expect(await agendaTable.locator('tbody tr').count()).toBeGreaterThanOrEqual(1)
          await expect(page.getByText(availability)).toBeVisible({ timeout: 15_000 })
          const record = await auditSalonViewportSurface(page, {
            station: 'salon-4.10',
            screen: 'service-appointments',
            role: 'owner',
            layout: auditLayout,
            touchPolicy: 'constitution-v',
            currency: 'KWD',
            rootSelector: 'div.p-5 > main',
            noMonetaryValuesOnScreen: true,
            dateSelectors: [`section[aria-label="${agendaLabel}"] table tbody td bdi`],
            tables: [
              {
                name: 'service-appointments-agenda',
                selector: `section[aria-label="${agendaLabel}"] table`,
                containerSelector: `div[role="region"][aria-label="${agendaLabel}"]`,
                expectedHeaderCount: 7,
              },
            ],
            minExpectedControls: 1,
            keyboard: { maxTabs: 10, minExpectedTabStops: 2 },
            timeZone: TIMEZONE_KUWAIT,
          })
          auditRecords.push(record)
          expect(
            record.status,
            JSON.stringify({
              locale,
              width: record.width,
              rtl: record.rtl.reason,
              overflow: record.overflow.reason,
              touchTargets: record.touchTargets.reason,
              keyboard: record.keyboard.reason,
              formatting: record.formatting.reason,
            }),
          ).toBe('passed')
        },
      })
    }

    expect(auditRecords).toHaveLength(2)
    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    const evidencePath = testInfo.outputPath('salon-t105-410-evidence.json')
    mkdirSync(dirname(evidencePath), { recursive: true })
    writeSanitizedClosureEvidence(
      {
        baselineSha,
        viewports: auditRecords,
        generatedAt: new Date().toISOString(),
      },
      evidencePath,
    )
  } finally {
    try {
      if (dataset !== null) {
        await teardownSalonClosureDataset(poolHandle, dataset)
      }
    } finally {
      await poolHandle.end()
    }
  }
})

// ============================================================================
// Test 3 — 4.8 Non-device gaps: Dubai shifts, conflicts, replace/cancel,
// single clock_in/clock_out past corrections
// ============================================================================

test('4.8 Non-Device Gaps: Dubai TZ shifts, cross-branch shift conflict, shift replace & cancel, single clock_in & clock_out past corrections', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('ar-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const controlBefore = await captureControlCompanySnapshot(
      poolHandle.pool,
      dataset.companyB.id,
    )
    const tenantId = company.id
    const owner = company.personas.owner
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug
    const eastId = company.branches.east.id
    const westId = company.branches.west.id

    const passwordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
    const staffMultiId = randomUUID()
    const staffMultiFullName = 'T048 Staff Multi'
    const staffMultiEmail = `t048.staff.multi@${company.slug}.t048.e2e.test`.toLowerCase()
    await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      await insertActiveUserWithProfile(client, {
        id: staffMultiId,
        tenantId,
        email: staffMultiEmail,
        passwordHash,
        fullName: staffMultiFullName,
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T048-MULTI',
      })
    })

    const workingDate = civilDateInTz(TIMEZONE_DUBAI, 2)
    const pastDate = civilDateInTz(TIMEZONE_DUBAI, -2)

    const evidence: Record<string, unknown> = {
      baselineSha,
      generatedAt: new Date().toISOString(),
    }

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const probeBlocked = await probeBlockedExternalEgress(page, egressAudit)
        expect(probeBlocked).toBe(true)

        const putPolicy = async (
          data: Record<string, unknown>,
        ): Promise<JsonObject> => {
          const result = await apiJson(
            page,
            'PUT',
            `${baseURL}/api/attendance/policy`,
            allowedOrigins,
            egressAudit,
            { idempotencyKey: randomUUID(), data },
          )
          expect(
            result.status,
            `Policy update failed: ${JSON.stringify(result.json)}`,
          ).toBe(200)
          return asRecord(result.json, 'policyUpdate')
        }

        // Policy: grace 5 then lookback 7, reading current version first.
        const policyRead = await apiJson(
          page,
          'GET',
          `${baseURL}/api/attendance/policy`,
          allowedOrigins,
          egressAudit,
        )
        expect(policyRead.status).toBe(200)
        const policyBefore = asRecord(policyRead.json, 'policy')
        let policyVersion = asNumber(policyBefore.version, 'policy.version')
        const graceUpdate = await putPolicy({
          expectedVersion: policyVersion,
          graceMinutes: 5,
        })
        expect(graceUpdate.graceMinutes).toBe(5)
        policyVersion = asNumber(graceUpdate.version, 'policy.version')
        const lookbackUpdate = await putPolicy({
          expectedVersion: policyVersion,
          lookbackDays: 7,
        })
        expect(lookbackUpdate.lookbackDays).toBe(7)
        policyVersion = asNumber(lookbackUpdate.version, 'policy.version')
        expect(policyVersion).toBeGreaterThan(
          asNumber(policyBefore.version, 'policy.version'),
        )

        const putShift = async (
          branchId: string,
          name: string,
          startTime: string,
          endTime: string,
        ): Promise<{ readonly definitionId: string; readonly version: number }> => {
          const result = await apiJson(
            page,
            'PUT',
            `${baseURL}/api/attendance/shifts`,
            allowedOrigins,
            egressAudit,
            {
              idempotencyKey: randomUUID(),
              data: {
                branchId,
                expectedVersion: 0,
                retired: false,
                name,
                startTime,
                endTime,
              },
            },
          )
          expect(
            result.status,
            `Shift create failed: ${JSON.stringify(result.json)}`,
          ).toBe(200)
          const json = asRecord(result.json, 'shiftCreate')
          return {
            definitionId: asString(json.definitionId, 'shift.definitionId'),
            version: asNumber(json.version, 'shift.version'),
          }
        }

        const previewRoster = async (intent: JsonObject) =>
          apiJson(
            page,
            'POST',
            `${baseURL}/api/attendance/roster/preview`,
            allowedOrigins,
            egressAudit,
            { data: intent },
          )

        const commitRoster = async (intent: JsonObject, previewRevision: string) =>
          apiJson(
            page,
            'POST',
            `${baseURL}/api/attendance/roster`,
            allowedOrigins,
            egressAudit,
            {
              idempotencyKey: randomUUID(),
              data: { ...intent, previewRevision },
            },
          )

        const previewAndCommitRoster = async (intent: JsonObject) => {
          const preview = await previewRoster(intent)
          expect(
            preview.status,
            `Roster preview failed: ${JSON.stringify(preview.json)}`,
          ).toBe(200)
          const previewJson = asRecord(preview.json, 'rosterPreview')
          const previewRevision = asString(
            previewJson.previewRevision,
            'rosterPreview.previewRevision',
          )
          const commit = await commitRoster(intent, previewRevision)
          return { previewJson, commit }
        }

        // ------------------------------------------------------------------
        // 1. Dubai TZ (Asia/Dubai, UTC+04:00) shift definition & publish.
        // ------------------------------------------------------------------
        const westShift = await putShift(westId, 'T048 West Day', '10:00', '18:00')
        const westPublishIntent: JsonObject = {
          action: 'publish',
          branchId: westId,
          definitionId: westShift.definitionId,
          definitionVersion: westShift.version,
          date: workingDate,
          offsets: [],
          userIds: [staffMultiId],
        }
        const westPublished = await previewAndCommitRoster(westPublishIntent)
        expect(
          westPublished.commit.status,
          `Roster publish failed: ${JSON.stringify(westPublished.commit.json)}`,
        ).toBe(200)
        const westPublishedJson = asRecord(westPublished.commit.json, 'rosterPublish')
        const westOccurrenceIds = asArray(
          westPublishedJson.occurrenceIds,
          'rosterPublish.occurrenceIds',
        )
        expect(westOccurrenceIds).toHaveLength(1)
        const westOccurrenceId = asString(westOccurrenceIds[0], 'westOccurrenceId')
        const westPreviewOccurrence = asRecord(
          asArray(westPublished.previewJson.occurrences, 'westPreview.occurrences')[0],
          'westPreviewOccurrence',
        )
        expect(westPreviewOccurrence.timeZone).toBe(TIMEZONE_DUBAI)
        expect(
          asNumber(
            westPreviewOccurrence.startOffsetMinutes,
            'westPreviewOccurrence.startOffsetMinutes',
          ),
        ).toBe(DUBAI_OFFSET_MINUTES)
        expect(
          asNumber(
            westPreviewOccurrence.endOffsetMinutes,
            'westPreviewOccurrence.endOffsetMinutes',
          ),
        ).toBe(DUBAI_OFFSET_MINUTES)

        await page.goto(`${baseURL}/c/${slug}/attendance/roster`, {
          waitUntil: 'domcontentloaded',
        })
        await page
          .getByRole('heading', { level: 1, name: 'Manage shifts' })
          .waitFor({ state: 'visible', timeout: 15_000 })
        await page.getByRole('button', { name: /^West/ }).click()
        await expect(page.getByText('T048 West Day').first()).toBeVisible({
          timeout: 20_000,
        })
        await expect(page.getByText('UTC+04:00').first()).toBeVisible({
          timeout: 20_000,
        })
        await expect(page.getByText('Asia/Dubai').first()).toBeVisible()
        evidence.dubaiShift = {
          timeZone: TIMEZONE_DUBAI,
          startOffsetMinutes: DUBAI_OFFSET_MINUTES,
          uiShowsUtcPlus0400: true,
        }

        // ------------------------------------------------------------------
        // 2. Cross-branch shift conflict refusal (same date at East).
        // ------------------------------------------------------------------
        const eastShift = await putShift(eastId, 'T048 East Day', '09:00', '17:00')
        const conflictIntent: JsonObject = {
          action: 'publish',
          branchId: eastId,
          definitionId: eastShift.definitionId,
          definitionVersion: eastShift.version,
          date: workingDate,
          offsets: [],
          userIds: [staffMultiId],
        }
        const conflictPreview = await previewRoster(conflictIntent)
        expect(conflictPreview.status).toBe(409)
        expect(asRecord(conflictPreview.json, 'conflictPreview').code).toBe('ROSTER_CONFLICT')
        const conflictCommit = await commitRoster(conflictIntent, '0'.repeat(64))
        expect(conflictCommit.status).toBe(409)
        expect(asRecord(conflictCommit.json, 'conflictCommit').code).toBe('ROSTER_CONFLICT')
        const eastOccurrenceCount = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const result = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count
               FROM public.attendance_occurrences
               WHERE tenant_id = $1 AND branch_id = $2 AND user_id = $3
                 AND working_date = $4::date AND cancelled_at IS NULL`,
              [tenantId, eastId, staffMultiId, workingDate],
            )
            return result.rows[0]?.count ?? 0
          },
        )
        expect(eastOccurrenceCount).toBe(0)
        evidence.crossBranchConflict = {
          previewStatus: conflictPreview.status,
          commitStatus: conflictCommit.status,
          eastOccurrences: eastOccurrenceCount,
        }

        // ------------------------------------------------------------------
        // 3. Shift replace and shift cancel.
        // ------------------------------------------------------------------
        const westShift2 = await putShift(westId, 'T048 West Late', '11:00', '19:00')
        const replaceIntent: JsonObject = {
          action: 'replace',
          occurrenceId: westOccurrenceId,
          branchId: westId,
          definitionId: westShift2.definitionId,
          definitionVersion: westShift2.version,
          date: workingDate,
          offsets: [],
        }
        const replaced = await previewAndCommitRoster(replaceIntent)
        expect(
          replaced.commit.status,
          `Roster replace failed: ${JSON.stringify(replaced.commit.json)}`,
        ).toBe(200)
        const replaceCheck = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const oldRow = await client.query<{ cancelled_at: Date | null }>(
              `SELECT cancelled_at FROM public.attendance_occurrences
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, westOccurrenceId],
            )
            const activeRows = await client.query<{
              id: string
              definition_id: string
              start_time: string
              end_time: string
              time_zone: string
              start_offset_minutes: number
            }>(
              `SELECT id, definition_id, start_time::text AS start_time, end_time::text AS end_time,
                      time_zone, start_offset_minutes
               FROM public.attendance_occurrences
               WHERE tenant_id = $1 AND branch_id = $2 AND user_id = $3
                 AND working_date = $4::date AND cancelled_at IS NULL`,
              [tenantId, westId, staffMultiId, workingDate],
            )
            return {
              oldCancelledAt: oldRow.rows[0]?.cancelled_at ?? null,
              active: activeRows.rows,
            }
          },
        )
        expect(replaceCheck.oldCancelledAt).not.toBeNull()
        expect(replaceCheck.active).toHaveLength(1)
        const activeAfterReplace = replaceCheck.active[0]
        expect(activeAfterReplace.definition_id).toBe(westShift2.definitionId)
        expect(activeAfterReplace.start_time.startsWith('11:00')).toBe(true)
        expect(activeAfterReplace.end_time.startsWith('19:00')).toBe(true)
        expect(activeAfterReplace.time_zone).toBe(TIMEZONE_DUBAI)
        expect(activeAfterReplace.start_offset_minutes).toBe(DUBAI_OFFSET_MINUTES)

        const cancelIntent: JsonObject = {
          action: 'cancel',
          branchId: westId,
          occurrenceId: activeAfterReplace.id,
        }
        const cancelled = await previewAndCommitRoster(cancelIntent)
        expect(
          cancelled.commit.status,
          `Roster cancel failed: ${JSON.stringify(cancelled.commit.json)}`,
        ).toBe(200)
        const cancelledAt = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const result = await client.query<{ cancelled_at: Date | null }>(
              `SELECT cancelled_at FROM public.attendance_occurrences
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, activeAfterReplace.id],
            )
            return result.rows[0]?.cancelled_at ?? null
          },
        )
        expect(cancelledAt).not.toBeNull()

        // Re-publishing on that date succeeds after the cancellation.
        const republishIntent: JsonObject = {
          action: 'publish',
          branchId: westId,
          definitionId: westShift.definitionId,
          definitionVersion: westShift.version,
          date: workingDate,
          offsets: [],
          userIds: [staffMultiId],
        }
        const republished = await previewAndCommitRoster(republishIntent)
        expect(
          republished.commit.status,
          `Roster re-publish failed: ${JSON.stringify(republished.commit.json)}`,
        ).toBe(200)
        evidence.replaceCancel = {
          replaced: true,
          cancelled: cancelledAt !== null,
          republished: republished.commit.status === 200,
        }

        // ------------------------------------------------------------------
        // 4. Single clock_in & single clock_out past corrections.
        // ------------------------------------------------------------------
        const pastShift = await putShift(westId, 'T048 West Past', '09:00', '17:00')
        const pastPublishIntent: JsonObject = {
          action: 'publish',
          branchId: westId,
          definitionId: pastShift.definitionId,
          definitionVersion: pastShift.version,
          date: pastDate,
          offsets: [],
          userIds: [staffMultiId],
        }
        const pastPublished = await previewAndCommitRoster(pastPublishIntent)
        expect(
          pastPublished.commit.status,
          `Past shift publish failed: ${JSON.stringify(pastPublished.commit.json)}`,
        ).toBe(200)
        const pastOccurrence = asRecord(
          asArray(pastPublished.previewJson.occurrences, 'pastPreview.occurrences')[0],
          'pastPreviewOccurrence',
        )
        expect(pastOccurrence.timeZone).toBe(TIMEZONE_DUBAI)
        expect(asNumber(pastOccurrence.startOffsetMinutes, 'past.startOffsetMinutes')).toBe(
          DUBAI_OFFSET_MINUTES,
        )
        expect(new Date(asString(pastOccurrence.startsAt, 'past.startsAt')).toISOString()).toBe(
          `${pastDate}T05:00:00.000Z`,
        )

        const previewPast = async (body: JsonObject) =>
          apiJson(
            page,
            'POST',
            `${baseURL}/api/attendance/past-corrections/preview`,
            allowedOrigins,
            egressAudit,
            { data: body },
          )
        const commitPast = async (body: JsonObject, previewRevision: string) =>
          apiJson(
            page,
            'POST',
            `${baseURL}/api/attendance/past-corrections`,
            allowedOrigins,
            egressAudit,
            {
              idempotencyKey: randomUUID(),
              data: { ...body, previewRevision },
            },
          )

        const clockInReason = 'T048 missed clock in'
        const clockInBody: JsonObject = {
          branchId: westId,
          userId: staffMultiId,
          kind: 'clock_in',
          reason: clockInReason,
          occurredAt: `${pastDate}T09:10:00+04:00`,
        }
        const clockInPreview = await previewPast(clockInBody)
        expect(
          clockInPreview.status,
          `clock_in preview failed: ${JSON.stringify(clockInPreview.json)}`,
        ).toBe(200)
        const clockInPreviewJson = asRecord(clockInPreview.json, 'clockInPreview')
        const clockInCommit = await commitPast(
          clockInBody,
          asString(clockInPreviewJson.previewRevision, 'clockInPreview.previewRevision'),
        )
        expect(
          clockInCommit.status,
          `clock_in commit failed: ${JSON.stringify(clockInCommit.json)}`,
        ).toBe(200)
        const clockInCommitJson = asRecord(clockInCommit.json, 'clockInCommit')
        expect(clockInCommitJson.kind).toBe('clock_in')
        const attendanceId = asString(clockInCommitJson.attendanceId, 'clockInCommit.attendanceId')

        const afterClockIn = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const record = await client.query<{
              id: string
              clock_out_at: Date | null
              clock_in_timezone: string
              clock_in_offset_minutes: number
            }>(
              `SELECT id, clock_out_at, clock_in_timezone, clock_in_offset_minutes
               FROM public.attendance_records
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, attendanceId],
            )
            const corrections = await client.query<{ kind: string }>(
              `SELECT kind FROM public.attendance_past_corrections
               WHERE tenant_id = $1 AND user_id = $2 AND attendance_id = $3
               ORDER BY kind`,
              [tenantId, staffMultiId, attendanceId],
            )
            const consumption = await client.query<{
              remaining_ms: number
              window_seconds: number
            }>(
              `SELECT
                 GREATEST(0, CEIL(EXTRACT(EPOCH FROM (window_end - clock_timestamp())) * 1000))::int AS remaining_ms,
                 window_seconds
               FROM public.attendance_window_consumptions
               WHERE tenant_id = $1
                 AND attendance_id = $2
                 AND user_id = $3
                 AND branch_id = $4
                 AND action = 'clock_in'
               LIMIT 1`,
              [tenantId, attendanceId, staffMultiId, westId],
            )
            return {
              record: record.rows[0] ?? null,
              kinds: corrections.rows.map((row) => row.kind),
              windowConsumption: consumption.rows[0] ?? null,
            }
          },
        )
        expect(afterClockIn.record).not.toBeNull()
        expect(afterClockIn.record?.clock_out_at).toBeNull()
        expect(afterClockIn.record?.clock_in_timezone).toBe(TIMEZONE_DUBAI)
        expect(afterClockIn.record?.clock_in_offset_minutes).toBe(DUBAI_OFFSET_MINUTES)
        expect(afterClockIn.kinds).toEqual(['clock_in'])
        expect(afterClockIn.windowConsumption).not.toBeNull()
        expect(afterClockIn.windowConsumption?.window_seconds).toBeGreaterThanOrEqual(30)
        expect(afterClockIn.windowConsumption?.window_seconds).toBeLessThanOrEqual(60)

        const clockOutReason = 'T048 missed clock out'
        const clockOutBody: JsonObject = {
          branchId: westId,
          userId: staffMultiId,
          kind: 'clock_out',
          reason: clockOutReason,
          occurredAt: `${pastDate}T16:50:00+04:00`,
          expectedAttendanceId: attendanceId,
        }
        const readClockInWindowRemainingMs = async (): Promise<number> =>
          withTenantClient(poolHandle.pool, tenantId, async (client) => {
            const result = await client.query<{ remaining_ms: number }>(
              `SELECT
                 GREATEST(0, CEIL(EXTRACT(EPOCH FROM (window_end - clock_timestamp())) * 1000))::int AS remaining_ms
               FROM public.attendance_window_consumptions
               WHERE tenant_id = $1
                 AND attendance_id = $2
                 AND user_id = $3
                 AND branch_id = $4
                 AND action = 'clock_in'
               LIMIT 1`,
              [tenantId, attendanceId, staffMultiId, westId],
            )
            return result.rows[0]?.remaining_ms ?? 0
          })

        const windowSeconds = afterClockIn.windowConsumption!.window_seconds
        const maxWaitMs = (windowSeconds + 5) * 1000
        const initialWaitMs = Math.min(
          Math.max(afterClockIn.windowConsumption!.remaining_ms, 0) + 1_200,
          maxWaitMs,
        )
        await page.waitForTimeout(initialWaitMs)

        const MAX_CLOCK_OUT_ATTEMPTS = 4
        let clockOutCommit: Awaited<ReturnType<typeof commitPast>> | null = null
        let clockOutAttempts = 0
        for (let attempt = 1; attempt <= MAX_CLOCK_OUT_ATTEMPTS; attempt += 1) {
          clockOutAttempts = attempt
          const clockOutPreview = await previewPast(clockOutBody)
          expect(
            clockOutPreview.status,
            `clock_out preview failed: ${JSON.stringify(clockOutPreview.json)}`,
          ).toBe(200)
          const clockOutPreviewJson = asRecord(clockOutPreview.json, 'clockOutPreview')
          clockOutCommit = await commitPast(
            clockOutBody,
            asString(clockOutPreviewJson.previewRevision, 'clockOutPreview.previewRevision'),
          )
          if (clockOutCommit.status === 200) {
            break
          }
          const commitJson = clockOutCommit.json
          const rawCode =
            commitJson !== null && typeof commitJson === 'object' && !Array.isArray(commitJson)
              ? (commitJson as JsonObject).code
              : undefined
          const code = typeof rawCode === 'string' ? rawCode : null
          if (
            clockOutCommit.status === 409 &&
            (code === 'WINDOW_ALREADY_USED' || code === 'STALE_PREVIEW') &&
            attempt < MAX_CLOCK_OUT_ATTEMPTS
          ) {
            if (code === 'WINDOW_ALREADY_USED') {
              const freshRemainingMs = await readClockInWindowRemainingMs()
              await page.waitForTimeout(
                Math.min(Math.max(freshRemainingMs, 1_500) + 500, maxWaitMs),
              )
            } else {
              await page.waitForTimeout(500)
            }
            continue
          }
          break
        }
        expect(clockOutCommit).not.toBeNull()
        expect(
          clockOutCommit!.status,
          `clock_out commit failed: ${JSON.stringify(clockOutCommit!.json)}`,
        ).toBe(200)
        expect(asRecord(clockOutCommit!.json, 'clockOutCommit').kind).toBe('clock_out')

        const afterClockOut = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const record = await client.query<{
              clock_out_at: Date | null
              clock_out_timezone: string | null
              clock_out_offset_minutes: number | null
            }>(
              `SELECT clock_out_at, clock_out_timezone, clock_out_offset_minutes
               FROM public.attendance_records
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, attendanceId],
            )
            const corrections = await client.query<{ kind: string; attendance_id: string }>(
              `SELECT kind, attendance_id FROM public.attendance_past_corrections
               WHERE tenant_id = $1 AND user_id = $2 AND attendance_id = $3
               ORDER BY kind`,
              [tenantId, staffMultiId, attendanceId],
            )
            return {
              record: record.rows[0] ?? null,
              kinds: corrections.rows.map((row) => row.kind),
            }
          },
        )
        expect(afterClockOut.record?.clock_out_at).not.toBeNull()
        expect(afterClockOut.record?.clock_out_timezone).toBe(TIMEZONE_DUBAI)
        expect(afterClockOut.record?.clock_out_offset_minutes).toBe(DUBAI_OFFSET_MINUTES)
        expect(afterClockOut.kinds).toEqual(['clock_in', 'clock_out'])

        const resultsApi = await apiJson(
          page,
          'GET',
          `${baseURL}/api/attendance/results?branchId=${westId}&userId=${staffMultiId}&from=${pastDate}&to=${pastDate}`,
          allowedOrigins,
          egressAudit,
        )
        expect(resultsApi.status).toBe(200)
        const resultRows = asArray(
          asRecord(resultsApi.json, 'attendanceResults').rows,
          'attendanceResults.rows',
        ).map((row) => asRecord(row, 'attendanceResultRow'))
        expect(resultRows).toHaveLength(1)
        const resultRow = resultRows[0]
        expect(resultRow.state).toBe('complete')
        expect(resultRow.workedMinutes).toBe(460)
        expect(resultRow.lateMinutes).toBe(5)
        expect(resultRow.earlyMinutes).toBe(5)
        expect(resultRow.graceMinutes).toBe(5)
        evidence.pastCorrections = {
          clockIn: afterClockIn.kinds,
          clockOut: afterClockOut.kinds,
          workedMinutes: resultRow.workedMinutes,
          lateMinutes: resultRow.lateMinutes,
          earlyMinutes: resultRow.earlyMinutes,
          graceMinutes: resultRow.graceMinutes,
          clockInWindowSeconds: windowSeconds,
          clockOutAttempts,
        }
      },
    })

    // UI results row shows Complete, worked/late/early/grace after 5-minute grace.
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        await page.goto(`${baseURL}/c/${slug}/attendance/results`, {
          waitUntil: 'domcontentloaded',
        })
        await page
          .getByRole('heading', { level: 1, name: 'Attendance results' })
          .waitFor({ state: 'visible', timeout: 15_000 })
        const article = page
          .locator('article')
          .filter({ hasText: staffMultiFullName })
          .first()
        await expect(article).toBeVisible({ timeout: 20_000 })
        await expect(article).toContainText('Complete')
        await expect(article).toContainText('West')
        await expect(article).toContainText(TIMEZONE_DUBAI)
        const metric = (label: string): Locator =>
          article.locator('dl > div').filter({ hasText: label }).locator('dd')
        await expect(metric('Worked (min)')).toHaveText('460')
        await expect(metric('Late (min)')).toHaveText('5')
        await expect(metric('Early leave (min)')).toHaveText('5')
        await expect(metric('Grace (min)')).toHaveText('5')
      },
    })

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    const evidencePath = testInfo.outputPath('salon-48-nondevice-evidence.json')
    mkdirSync(dirname(evidencePath), { recursive: true })
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8')
  } finally {
    try {
      if (dataset !== null) {
        await teardownSalonClosureDataset(poolHandle, dataset)
      }
    } finally {
      await poolHandle.end()
    }
  }
})
