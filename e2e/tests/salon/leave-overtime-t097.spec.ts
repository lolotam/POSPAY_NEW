import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type {
  APIRequestContext,
  APIResponse,
  Browser,
  BrowserContext,
  Locator,
  Page,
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
  SALON_CLOSURE_LAYOUTS,
  seedSalonClosureDataset,
  teardownSalonClosureDataset,
  test,
  type EgressAuditLog,
  type SalonClosureDataset,
  type SalonPersonaAccount,
  type ValidatedClosurePool,
} from './fixtures'
import { resolveBaselineSha, type ClosureLayout } from './layout'

type JsonObject = Record<string, unknown>

const TIMEZONE_KUWAIT = 'Asia/Kuwait'
const KUWAIT_OFFSET_MINUTES = 180
const R2_MOCK_ENDPOINT_ENV = 'SALON_CLOSURE_R2_MOCK_ENDPOINT'
const R2_MOCK_HARNESS = 'salon-closure-r2-mock'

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

function pad2(value: number): string {
  return String(value).padStart(2, '0')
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

function addDaysCivil(date: string, offsetDays: number): string {
  const shifted = new Date(`${date}T00:00:00Z`)
  shifted.setUTCDate(shifted.getUTCDate() + offsetDays)
  return shifted.toISOString().slice(0, 10)
}

function calendarDays(from: string, to: string): string[] {
  const days: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let cursor = Date.parse(`${from}T00:00:00Z`); cursor <= end; cursor += 86_400_000) {
    days.push(new Date(cursor).toISOString().slice(0, 10))
  }
  return days
}

function localDateToUtcIso(date: string, hhmm: string, offsetMinutes: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = hhmm.split(':').map(Number)
  return new Date(
    Date.UTC(year, month - 1, day, hour, minute, 0) - offsetMinutes * 60_000,
  ).toISOString()
}

function previousMonthOf(civilToday: string): {
  readonly year: number
  readonly month: number
  readonly start: string
  readonly end: string
} {
  let year = Number(civilToday.slice(0, 4))
  let month = Number(civilToday.slice(5, 7)) - 1
  if (month === 0) {
    month = 12
    year -= 1
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    year,
    month,
    start: `${year}-${pad2(month)}-01`,
    end: `${year}-${pad2(month)}-${pad2(lastDay)}`,
  }
}

function writeEvidenceJson(outputPath: string, payload: Record<string, unknown>): void {
  const resolved = resolve(outputPath)
  mkdirSync(dirname(resolved), { recursive: true })
  writeFileSync(resolved, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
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

interface ActorSession {
  readonly context: BrowserContext
  readonly page: Page
}

async function openActorPage(args: {
  readonly browser: Browser
  readonly baseURL: string
  readonly allowedOrigins: readonly string[]
  readonly audit: EgressAuditLog
  readonly tenantSlug: string
  readonly tenantId: string
  readonly actor: SalonPersonaAccount
  readonly locale: ClosureLayout['locale']
  readonly viewport?: { readonly width: number; readonly height: number }
}): Promise<ActorSession> {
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
    return { context, page }
  } catch (error) {
    await context.close().catch(() => undefined)
    throw error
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
  const session = await openActorPage(args)
  try {
    return await args.run(session.page)
  } finally {
    await session.context.close().catch(() => undefined)
  }
}

async function requestJson(
  request: APIRequestContext,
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
  const response = await isolatedApiRequest(request, method, url, allowedOrigins, audit, {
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
  return requestJson(page.request, method, url, allowedOrigins, audit, options)
}

async function loginAccountSession(args: {
  readonly request: APIRequestContext
  readonly baseURL: string
  readonly allowedOrigins: readonly string[]
  readonly audit: EgressAuditLog
  readonly email: string
  readonly password: string
}): Promise<void> {
  const csrf = await requestJson(
    args.request,
    'GET',
    `${args.baseURL}/api/account-auth/csrf`,
    args.allowedOrigins,
    args.audit,
  )
  expect(csrf.status).toBe(200)
  const csrfToken = asString(asRecord(csrf.json, 'accountCsrf').csrfToken, 'csrfToken')
  const login = await requestJson(
    args.request,
    'POST',
    `${args.baseURL}/api/account-auth/callback/credentials`,
    args.allowedOrigins,
    args.audit,
    {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: new URLSearchParams({
        email: args.email.toLowerCase(),
        password: args.password,
        csrfToken,
        callbackUrl: `${args.baseURL}/account`,
      }).toString(),
    },
  )
  expect(login.status).toBeLessThan(400)
  expect(login.response.headers().location ?? '').not.toContain('error=')
  const session = await requestJson(
    args.request,
    'GET',
    `${args.baseURL}/api/account-auth/session`,
    args.allowedOrigins,
    args.audit,
  )
  expect(session.status).toBe(200)
  const user = asRecord(asRecord(session.json, 'accountSession').user, 'accountSession.user')
  expect(typeof user.accountId).toBe('string')
}

function requireLoopbackR2MockEndpoint(): string {
  const raw = (process.env[R2_MOCK_ENDPOINT_ENV] ?? '').trim()
  if (raw === '') {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} is required by the T097 closure spec and must be a literal http://127.0.0.1:<port> origin.`,
    )
  }
  const literalMatch = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/?$/i.exec(raw)
  if (literalMatch === null) {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} must be a literal http://127.0.0.1:<port> origin with an explicit port and no path, query, fragment or credentials.`,
    )
  }
  const port = Number.parseInt(literalMatch[1] ?? '', 10)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} must be a literal http://127.0.0.1:<port> origin with a port between 1 and 65535.`,
    )
  }
  const parsed = new URL(raw)
  return parsed.origin
}

async function fetchAuditedLoopbackMock(
  url: string,
  init: RequestInit | undefined,
  expectedOrigin: string,
  allowedOrigins: readonly string[],
  egressAudit: EgressAuditLog,
): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase()
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    egressAudit.blocked.push({
      method,
      origin: 'invalid-url',
      pathname: '/',
      resourceType: 'fetch',
      blockedAt: new Date().toISOString(),
    })
    throw new Error('R2 mock request URL is invalid.')
  }
  if (parsed.origin !== expectedOrigin || !allowedOrigins.includes(parsed.origin)) {
    egressAudit.blocked.push({
      method,
      origin: parsed.origin,
      pathname: parsed.pathname,
      resourceType: 'fetch',
      blockedAt: new Date().toISOString(),
    })
    throw new Error(
      `Refused R2 mock request to origin "${parsed.origin}" (expected allowed origin "${expectedOrigin}").`,
    )
  }
  const response = await fetch(parsed.toString(), { ...init, redirect: 'manual' })
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location') ?? ''
    let redirectOrigin = 'invalid-location'
    let redirectPathname = '/'
    try {
      const redirectUrl = new URL(location, parsed.toString())
      redirectOrigin = redirectUrl.origin
      redirectPathname = redirectUrl.pathname
    } catch {
      redirectOrigin = 'invalid-url'
      redirectPathname = '/'
    }
    egressAudit.blocked.push({
      method,
      origin: redirectOrigin,
      pathname: redirectPathname,
      resourceType: 'fetch',
      blockedAt: new Date().toISOString(),
    })
    throw new Error('R2 mock unexpectedly attempted a redirect.')
  }
  return response
}

// ============================================================================
// Database seed helpers
// ============================================================================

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

interface SeededEmployee {
  readonly id: string
  readonly profileId: string | null
  readonly email: string
  readonly fullName: string
  readonly password: string
}

async function insertEmployeeWithProfile(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly ownerId: string
    readonly passwordHash: string
    readonly password: string
    readonly email: string
    readonly fullName: string
    readonly role?: string
    readonly accessMode?: 'company' | 'scoped'
    readonly branchId?: string
    readonly accountId?: string | null
    readonly employeeCode?: string
    readonly createProfile?: boolean
  },
): Promise<SeededEmployee> {
  const id = randomUUID()
  const email = input.email.toLowerCase()
  const accessMode = input.accessMode ?? 'company'
  await client.query(
    `INSERT INTO public.users (
       id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)`,
    [
      id,
      input.tenantId,
      input.accountId ?? null,
      email,
      input.passwordHash,
      input.fullName,
      input.role ?? 'technician',
      accessMode,
    ],
  )
  let profileId: string | null = null
  if (input.createProfile !== false) {
    profileId = randomUUID()
    await client.query(
      `INSERT INTO public.employee_profiles (
         id, tenant_id, user_id, employee_code, employment_type, employment_status, base_salary, salary_frequency
       ) VALUES ($1, $2, $3, $4, 'full_time', 'active', '1200.000', 'monthly')`,
      [
        profileId,
        input.tenantId,
        id,
        input.employeeCode ?? `T097-${id.slice(0, 8).toUpperCase()}`,
      ],
    )
  }
  if (accessMode === 'scoped' && input.branchId) {
    await client.query(
      `INSERT INTO public.user_scopes (
         id, tenant_id, user_id, activity_id, branch_id, created_by
       ) VALUES ($1, $2, $3, NULL, $4, $5)`,
      [randomUUID(), input.tenantId, id, input.branchId, input.ownerId],
    )
  }
  return { id, profileId, email, fullName: input.fullName, password: input.password }
}

async function createSyntheticGlobalAccount(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly role: string
    readonly passwordHash: string
    readonly email: string
    readonly fullName: string
    readonly language?: string
    readonly isOwner?: boolean
  },
): Promise<{ readonly accountId: string; readonly email: string }> {
  const accountId = randomUUID()
  const email = input.email.toLowerCase()
  await client.query(
    `INSERT INTO public.accounts (
       id, email, password_hash, full_name, phone, country, currency, language, is_active
     ) VALUES ($1, $2, $3, $4, NULL, 'KW', 'KWD', $5, true)`,
    [accountId, email, input.passwordHash, input.fullName, input.language ?? 'ar'],
  )
  await client.query(
    `INSERT INTO public.account_tenants (account_id, tenant_id, role, is_owner, is_active)
     VALUES ($1, $2, $3, $4, true)`,
    [accountId, input.tenantId, input.role, input.isOwner === true],
  )
  return { accountId, email }
}

async function cleanupSyntheticAccounts(
  pool: pg.Pool,
  accountIds: readonly string[],
  tenantId: string,
): Promise<void> {
  const unique = [...new Set(accountIds)]
  if (!unique.length) return
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)`,
      [tenantId],
    )
    await client.query(
      `DELETE FROM public.account_notifications WHERE account_id = ANY($1::uuid[])`,
      [unique],
    )
    await client.query(
      `DELETE FROM public.account_tenants WHERE account_id = ANY($1::uuid[])`,
      [unique],
    )
    await client.query(`DELETE FROM public.accounts WHERE id = ANY($1::uuid[])`, [unique])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function seedLeaveType(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly createdBy: string
    readonly name: string
    readonly paid: boolean
  },
): Promise<string> {
  const id = randomUUID()
  await client.query(
    `INSERT INTO public.leave_types (id, tenant_id, name, paid, retired, created_by)
     VALUES ($1, $2, $3, $4, false, $5)`,
    [id, input.tenantId, input.name, input.paid, input.createdBy],
  )
  return id
}

async function seedAllowance(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly userId: string
    readonly typeId: string
    readonly year: number
    readonly openingDays: number
    readonly createdBy: string
  },
): Promise<string> {
  const id = randomUUID()
  await client.query(
    `INSERT INTO public.leave_allowances (
       id, tenant_id, user_id, type_id, calendar_year, opening_days, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      input.tenantId,
      input.userId,
      input.typeId,
      input.year,
      input.openingDays,
      input.createdBy,
    ],
  )
  return id
}

async function insertPendingLeaveRequest(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly userId: string
    readonly branchId: string
    readonly typeId: string
    readonly typeName: string
    readonly paid: boolean
    readonly startDate: string
    readonly endDate: string
    readonly timeZone?: string
  },
): Promise<string> {
  const id = randomUUID()
  const timeZone = input.timeZone ?? TIMEZONE_KUWAIT
  await client.query(
    `INSERT INTO public.leave_requests (
       id, tenant_id, user_id, branch_id, type_id, type_name, paid,
       start_date, end_date, time_zone, request_reason, state, version
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, NULL, 'pending', 1)`,
    [
      id,
      input.tenantId,
      input.userId,
      input.branchId,
      input.typeId,
      input.typeName,
      input.paid,
      input.startDate,
      input.endDate,
      timeZone,
    ],
  )
  for (const day of calendarDays(input.startDate, input.endDate)) {
    await client.query(
      `INSERT INTO public.leave_dates (
         id, tenant_id, request_id, user_id, branch_id, day, occurrence_id, binding_revision, active
       ) VALUES ($1, $2, $3, $4, $5, $6::date, NULL, $7, true)`,
      [
        randomUUID(),
        input.tenantId,
        id,
        input.userId,
        input.branchId,
        day,
        't097-pending-binding-v1',
      ],
    )
  }
  await client.query(
    `INSERT INTO public.leave_events (
       id, tenant_id, request_id, branch_id, user_id, actor_id, state, request_version, reason
     ) VALUES ($1, $2, $3, $4, $5, $5, 'pending', 1, NULL)`,
    [randomUUID(), input.tenantId, id, input.branchId, input.userId],
  )
  return id
}

async function seedPublishedShift(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly ownerId: string
    readonly branchId: string
    readonly userId: string
    readonly workingDate: string
    readonly startLocal?: string
    readonly endLocal?: string
    readonly timeZone?: string
    readonly offsetMinutes?: number
    readonly name?: string
  },
): Promise<{ readonly definitionId: string; readonly occurrenceId: string }> {
  const definitionId = randomUUID()
  const occurrenceId = randomUUID()
  const startLocal = input.startLocal ?? '09:00'
  const endLocal = input.endLocal ?? '17:00'
  const timeZone = input.timeZone ?? TIMEZONE_KUWAIT
  const offsetMinutes = input.offsetMinutes ?? KUWAIT_OFFSET_MINUTES
  const name = input.name ?? 'T097 Day Shift'
  const startsAt = localDateToUtcIso(input.workingDate, startLocal, offsetMinutes)
  const endsAt = localDateToUtcIso(input.workingDate, endLocal, offsetMinutes)
  await client.query(
    `INSERT INTO public.attendance_shift_definitions (
       id, tenant_id, branch_id, name, start_time, end_time, retired, version, updated_by
     ) VALUES ($1, $2, $3, $4, $5, $6, false, 1, $7)`,
    [
      definitionId,
      input.tenantId,
      input.branchId,
      name,
      startLocal,
      endLocal,
      input.ownerId,
    ],
  )
  await client.query(
    `INSERT INTO public.attendance_occurrences (
       id, tenant_id, definition_id, definition_version, branch_id, user_id, name,
       working_date, end_date, time_zone, start_time, end_time,
       start_offset_minutes, end_offset_minutes, starts_at, ends_at,
       grace_minutes, policy_version, published_by, published_at
     ) VALUES (
       $1, $2, $3, 1, $4, $5, $6,
       $7::date, $7::date, $8, $9, $10,
       $11, $11, $12::timestamptz, $13::timestamptz,
       0, 1, $14, clock_timestamp()
     )`,
    [
      occurrenceId,
      input.tenantId,
      definitionId,
      input.branchId,
      input.userId,
      name,
      input.workingDate,
      timeZone,
      startLocal,
      endLocal,
      offsetMinutes,
      startsAt,
      endsAt,
      input.ownerId,
    ],
  )
  return { definitionId, occurrenceId }
}

async function updateShiftOccurrenceTimes(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly occurrenceId: string
    readonly workingDate: string
    readonly startLocal: string
    readonly endLocal: string
    readonly timeZone?: string
    readonly offsetMinutes?: number
  },
): Promise<void> {
  const timeZone = input.timeZone ?? TIMEZONE_KUWAIT
  const offsetMinutes = input.offsetMinutes ?? KUWAIT_OFFSET_MINUTES
  const startsAt = localDateToUtcIso(input.workingDate, input.startLocal, offsetMinutes)
  const endsAt = localDateToUtcIso(input.workingDate, input.endLocal, offsetMinutes)
  await client.query(
    `UPDATE public.attendance_occurrences
     SET start_time = $3, end_time = $4, starts_at = $5::timestamptz, ends_at = $6::timestamptz,
         time_zone = $7
     WHERE tenant_id = $1 AND id = $2`,
    [
      input.tenantId,
      input.occurrenceId,
      input.startLocal,
      input.endLocal,
      startsAt,
      endsAt,
      timeZone,
    ],
  )
}

async function seedCompleteAttendance(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly userId: string
    readonly branchId: string
    readonly recordedBy: string
    readonly date: string
    readonly clockInLocal?: string
    readonly clockOutLocal?: string
    readonly timeZone?: string
    readonly offsetMinutes?: number
  },
): Promise<string> {
  const id = randomUUID()
  const clockIn = input.clockInLocal ?? '09:00'
  const clockOut = input.clockOutLocal ?? '17:20'
  const timeZone = input.timeZone ?? TIMEZONE_KUWAIT
  const offsetMinutes = input.offsetMinutes ?? KUWAIT_OFFSET_MINUTES
  const clockInAt = localDateToUtcIso(input.date, clockIn, offsetMinutes)
  const clockOutAt = localDateToUtcIso(input.date, clockOut, offsetMinutes)
  await client.query(
    `INSERT INTO public.attendance_records (
       id, tenant_id, user_id, branch_id,
       clock_in_at, clock_in_timezone, clock_in_local_date, clock_in_local_time, clock_in_offset_minutes,
       clock_out_at, clock_out_timezone, clock_out_local_date, clock_out_local_time, clock_out_offset_minutes
     ) VALUES (
       $1, $2, $3, $4,
       $5::timestamptz, $6, $7::date, $8, $9,
       $10::timestamptz, $6, $7::date, $11, $9
     )`,
    [
      id,
      input.tenantId,
      input.userId,
      input.branchId,
      clockInAt,
      timeZone,
      input.date,
      clockIn,
      offsetMinutes,
      clockOutAt,
      clockOut,
    ],
  )
  const insertEndpoint = async (action: 'clock_in' | 'clock_out', at: string): Promise<void> => {
    const windowStart = at
    const windowEnd = new Date(Date.parse(at) + 30_000).toISOString()
    const recordedAt = new Date(Date.parse(at) + 1_000).toISOString()
    await client.query(
      `INSERT INTO public.attendance_window_consumptions (
         id, tenant_id, user_id, branch_id, attendance_id, action,
         occurred_at, recorded_at, source, recorded_by, reason,
         window_start, window_end, window_seconds, signing_key_id, token_version, area_version
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7::timestamptz, $8::timestamptz, 'manual', $9, 'T097 attendance seed',
         $7::timestamptz, $10::timestamptz, 30, NULL, NULL, NULL
       )`,
      [
        randomUUID(),
        input.tenantId,
        input.userId,
        input.branchId,
        id,
        action,
        windowStart,
        recordedAt,
        input.recordedBy,
        windowEnd,
      ],
    )
  }
  await insertEndpoint('clock_in', clockInAt)
  await insertEndpoint('clock_out', clockOutAt)
  return id
}

async function updateAttendanceClockOut(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly attendanceId: string
    readonly date: string
    readonly clockOutLocal: string
    readonly timeZone?: string
    readonly offsetMinutes?: number
  },
): Promise<void> {
  const timeZone = input.timeZone ?? TIMEZONE_KUWAIT
  const offsetMinutes = input.offsetMinutes ?? KUWAIT_OFFSET_MINUTES
  const clockOutAt = localDateToUtcIso(input.date, input.clockOutLocal, offsetMinutes)
  const windowEnd = new Date(Date.parse(clockOutAt) + 30_000).toISOString()
  const recordedAt = new Date(Date.parse(clockOutAt) + 1_000).toISOString()
  await client.query(
    `UPDATE public.attendance_records
     SET clock_out_at = $3::timestamptz, clock_out_timezone = $4,
         clock_out_local_date = $5::date, clock_out_local_time = $6,
         clock_out_offset_minutes = $7
     WHERE tenant_id = $1 AND id = $2`,
    [
      input.tenantId,
      input.attendanceId,
      clockOutAt,
      timeZone,
      input.date,
      input.clockOutLocal,
      offsetMinutes,
    ],
  )
  await client.query(
    `UPDATE public.attendance_window_consumptions
     SET occurred_at = $3::timestamptz, recorded_at = $4::timestamptz,
         window_start = $3::timestamptz, window_end = $5::timestamptz
     WHERE tenant_id = $1 AND attendance_id = $2 AND action = 'clock_out'`,
    [input.tenantId, input.attendanceId, clockOutAt, recordedAt, windowEnd],
  )
}

async function seedAttendancePolicy(
  client: pg.PoolClient,
  tenantId: string,
  ownerId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO public.attendance_policies (tenant_id, grace_minutes, version, updated_by)
     VALUES ($1, 0, 1, $2)
     ON CONFLICT (tenant_id) DO NOTHING`,
    [tenantId, ownerId],
  )
}

// ============================================================================
// Locale-independent LocaleDateInput helpers
// ============================================================================

function fieldByLabel(root: Locator | Page, label: string): Locator {
  return root
    .getByText(label, { exact: true })
    .first()
    .locator('xpath=ancestor::*[.//*[@role="spinbutton"]][1]')
}

type SpinbuttonField = 'year' | 'month' | 'day'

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

async function resolveSpinbuttonIndices(
  root: Locator,
  fields: readonly SpinbuttonField[],
  locale: string,
): Promise<Readonly<Record<SpinbuttonField, number>>> {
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
    return max >= 28 && max <= 31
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
      throw new Error(
        `Unable to resolve "${field}" in locale "${locale}". Inspected spinbuttons: ${summary}`,
      )
    }
    resolved[field] = onlyIndex
  }

  return resolved as Readonly<Record<SpinbuttonField, number>>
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
  expect(/^\d{4}-\d{2}-\d{2}$/.test(isoDate)).toBe(true)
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

// ============================================================================
// T097 item 1 — Global account notices (approve, reject, cancel)
// ============================================================================

test('T097 item 1: leave decision notices reach a linked global account inbox with saved Arabic copy (approve, reject, cancel)', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('en-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  const syntheticAccountIds: string[] = []
  let dataset: SalonClosureDataset | null = null
  let tenantId = ''

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    tenantId = company.id
    const owner = company.personas.owner
    const branchId = company.branches.east.id
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const passwordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
    const today = civilDateInTz(TIMEZONE_KUWAIT)
    const dayA = addDaysCivil(today, 5)
    const dayB = addDaysCivil(today, 6)

    const seeded = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 10)
      const email = `t097.notice.${suffix}@${company.slug}.e2e.test`.toLowerCase()
      const fullName = 'T097 Linked Stylist'
      const account = await createSyntheticGlobalAccount(client, {
        tenantId,
        role: 'technician',
        passwordHash,
        email,
        fullName,
        language: 'ar',
      })
      const linked = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email,
        fullName,
        role: 'technician',
        accessMode: 'company',
        accountId: account.accountId,
        employeeCode: 'T097-LINKED',
      })
      const typeId = await seedLeaveType(client, {
        tenantId,
        createdBy: owner.id,
        name: 'Annual',
        paid: true,
      })
      for (const year of [
        ...new Set([Number(dayA.slice(0, 4)), Number(dayB.slice(0, 4))]),
      ]) {
        await seedAllowance(client, {
          tenantId,
          userId: linked.id,
          typeId,
          year,
          openingDays: 10,
          createdBy: owner.id,
        })
      }
      return { accountId: account.accountId, linked, typeId }
    })
    syntheticAccountIds.push(seeded.accountId)

    const linkedPersona: SalonPersonaAccount = {
      key: 'self',
      id: seeded.linked.id,
      email: seeded.linked.email,
      fullName: seeded.linked.fullName,
      role: 'technician',
      accessMode: 'company',
      branchId: null,
      password: owner.password,
    }
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug

    let approvedRequestId = ''
    let rejectedRequestId = ''
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: linkedPersona,
      locale: 'en',
      run: async (page) => {
        const submitOne = async (day: string): Promise<string> => {
          const preview = await apiJson(
            page,
            'POST',
            `${baseURL}/api/my/leave/preview`,
            allowedOrigins,
            egressAudit,
            { data: { branchId, typeId: seeded.typeId, startDate: day, endDate: day } },
          )
          expect(preview.status).toBe(200)
          const previewRevision = asString(
            asRecord(preview.json, 'preview').previewRevision,
            'preview.previewRevision',
          )
          const submit = await apiJson(
            page,
            'POST',
            `${baseURL}/api/my/leave`,
            allowedOrigins,
            egressAudit,
            {
              idempotencyKey: randomUUID(),
              data: {
                branchId,
                typeId: seeded.typeId,
                startDate: day,
                endDate: day,
                previewRevision,
              },
            },
          )
          expect(submit.status).toBe(200)
          return asString(asRecord(submit.json, 'submit').id, 'submit.id')
        }
        approvedRequestId = await submitOne(dayA)
        rejectedRequestId = await submitOne(dayB)
      },
    })

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const approve = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${approvedRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        expect(approve.status, JSON.stringify(approve.json)).toBe(200)
        expect(asRecord(approve.json, 'approve').state).toBe('approved')

        const reject = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${rejectedRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'reject',
              expectedVersion: 1,
              reason: 'T097 peak season conflict',
            },
          },
        )
        expect(reject.status, JSON.stringify(reject.json)).toBe(200)
        expect(asRecord(reject.json, 'reject').state).toBe('rejected')

        const cancel = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${approvedRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'cancel',
              expectedVersion: 2,
              reason: 'T097 plan changed',
            },
          },
        )
        expect(cancel.status, JSON.stringify(cancel.json)).toBe(200)
        expect(asRecord(cancel.json, 'cancel').state).toBe('cancelled')
      },
    })

    const persisted = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const notices = await client.query<{
        event_id: string
        user_id: string
        recipient_account_id: string
        notification_id: string
      }>(
        `SELECT event_id, user_id, recipient_account_id, notification_id
         FROM public.leave_decision_notices
         WHERE tenant_id = $1 AND user_id = $2
         ORDER BY created_at, id`,
        [tenantId, seeded.linked.id],
      )
      const events = await client.query<{ id: string; state: string; request_id: string }>(
        `SELECT id, state, request_id
         FROM public.leave_events
         WHERE tenant_id = $1 AND user_id = $2 AND state IN ('approved', 'rejected', 'cancelled')
         ORDER BY recorded_at, id`,
        [tenantId, seeded.linked.id],
      )
      const notifications = await client.query<{
        id: string
        account_id: string
        type: string
        title: string
        message: string
        link: string | null
        metadata: { tenantId?: string } | null
      }>(
        `SELECT id, account_id, type, title, message, link, metadata
         FROM public.account_notifications
         WHERE account_id = $1
         ORDER BY created_at, id`,
        [seeded.accountId],
      )
      return { notices: notices.rows, events: events.rows, notifications: notifications.rows }
    })

    expect(persisted.notices).toHaveLength(3)
    expect(persisted.events).toHaveLength(3)
    expect(persisted.notifications).toHaveLength(3)
    const eventStates = persisted.events.map((event) => event.state).sort()
    expect(eventStates).toEqual(['approved', 'cancelled', 'rejected'])
    const eventIds = new Set(persisted.events.map((event) => event.id))
    const noticeEventIds = new Set(persisted.notices.map((notice) => notice.event_id))
    expect(noticeEventIds).toEqual(eventIds)
    for (const notice of persisted.notices) {
      expect(notice.user_id).toBe(seeded.linked.id)
      expect(notice.recipient_account_id).toBe(seeded.accountId)
    }
    const noticeNotificationIds = new Set(
      persisted.notices.map((notice) => notice.notification_id),
    )
    const notificationIds = new Set(persisted.notifications.map((row) => row.id))
    expect(notificationIds).toEqual(noticeNotificationIds)
    for (const notification of persisted.notifications) {
      expect(notification.account_id).toBe(seeded.accountId)
      expect(notification.type).toBe('salon_leave_decision')
      expect(notification.title).toBe('staff.leave.decisionNotice.title')
      expect(notification.message).toBe('staff.leave.decisionNotice.message')
      expect(notification.link).toBe(`/c/${slug}/leave`)
      expect(notification.metadata?.tenantId).toBe(tenantId)
    }

    const arStaff = JSON.parse(
      readFileSync(resolve(process.cwd(), 'messages/ar/staff.json'), 'utf8'),
    ) as { readonly leave: { readonly decisionNotice: { readonly title: string; readonly message: string } } }
    const expectedCopy = arStaff.leave.decisionNotice
    const enStaff = JSON.parse(
      readFileSync(resolve(process.cwd(), 'messages/en/staff.json'), 'utf8'),
    ) as { readonly leave: { readonly decisionNotice: { readonly title: string; readonly message: string } } }
    const expectedEnCopy = enStaff.leave.decisionNotice
    expect(expectedEnCopy.title).not.toBe(expectedCopy.title)
    expect(expectedEnCopy.message).not.toBe(expectedCopy.message)

    let accountApiStatus = 0
    let accountNotificationsReturned = 0
    let localizedTitleMatched = false
    let localizedMessageMatched = false
    let englishLocaleVerified = false
    let notificationIdsStableAcrossLocaleSwitch = false
    const accountContext = await createIsolatedContext(
      browser,
      baseURL,
      allowedOrigins,
      egressAudit,
    )
    try {
      await loginAccountSession({
        request: accountContext.request,
        baseURL,
        allowedOrigins,
        audit: egressAudit,
        email: seeded.linked.email,
        password: owner.password,
      })
      const notificationsRes = await requestJson(
        accountContext.request,
        'GET',
        `${baseURL}/api/account/notifications`,
        allowedOrigins,
        egressAudit,
      )
      accountApiStatus = notificationsRes.status
      expect(notificationsRes.status, JSON.stringify(notificationsRes.json)).toBe(200)
      const payload = asRecord(notificationsRes.json, 'accountNotifications')
      const notifications = asArray(payload.notifications, 'notifications').map((entry) =>
        asRecord(entry, 'notification'),
      )
      accountNotificationsReturned = notifications.length
      expect(notifications).toHaveLength(3)
      expect(asNumber(payload.unreadCount, 'unreadCount')).toBe(3)
      localizedTitleMatched = notifications.every((entry) => entry.title === expectedCopy.title)
      localizedMessageMatched = notifications.every(
        (entry) => entry.message === expectedCopy.message,
      )
      expect(localizedTitleMatched).toBe(true)
      expect(localizedMessageMatched).toBe(true)
      for (const entry of notifications) {
        expect(entry.type).toBe('salon_leave_decision')
        expect(entry.link).toBe(`/c/${slug}/leave`)
      }
      const arIds = notifications
        .map((entry) => asString(entry.id, 'arNotification.id'))
        .sort()

      const preferenceUpdate = await requestJson(
        accountContext.request,
        'PUT',
        `${baseURL}/api/account/preferences`,
        allowedOrigins,
        egressAudit,
        { data: { language: 'en' } },
      )
      expect(preferenceUpdate.status, JSON.stringify(preferenceUpdate.json)).toBe(200)
      expect(asRecord(preferenceUpdate.json, 'preferenceUpdate').language).toBe('en')

      const enNotificationsRes = await requestJson(
        accountContext.request,
        'GET',
        `${baseURL}/api/account/notifications`,
        allowedOrigins,
        egressAudit,
      )
      expect(enNotificationsRes.status, JSON.stringify(enNotificationsRes.json)).toBe(200)
      const enPayload = asRecord(enNotificationsRes.json, 'accountNotificationsEn')
      const enNotifications = asArray(enPayload.notifications, 'notificationsEn').map((entry) =>
        asRecord(entry, 'notificationEn'),
      )
      expect(enNotifications).toHaveLength(notifications.length)
      const enIds = enNotifications
        .map((entry) => asString(entry.id, 'enNotification.id'))
        .sort()
      expect(enIds).toEqual(arIds)
      expect(asNumber(enPayload.unreadCount, 'unreadCountEn')).toBe(3)
      for (const entry of enNotifications) {
        expect(entry.type).toBe('salon_leave_decision')
        expect(entry.link).toBe(`/c/${slug}/leave`)
        expect(entry.title).toBe(expectedEnCopy.title)
        expect(entry.message).toBe(expectedEnCopy.message)
        expect(entry.title).not.toBe(expectedCopy.title)
        expect(entry.message).not.toBe(expectedCopy.message)
      }
      englishLocaleVerified = true
      notificationIdsStableAcrossLocaleSwitch = true
    } finally {
      await accountContext.close().catch(() => undefined)
    }

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    writeEvidenceJson(testInfo.outputPath('salon-t097-49-evidence.json'), {
      baselineSha,
      item: 1,
      approval: 200,
      rejection: 200,
      cancellation: 200,
      noticeRows: persisted.notices.length,
      notificationRows: persisted.notifications.length,
      eventStates,
      accountApiStatus,
      accountNotificationsReturned,
      savedLocale: 'ar',
      localizedTitleMatched,
      localizedMessageMatched,
      englishLocaleVerified,
      notificationIdsStableAcrossLocaleSwitch,
    })
  } finally {
    try {
      if (dataset !== null) {
        await teardownSalonClosureDataset(poolHandle, dataset)
      }
    } finally {
      try {
        if (syntheticAccountIds.length > 0) {
          await cleanupSyntheticAccounts(poolHandle.pool, syntheticAccountIds, tenantId)
        }
      } finally {
        await poolHandle.end()
      }
    }
  }
})

// ============================================================================
// T097 item 2 — Branch scope isolation & transfer with pending request
// ============================================================================

test('T097 item 2: branch scoped manager isolation and employee transfer with pending leave request', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('en-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const tenantId = company.id
    const owner = company.personas.owner
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const passwordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
    const today = civilDateInTz(TIMEZONE_KUWAIT)
    const dayEast = addDaysCivil(today, 5)
    const dayWest = addDaysCivil(today, 6)
    const queryFrom = addDaysCivil(today, -7)
    const queryTo = addDaysCivil(today, 14)
    const eastId = company.branches.east.id
    const westId = company.branches.west.id

    const seeded = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
      const eastMgr = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.east.mgr.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 East Manager',
        role: 'manager',
        accessMode: 'scoped',
        branchId: eastId,
        createProfile: false,
        employeeCode: 'T097-EAST-MGR',
      })
      const eastStaff = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.east.staff.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 East Staff',
        role: 'technician',
        accessMode: 'scoped',
        branchId: eastId,
        employeeCode: 'T097-EAST-STAFF',
      })
      const westStaff = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.west.staff.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 West Staff',
        role: 'technician',
        accessMode: 'scoped',
        branchId: westId,
        employeeCode: 'T097-WEST-STAFF',
      })
      await client.query(
        `INSERT INTO public.leave_approval_grants (
           tenant_id, user_id, enabled, version, updated_by
         ) VALUES ($1, $2, true, 1, $3)`,
        [tenantId, eastMgr.id, owner.id],
      )
      const typeId = await seedLeaveType(client, {
        tenantId,
        createdBy: owner.id,
        name: 'Annual',
        paid: true,
      })
      await seedAllowance(client, {
        tenantId,
        userId: eastStaff.id,
        typeId,
        year: Number(dayEast.slice(0, 4)),
        openingDays: 10,
        createdBy: owner.id,
      })
      await seedAllowance(client, {
        tenantId,
        userId: westStaff.id,
        typeId,
        year: Number(dayWest.slice(0, 4)),
        openingDays: 10,
        createdBy: owner.id,
      })
      return { eastMgr, eastStaff, westStaff, typeId }
    })

    const personaOf = (
      employee: SeededEmployee,
      role: SalonPersonaAccount['role'],
      accessMode: 'company' | 'scoped',
      branchId: string | null,
    ): SalonPersonaAccount => ({
      key: role === 'manager' ? 'branchManager' : 'self',
      id: employee.id,
      email: employee.email,
      fullName: employee.fullName,
      role,
      accessMode,
      branchId,
      password: owner.password,
    })
    const eastMgrPersona = personaOf(seeded.eastMgr, 'manager', 'scoped', eastId)
    const eastStaffPersona = personaOf(seeded.eastStaff, 'technician', 'scoped', eastId)
    const westStaffPersona = personaOf(seeded.westStaff, 'technician', 'scoped', westId)

    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug

    const submitLeave = async (
      actor: SalonPersonaAccount,
      branchId: string,
      day: string,
    ): Promise<string> => {
      let requestId = ''
      await withActorPage({
        browser,
        baseURL,
        allowedOrigins,
        audit: egressAudit,
        tenantSlug: slug,
        tenantId,
        actor,
        locale: 'en',
        run: async (page) => {
          const preview = await apiJson(
            page,
            'POST',
            `${baseURL}/api/my/leave/preview`,
            allowedOrigins,
            egressAudit,
            { data: { branchId, typeId: seeded.typeId, startDate: day, endDate: day } },
          )
          expect(preview.status, JSON.stringify(preview.json)).toBe(200)
          const previewRevision = asString(
            asRecord(preview.json, 'preview').previewRevision,
            'preview.previewRevision',
          )
          const submit = await apiJson(
            page,
            'POST',
            `${baseURL}/api/my/leave`,
            allowedOrigins,
            egressAudit,
            {
              idempotencyKey: randomUUID(),
              data: {
                branchId,
                typeId: seeded.typeId,
                startDate: day,
                endDate: day,
                previewRevision,
              },
            },
          )
          expect(submit.status, JSON.stringify(submit.json)).toBe(200)
          requestId = asString(asRecord(submit.json, 'submit').id, 'submit.id')
        },
      })
      return requestId
    }

    const eastRequestId = await submitLeave(eastStaffPersona, eastId, dayEast)
    const westRequestId = await submitLeave(westStaffPersona, westId, dayWest)

    const beforeTransfer = {
      eastQueueStatus: 0,
      eastQueueContainsEast: false,
      eastQueueContainsWest: false,
      eastQueueBranchCount: 0,
      eastDetailStatus: 0,
      westDetailStatus: 0,
      westDecisionStatus: 0,
      westDecisionCode: '',
    }
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: eastMgrPersona,
      locale: 'en',
      run: async (page) => {
        const queue = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/requests?from=${queryFrom}&to=${queryTo}`,
          allowedOrigins,
          egressAudit,
        )
        beforeTransfer.eastQueueStatus = queue.status
        expect(queue.status, JSON.stringify(queue.json)).toBe(200)
        const body = asRecord(queue.json, 'queue')
        const requests = asArray(body.requests, 'queue.requests').map((row) =>
          asRecord(row, 'queue.request'),
        )
        const requestIds = requests.map((row) => asString(row.id, 'request.id'))
        beforeTransfer.eastQueueContainsEast = requestIds.includes(eastRequestId)
        beforeTransfer.eastQueueContainsWest = requestIds.includes(westRequestId)
        const branches = asArray(body.branches, 'queue.branches').map((row) =>
          asRecord(row, 'queue.branch'),
        )
        beforeTransfer.eastQueueBranchCount = branches.length
        expect(beforeTransfer.eastQueueContainsEast).toBe(true)
        expect(beforeTransfer.eastQueueContainsWest).toBe(false)
        expect(branches.map((row) => row.id)).toEqual([eastId])

        const eastDetail = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/requests/${eastRequestId}`,
          allowedOrigins,
          egressAudit,
        )
        beforeTransfer.eastDetailStatus = eastDetail.status
        expect(eastDetail.status, JSON.stringify(eastDetail.json)).toBe(200)
        expect(asRecord(eastDetail.json, 'eastDetail').id).toBe(eastRequestId)

        const westDetail = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/requests/${westRequestId}`,
          allowedOrigins,
          egressAudit,
        )
        beforeTransfer.westDetailStatus = westDetail.status
        expect(westDetail.status).toBe(404)
        expect(asRecord(westDetail.json, 'westDetail').code).toBe('LEAVE_UNAVAILABLE')

        const westDecision = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${westRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        beforeTransfer.westDecisionStatus = westDecision.status
        beforeTransfer.westDecisionCode = asString(
          asRecord(westDecision.json, 'westDecision').code,
          'westDecision.code',
        )
        expect(westDecision.status).toBe(404)
        expect(beforeTransfer.westDecisionCode).toBe('LEAVE_UNAVAILABLE')
      },
    })

    let transferStatus = 0
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const transfer = await apiJson(
          page,
          'PUT',
          `${baseURL}/api/users/${seeded.eastStaff.id}/scope`,
          allowedOrigins,
          egressAudit,
          { data: { accessMode: 'scoped', activityIds: [], branchIds: [westId] } },
        )
        transferStatus = transfer.status
        expect(transfer.status, JSON.stringify(transfer.json)).toBe(200)
        expect(asRecord(transfer.json, 'transfer').accessMode).toBe('scoped')
      },
    })

    const afterTransfer = {
      eastQueueStatus: 0,
      eastQueueContainsTransferred: false,
      eastDetailStatus: 0,
      eastDecisionStatus: 0,
      eastDecisionCode: '',
      staffMyLeaveStatus: 0,
      staffCanWithdraw: true,
      staffWithdrawStatus: 0,
      staffPreviewEastStatus: 0,
      ownerApproveStatus: 0,
    }
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: eastMgrPersona,
      locale: 'en',
      run: async (page) => {
        const queue = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/requests?from=${queryFrom}&to=${queryTo}`,
          allowedOrigins,
          egressAudit,
        )
        afterTransfer.eastQueueStatus = queue.status
        expect(queue.status).toBe(200)
        const requests = asArray(
          asRecord(queue.json, 'queue').requests,
          'queue.requests',
        ).map((row) => asRecord(row, 'queue.request'))
        const ids = requests.map((row) => asString(row.id, 'request.id'))
        afterTransfer.eastQueueContainsTransferred = ids.includes(eastRequestId)
        expect(afterTransfer.eastQueueContainsTransferred).toBe(false)

        const detail = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/requests/${eastRequestId}`,
          allowedOrigins,
          egressAudit,
        )
        afterTransfer.eastDetailStatus = detail.status
        expect(detail.status).toBe(404)

        const decision = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${eastRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        afterTransfer.eastDecisionStatus = decision.status
        afterTransfer.eastDecisionCode = asString(
          asRecord(decision.json, 'eastDecision').code,
          'eastDecision.code',
        )
        expect(decision.status).toBe(404)
        expect(afterTransfer.eastDecisionCode).toBe('LEAVE_UNAVAILABLE')
      },
    })

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: eastStaffPersona,
      locale: 'en',
      run: async (page) => {
        const list = await apiJson(
          page,
          'GET',
          `${baseURL}/api/my/leave?from=0001-01-01&to=9999-12-31`,
          allowedOrigins,
          egressAudit,
        )
        afterTransfer.staffMyLeaveStatus = list.status
        expect(list.status, JSON.stringify(list.json)).toBe(200)
        const body = asRecord(list.json, 'myLeave')
        const requests = asArray(body.requests, 'myLeave.requests').map((row) =>
          asRecord(row, 'myLeave.request'),
        )
        const visible = requests.find((row) => row.id === eastRequestId)
        expect(visible).toBeDefined()
        afterTransfer.staffCanWithdraw = visible?.canWithdraw === true
        expect(afterTransfer.staffCanWithdraw).toBe(false)
        const branches = asArray(body.branches, 'myLeave.branches').map((row) =>
          asRecord(row, 'myLeave.branch'),
        )
        expect(branches.map((row) => row.id)).toEqual([westId])

        const withdraw = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave/${eastRequestId}/withdraw`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: randomUUID(), data: { expectedVersion: 1 } },
        )
        afterTransfer.staffWithdrawStatus = withdraw.status
        expect(withdraw.status).toBe(404)
        expect(asRecord(withdraw.json, 'withdraw').code).toBe('LEAVE_UNAVAILABLE')

        const previewEast = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave/preview`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              branchId: eastId,
              typeId: seeded.typeId,
              startDate: dayEast,
              endDate: dayEast,
            },
          },
        )
        afterTransfer.staffPreviewEastStatus = previewEast.status
        expect(previewEast.status).toBe(404)
        expect(asRecord(previewEast.json, 'previewEast').code).toBe('LEAVE_UNAVAILABLE')
      },
    })

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const approve = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${eastRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        afterTransfer.ownerApproveStatus = approve.status
        expect(approve.status, JSON.stringify(approve.json)).toBe(200)
        expect(asRecord(approve.json, 'ownerApprove').state).toBe('approved')
      },
    })

    const finalState = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const result = await client.query<{ state: string; version: number }>(
        `SELECT state, version FROM public.leave_requests WHERE tenant_id = $1 AND id = $2`,
        [tenantId, eastRequestId],
      )
      return result.rows[0]
    })
    expect(finalState).toEqual({ state: 'approved', version: 2 })

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    writeEvidenceJson(testInfo.outputPath('salon-t097-49-evidence.json'), {
      baselineSha,
      item: 2,
      eastQueueBefore: beforeTransfer,
      transferStatus,
      afterTransfer,
      finalState: 'approved',
      finalVersion: 2,
    })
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
// T097 item 3 — Leave over a published shift
// ============================================================================

test('T097 item 3: leave over a published shift reports ROSTER_CHANGED, rebinds, returns LEAVE_COVERED and marks attendance results', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('en-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const tenantId = company.id
    const owner = company.personas.owner
    const branchId = company.branches.east.id
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const passwordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
    const today = civilDateInTz(TIMEZONE_KUWAIT)
    const day = addDaysCivil(today, 2)

    const seeded = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
      const stylist = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.linked.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Linked Stylist',
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T097-SHIFT',
      })
      const typeId = await seedLeaveType(client, {
        tenantId,
        createdBy: owner.id,
        name: 'Annual',
        paid: true,
      })
      await seedAllowance(client, {
        tenantId,
        userId: stylist.id,
        typeId,
        year: Number(day.slice(0, 4)),
        openingDays: 10,
        createdBy: owner.id,
      })
      const shift = await seedPublishedShift(client, {
        tenantId,
        ownerId: owner.id,
        branchId,
        userId: stylist.id,
        workingDate: day,
        name: 'T097 Published Shift',
      })
      await seedAttendancePolicy(client, tenantId, owner.id)
      return { stylist, typeId, shift }
    })

    const stylistPersona: SalonPersonaAccount = {
      key: 'self',
      id: seeded.stylist.id,
      email: seeded.stylist.email,
      fullName: seeded.stylist.fullName,
      role: 'technician',
      accessMode: 'company',
      branchId: null,
      password: owner.password,
    }
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug

    let staleSubmitStatus = 0
    let staleSubmitCode = ''
    let requestId = ''
    let previewRevision1 = ''
    let previewRevision2 = ''
    let initialPreviewOccurrenceId: string | null = null
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: stylistPersona,
      locale: 'en',
      run: async (page) => {
        const preview1 = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave/preview`,
          allowedOrigins,
          egressAudit,
          { data: { branchId, typeId: seeded.typeId, startDate: day, endDate: day } },
        )
        expect(preview1.status, JSON.stringify(preview1.json)).toBe(200)
        const body1 = asRecord(preview1.json, 'preview1')
        previewRevision1 = asString(body1.previewRevision, 'previewRevision1')
        const dates1 = asArray(body1.dates, 'preview1.dates').map((row) =>
          asRecord(row, 'preview1.date'),
        )
        expect(dates1).toHaveLength(1)
        initialPreviewOccurrenceId = asString(dates1[0].occurrenceId, 'initialOccurrenceId')
        expect(initialPreviewOccurrenceId).toBe(seeded.shift.occurrenceId)

        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          await updateShiftOccurrenceTimes(client, {
            tenantId,
            occurrenceId: seeded.shift.occurrenceId,
            workingDate: day,
            startLocal: '10:00',
            endLocal: '18:00',
          })
        })

        const staleSubmit = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId,
              typeId: seeded.typeId,
              startDate: day,
              endDate: day,
              previewRevision: previewRevision1,
            },
          },
        )
        staleSubmitStatus = staleSubmit.status
        staleSubmitCode = asString(
          asRecord(staleSubmit.json, 'staleSubmit').code,
          'staleSubmit.code',
        )
        expect(staleSubmit.status).toBe(409)
        expect(staleSubmitCode).toBe('ROSTER_CHANGED')

        const preview2 = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave/preview`,
          allowedOrigins,
          egressAudit,
          { data: { branchId, typeId: seeded.typeId, startDate: day, endDate: day } },
        )
        expect(preview2.status, JSON.stringify(preview2.json)).toBe(200)
        const body2 = asRecord(preview2.json, 'preview2')
        previewRevision2 = asString(body2.previewRevision, 'previewRevision2')
        expect(previewRevision2).not.toBe(previewRevision1)
        const dates2 = asArray(body2.dates, 'preview2.dates').map((row) =>
          asRecord(row, 'preview2.date'),
        )
        expect(asString(dates2[0].occurrenceId, 'reboundOccurrenceId')).toBe(
          seeded.shift.occurrenceId,
        )

        const submit = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId,
              typeId: seeded.typeId,
              startDate: day,
              endDate: day,
              previewRevision: previewRevision2,
            },
          },
        )
        expect(submit.status, JSON.stringify(submit.json)).toBe(200)
        requestId = asString(asRecord(submit.json, 'submit').id, 'submit.id')
      },
    })

    const beforeApprove = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const result = await client.query<{
        id: string
        occurrence_id: string | null
        binding_revision: string
      }>(
        `SELECT id, occurrence_id, binding_revision
         FROM public.leave_dates
         WHERE tenant_id = $1 AND request_id = $2 AND day = $3::date`,
        [tenantId, requestId, day],
      )
      const row = result.rows[0]
      if (!row) throw new Error('T097 item 3 pending leave_dates row was not found before approval.')
      expect(row.occurrence_id).toBe(seeded.shift.occurrenceId)
      const bindingRevision = asString(row.binding_revision, 'beforeApprove.binding_revision')
      expect(bindingRevision.length).toBeGreaterThan(0)
      return {
        id: row.id,
        occurrence_id: seeded.shift.occurrenceId,
        binding_revision: bindingRevision,
      }
    })

    let approveStatus = 0
    let replacementStatus = 0
    let replacedOccurrenceId = ''
    let rosterPreviewStatus = 0
    let rosterPreviewCode = ''
    let rosterConflicts = 0
    let attendanceResultLeaveCovered = false
    let attendanceResultWorkedOnLeave = false
    let periodOvertimeStatus = ''
    let periodUnits = 0
    let periodWorkedOnLeave = false
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const secondShift = await apiJson(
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
              name: 'T097 Rebound Shift 10-18',
              startTime: '10:00',
              endTime: '18:00',
            },
          },
        )
        expect(secondShift.status, JSON.stringify(secondShift.json)).toBe(200)
        const secondShiftBody = asRecord(secondShift.json, 'secondShift')
        const secondShiftDefinitionId = asString(
          secondShiftBody.definitionId,
          'secondShift.definitionId',
        )
        const secondShiftDefinitionVersion = asNumber(
          secondShiftBody.version,
          'secondShift.version',
        )
        expect(secondShiftDefinitionVersion).toBeGreaterThan(0)

        const replaceIntent = {
          action: 'replace' as const,
          branchId,
          occurrenceId: seeded.shift.occurrenceId,
          definitionId: secondShiftDefinitionId,
          definitionVersion: secondShiftDefinitionVersion,
          date: day,
          offsets: [],
        }
        const replacePreview = await apiJson(
          page,
          'POST',
          `${baseURL}/api/attendance/roster/preview`,
          allowedOrigins,
          egressAudit,
          { data: replaceIntent },
        )
        expect(replacePreview.status, JSON.stringify(replacePreview.json)).toBe(200)
        const replacePreviewBody = asRecord(replacePreview.json, 'replacePreview')
        const replacePreviewRevision = asString(
          replacePreviewBody.previewRevision,
          'replacePreview.previewRevision',
        )
        const replaceRows = asArray(
          replacePreviewBody.occurrences,
          'replacePreview.occurrences',
        ).map((row) => asRecord(row, 'replacePreview.occurrence'))
        expect(replaceRows).toHaveLength(1)
        expect(replaceRows[0].userId).toBe(seeded.stylist.id)

        const replaceResult = await apiJson(
          page,
          'POST',
          `${baseURL}/api/attendance/roster`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { ...replaceIntent, previewRevision: replacePreviewRevision },
          },
        )
        replacementStatus = replaceResult.status
        expect(replaceResult.status, JSON.stringify(replaceResult.json)).toBe(200)
        const replaceBody = asRecord(replaceResult.json, 'replaceWrite')
        const occurrenceIds = asArray(
          replaceBody.occurrenceIds,
          'replaceWrite.occurrenceIds',
        ).map((entry, index) => asString(entry, `replaceWrite.occurrenceIds[${index}]`))
        expect(occurrenceIds.length).toBeGreaterThanOrEqual(2)
        expect(occurrenceIds[0]).toBe(seeded.shift.occurrenceId)
        replacedOccurrenceId = occurrenceIds[1]
        expect(replacedOccurrenceId).not.toBe(seeded.shift.occurrenceId)

        const afterReplace = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const request = await client.query<{ state: string }>(
            `SELECT state FROM public.leave_requests WHERE tenant_id = $1 AND id = $2`,
            [tenantId, requestId],
          )
          const date = await client.query<{
            id: string
            occurrence_id: string | null
            binding_revision: string
          }>(
            `SELECT id, occurrence_id, binding_revision
             FROM public.leave_dates
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, beforeApprove.id],
          )
          return { request: request.rows[0], date: date.rows[0] }
        })
        expect(afterReplace.request?.state).toBe('pending')
        expect(afterReplace.date?.id).toBe(beforeApprove.id)
        expect(afterReplace.date?.occurrence_id).toBe(beforeApprove.occurrence_id)
        expect(afterReplace.date?.binding_revision).toBe(beforeApprove.binding_revision)

        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          await seedCompleteAttendance(client, {
            tenantId,
            userId: seeded.stylist.id,
            branchId,
            recordedBy: owner.id,
            date: day,
            clockInLocal: '10:00',
            clockOutLocal: '18:00',
          })
        })

        const approve = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${requestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        approveStatus = approve.status
        expect(approve.status, JSON.stringify(approve.json)).toBe(200)
        expect(asRecord(approve.json, 'approve').state).toBe('approved')

        const rosterPreview = await apiJson(
          page,
          'POST',
          `${baseURL}/api/attendance/roster/preview`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              action: 'cancel',
              occurrenceId: replacedOccurrenceId,
              branchId,
            },
          },
        )
        rosterPreviewStatus = rosterPreview.status
        const rosterBody = asRecord(rosterPreview.json, 'rosterPreview')
        rosterPreviewCode = asString(rosterBody.code, 'rosterPreview.code')
        expect(rosterPreview.status).toBe(409)
        expect(rosterPreviewCode).toBe('LEAVE_COVERED')
        const conflicts = asArray(rosterBody.conflicts, 'rosterPreview.conflicts').map((row) =>
          asRecord(row, 'rosterConflict'),
        )
        rosterConflicts = conflicts.length
        expect(conflicts).toHaveLength(1)
        expect(conflicts[0].userId).toBe(seeded.stylist.id)
        expect(conflicts[0].workingDate).toBe(day)

        const results = await apiJson(
          page,
          'GET',
          `${baseURL}/api/attendance/results?from=${day}&to=${day}&userId=${seeded.stylist.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(results.status, JSON.stringify(results.json)).toBe(200)
        const resultRows = asArray(
          asRecord(results.json, 'results').rows,
          'results.rows',
        ).map((row) => asRecord(row, 'result.row'))
        const resultRow = resultRows.find(
          (row) =>
            row.userId === seeded.stylist.id &&
            row.workingDate === day &&
            row.occurrenceId === replacedOccurrenceId,
        )
        expect(resultRow).toBeDefined()
        attendanceResultLeaveCovered = resultRow?.leaveCovered === true
        attendanceResultWorkedOnLeave = resultRow?.workedOnLeave === true
        expect(attendanceResultLeaveCovered).toBe(true)
        expect(attendanceResultWorkedOnLeave).toBe(true)

        const period = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/period?from=${day}&to=${day}&userId=${seeded.stylist.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(period.status, JSON.stringify(period.json)).toBe(200)
        const periodRows = asArray(
          asRecord(period.json, 'period').rows,
          'period.rows',
        ).map((row) => asRecord(row, 'period.row'))
        const periodRow = periodRows.find(
          (row) => row.occurrenceId === replacedOccurrenceId && row.workingDate === day,
        )
        expect(periodRow).toBeDefined()
        periodOvertimeStatus = asString(periodRow?.overtimeStatus, 'period.overtimeStatus')
        periodUnits = asNumber(periodRow?.units, 'period.units')
        periodWorkedOnLeave = periodRow?.workedOnLeave === true
        expect(periodOvertimeStatus).toBe('covered')
        expect(periodUnits).toBe(1)
        expect(periodWorkedOnLeave).toBe(true)
      },
    })

    const afterApprove = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const result = await client.query<{
        id: string
        occurrence_id: string | null
        binding_revision: string
      }>(
        `SELECT id, occurrence_id, binding_revision
         FROM public.leave_dates
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, beforeApprove.id],
      )
      const row = result.rows[0]
      if (!row) throw new Error('T097 item 3 leave_dates row disappeared on approval.')
      return {
        id: row.id,
        occurrence_id: asString(row.occurrence_id, 'afterApprove.occurrence_id'),
        binding_revision: asString(row.binding_revision, 'afterApprove.binding_revision'),
      }
    })
    expect(afterApprove.id).toBe(beforeApprove.id)
    expect(afterApprove.binding_revision).not.toBe(beforeApprove.binding_revision)
    expect(afterApprove.occurrence_id).toBe(replacedOccurrenceId)
    expect(afterApprove.occurrence_id).not.toBe(beforeApprove.occurrence_id)

    const binding = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const dates = await client.query<{ occurrence_id: string | null; active: boolean }>(
        `SELECT occurrence_id, active
         FROM public.leave_dates
         WHERE tenant_id = $1 AND request_id = $2 AND day = $3::date`,
        [tenantId, requestId, day],
      )
      const movements = await client.query<{ kind: string; delta_days: number }>(
        `SELECT kind, delta_days
         FROM public.leave_movements
         WHERE tenant_id = $1 AND request_id = $2
         ORDER BY calendar_year, kind`,
        [tenantId, requestId],
      )
      const request = await client.query<{ state: string; version: number }>(
        `SELECT state, version FROM public.leave_requests WHERE tenant_id = $1 AND id = $2`,
        [tenantId, requestId],
      )
      return { dates: dates.rows, movements: movements.rows, request: request.rows[0] }
    })
    expect(binding.request).toEqual({ state: 'approved', version: 2 })
    expect(binding.dates).toEqual([
      { occurrence_id: replacedOccurrenceId, active: true },
    ])
    expect(binding.movements).toEqual([{ kind: 'debit', delta_days: -1 }])

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    writeEvidenceJson(testInfo.outputPath('salon-t097-49-evidence.json'), {
      baselineSha,
      item: 3,
      initialPreviewOccurrenceMatched: initialPreviewOccurrenceId === seeded.shift.occurrenceId,
      staleSubmitStatus,
      staleSubmitCode,
      replacementStatus,
      replacedOccurrenceDiffers: replacedOccurrenceId !== seeded.shift.occurrenceId,
      approveStatus,
      reboundOnApprove: true,
      approvalBindingRevisionChanged: afterApprove.binding_revision !== beforeApprove.binding_revision,
      reboundOccurrenceMatches: afterApprove.occurrence_id === replacedOccurrenceId,
      rosterPreviewStatus,
      rosterPreviewCode,
      rosterConflicts,
      attendanceResultLeaveCovered,
      attendanceResultWorkedOnLeave,
      periodOvertimeStatus,
      periodUnits,
      periodWorkedOnLeave,
    })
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
// T097 item 4 — Year boundary crossing, balances, cancellation & retirement
// ============================================================================

test('T097 item 4: cross-year leave splits debits, cancellation restores both years, retired leave type refuses new use but stays readable', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('en-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const tenantId = company.id
    const owner = company.personas.owner
    const branchId = company.branches.east.id
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const passwordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
    const today = civilDateInTz(TIMEZONE_KUWAIT)
    const earliest = addDaysCivil(today, -7)
    let boundaryYear = Number(today.slice(0, 4))
    if (`${boundaryYear}-12-31` < earliest) boundaryYear += 1
    const startDate = `${boundaryYear}-12-31`
    const endDate = `${boundaryYear + 1}-01-01`
    let retireDay = addDaysCivil(today, 20)
    if (retireDay >= addDaysCivil(startDate, -2) && retireDay <= endDate) {
      retireDay = addDaysCivil(endDate, 4)
    }
    let retiredPreviewDay = addDaysCivil(retireDay, 2)
    let retireYear = Number(retireDay.slice(0, 4))
    if (Number(retiredPreviewDay.slice(0, 4)) !== retireYear) {
      retireDay = `${Number(retiredPreviewDay.slice(0, 4))}-01-05`
      retiredPreviewDay = addDaysCivil(retireDay, 2)
      retireYear = Number(retireDay.slice(0, 4))
    }
    expect(retireDay).not.toBe(startDate)
    expect(retireDay).not.toBe(endDate)
    expect(retiredPreviewDay).not.toBe(startDate)
    expect(retiredPreviewDay).not.toBe(endDate)

    const seeded = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
      const stylist = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.year.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Year Stylist',
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T097-YEAR',
      })
      const annualTypeId = await seedLeaveType(client, {
        tenantId,
        createdBy: owner.id,
        name: 'Annual',
        paid: true,
      })
      const retiringTypeId = await seedLeaveType(client, {
        tenantId,
        createdBy: owner.id,
        name: 'Seasonal',
        paid: true,
      })
      const annualLowId = await seedAllowance(client, {
        tenantId,
        userId: stylist.id,
        typeId: annualTypeId,
        year: boundaryYear,
        openingDays: 5,
        createdBy: owner.id,
      })
      const annualHighId = await seedAllowance(client, {
        tenantId,
        userId: stylist.id,
        typeId: annualTypeId,
        year: boundaryYear + 1,
        openingDays: 7,
        createdBy: owner.id,
      })
      await seedAllowance(client, {
        tenantId,
        userId: stylist.id,
        typeId: retiringTypeId,
        year: retireYear,
        openingDays: 3,
        createdBy: owner.id,
      })
      return {
        stylist,
        annualTypeId,
        retiringTypeId,
        annualLowId,
        annualHighId,
      }
    })

    const stylistPersona: SalonPersonaAccount = {
      key: 'self',
      id: seeded.stylist.id,
      email: seeded.stylist.email,
      fullName: seeded.stylist.fullName,
      role: 'technician',
      accessMode: 'company',
      branchId: null,
      password: owner.password,
    }
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug

    let crossYearRequestId = ''
    let historicalRequestId = ''
    let crossYearPreviewRevision = ''
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: stylistPersona,
      locale: 'en',
      run: async (page) => {
        const preview = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave/preview`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              branchId,
              typeId: seeded.annualTypeId,
              startDate,
              endDate,
            },
          },
        )
        expect(preview.status, JSON.stringify(preview.json)).toBe(200)
        const previewBody = asRecord(preview.json, 'preview')
        crossYearPreviewRevision = asString(
          previewBody.previewRevision,
          'crossYearPreviewRevision',
        )
        const slices = asArray(previewBody.slices, 'preview.slices').map((row) =>
          asRecord(row, 'preview.slice'),
        )
        expect(slices).toHaveLength(2)
        expect(slices[0]).toMatchObject({
          year: boundaryYear,
          days: 1,
          available: 5,
          projected: 4,
        })
        expect(slices[1]).toMatchObject({
          year: boundaryYear + 1,
          days: 1,
          available: 7,
          projected: 6,
        })
        const submit = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId,
              typeId: seeded.annualTypeId,
              startDate,
              endDate,
              previewRevision: crossYearPreviewRevision,
            },
          },
        )
        expect(submit.status, JSON.stringify(submit.json)).toBe(200)
        crossYearRequestId = asString(asRecord(submit.json, 'submit').id, 'submit.id')

        const retirePreview = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave/preview`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              branchId,
              typeId: seeded.retiringTypeId,
              startDate: retireDay,
              endDate: retireDay,
            },
          },
        )
        expect(retirePreview.status, JSON.stringify(retirePreview.json)).toBe(200)
        const retirePreviewRevision = asString(
          asRecord(retirePreview.json, 'retirePreview').previewRevision,
          'retirePreviewRevision',
        )
        const retireSubmit = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId,
              typeId: seeded.retiringTypeId,
              startDate: retireDay,
              endDate: retireDay,
              previewRevision: retirePreviewRevision,
            },
          },
        )
        expect(retireSubmit.status, JSON.stringify(retireSubmit.json)).toBe(200)
        historicalRequestId = asString(asRecord(retireSubmit.json, 'retireSubmit').id, 'retireSubmit.id')
      },
    })

    const ownerChecks: Record<string, unknown> = {}
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const approve = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${crossYearRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        expect(approve.status, JSON.stringify(approve.json)).toBe(200)
        const approveBody = asRecord(approve.json, 'approve')
        expect(approveBody.state).toBe('approved')
        const quantities = asArray(approveBody.quantities, 'approve.quantities').map((row) =>
          asRecord(row, 'approve.quantity'),
        )
        expect(quantities).toEqual([
          { year: boundaryYear, deltaDays: -1 },
          { year: boundaryYear + 1, deltaDays: -1 },
        ])

        const debits = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const rows = await client.query<{
            kind: string
            calendar_year: number
            delta_days: number
            allowance_id: string
          }>(
            `SELECT kind, calendar_year, delta_days, allowance_id
             FROM public.leave_movements
             WHERE tenant_id = $1 AND request_id = $2
             ORDER BY calendar_year, kind`,
            [tenantId, crossYearRequestId],
          )
          return rows.rows
        })
        expect(debits).toEqual([
          {
            kind: 'debit',
            calendar_year: boundaryYear,
            delta_days: -1,
            allowance_id: seeded.annualLowId,
          },
          {
            kind: 'debit',
            calendar_year: boundaryYear + 1,
            delta_days: -1,
            allowance_id: seeded.annualHighId,
          },
        ])
        ownerChecks.debits = debits.length

        const lowDuring = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/allowances?userId=${seeded.stylist.id}&typeId=${seeded.annualTypeId}&year=${boundaryYear}`,
          allowedOrigins,
          egressAudit,
        )
        expect(lowDuring.status).toBe(200)
        expect(asRecord(lowDuring.json, 'lowDuring').available).toBe(4)
        const highDuring = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/allowances?userId=${seeded.stylist.id}&typeId=${seeded.annualTypeId}&year=${boundaryYear + 1}`,
          allowedOrigins,
          egressAudit,
        )
        expect(highDuring.status).toBe(200)
        expect(asRecord(highDuring.json, 'highDuring').available).toBe(6)

        const cancel = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${crossYearRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'cancel',
              expectedVersion: 2,
              reason: 'T097 cancellation across years',
            },
          },
        )
        expect(cancel.status, JSON.stringify(cancel.json)).toBe(200)
        const cancelBody = asRecord(cancel.json, 'cancel')
        expect(cancelBody.state).toBe('cancelled')
        const cancelQuantities = asArray(cancelBody.quantities, 'cancel.quantities').map((row) =>
          asRecord(row, 'cancel.quantity'),
        )
        expect(cancelQuantities).toEqual([
          { year: boundaryYear, deltaDays: 1 },
          { year: boundaryYear + 1, deltaDays: 1 },
        ])

        const restoredMovements = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const rows = await client.query<{
              kind: string
              calendar_year: number
              delta_days: number
              allowance_id: string
            }>(
              `SELECT kind, calendar_year, delta_days, allowance_id
               FROM public.leave_movements
               WHERE tenant_id = $1 AND request_id = $2
               ORDER BY calendar_year, kind`,
              [tenantId, crossYearRequestId],
            )
            return rows.rows
          },
        )
        expect(restoredMovements).toHaveLength(4)
        expect(restoredMovements).toEqual(
          expect.arrayContaining([
            {
              kind: 'debit',
              calendar_year: boundaryYear,
              delta_days: -1,
              allowance_id: seeded.annualLowId,
            },
            {
              kind: 'credit',
              calendar_year: boundaryYear,
              delta_days: 1,
              allowance_id: seeded.annualLowId,
            },
            {
              kind: 'debit',
              calendar_year: boundaryYear + 1,
              delta_days: -1,
              allowance_id: seeded.annualHighId,
            },
            {
              kind: 'credit',
              calendar_year: boundaryYear + 1,
              delta_days: 1,
              allowance_id: seeded.annualHighId,
            },
          ]),
        )
        ownerChecks.restoredMovements = restoredMovements.length

        const lowRestored = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/allowances?userId=${seeded.stylist.id}&typeId=${seeded.annualTypeId}&year=${boundaryYear}`,
          allowedOrigins,
          egressAudit,
        )
        expect(lowRestored.status).toBe(200)
        expect(asRecord(lowRestored.json, 'lowRestored').available).toBe(5)
        const highRestored = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/allowances?userId=${seeded.stylist.id}&typeId=${seeded.annualTypeId}&year=${boundaryYear + 1}`,
          allowedOrigins,
          egressAudit,
        )
        expect(highRestored.status).toBe(200)
        expect(asRecord(highRestored.json, 'highRestored').available).toBe(7)

        const approveHistorical = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${historicalRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        expect(approveHistorical.status, JSON.stringify(approveHistorical.json)).toBe(200)
        expect(asRecord(approveHistorical.json, 'approveHistorical').state).toBe('approved')

        const retire = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/types/${seeded.retiringTypeId}/retire`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: randomUUID(), data: {} },
        )
        expect(retire.status, JSON.stringify(retire.json)).toBe(200)
        expect(asRecord(retire.json, 'retire').retired).toBe(true)

        const historicalDetail = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/requests/${historicalRequestId}`,
          allowedOrigins,
          egressAudit,
        )
        expect(historicalDetail.status, JSON.stringify(historicalDetail.json)).toBe(200)
        const detailBody = asRecord(historicalDetail.json, 'historicalDetail')
        expect(detailBody.state).toBe('approved')
        expect(detailBody.typeId).toBe(seeded.retiringTypeId)

        const historicalAllowance = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/allowances?userId=${seeded.stylist.id}&typeId=${seeded.retiringTypeId}&year=${retireYear}`,
          allowedOrigins,
          egressAudit,
        )
        expect(historicalAllowance.status, JSON.stringify(historicalAllowance.json)).toBe(200)
        expect(asRecord(asRecord(historicalAllowance.json, 'historicalAllowance').type, 'type').retired).toBe(true)
      },
    })

    const employeeChecks = {
      balanceLow: 0,
      balanceHigh: 0,
      historicalVisible: false,
      retiredPreviewStatus: 0,
      retiredPreviewCode: '',
      retiredSubmitStatus: 0,
      retiredSubmitCode: '',
    }
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: stylistPersona,
      locale: 'en',
      run: async (page) => {
        const lowBalances = await apiJson(
          page,
          'GET',
          `${baseURL}/api/my/leave/balances?year=${boundaryYear}`,
          allowedOrigins,
          egressAudit,
        )
        expect(lowBalances.status, JSON.stringify(lowBalances.json)).toBe(200)
        const lowAnnual = asArray(
          asRecord(lowBalances.json, 'lowBalances').balances,
          'lowBalances.balances',
        )
          .map((row) => asRecord(row, 'balance'))
          .find((row) => asRecord(row.type, 'balance.type').id === seeded.annualTypeId)
        expect(lowAnnual).toBeDefined()
        employeeChecks.balanceLow = asNumber(lowAnnual?.available, 'low.available')
        expect(employeeChecks.balanceLow).toBe(5)

        const highBalances = await apiJson(
          page,
          'GET',
          `${baseURL}/api/my/leave/balances?year=${boundaryYear + 1}`,
          allowedOrigins,
          egressAudit,
        )
        expect(highBalances.status, JSON.stringify(highBalances.json)).toBe(200)
        const highAnnual = asArray(
          asRecord(highBalances.json, 'highBalances').balances,
          'highBalances.balances',
        )
          .map((row) => asRecord(row, 'balance'))
          .find((row) => asRecord(row.type, 'balance.type').id === seeded.annualTypeId)
        expect(highAnnual).toBeDefined()
        employeeChecks.balanceHigh = asNumber(highAnnual?.available, 'high.available')
        expect(employeeChecks.balanceHigh).toBe(7)

        const list = await apiJson(
          page,
          'GET',
          `${baseURL}/api/my/leave?from=0001-01-01&to=9999-12-31`,
          allowedOrigins,
          egressAudit,
        )
        expect(list.status, JSON.stringify(list.json)).toBe(200)
        const requests = asArray(
          asRecord(list.json, 'myLeave').requests,
          'myLeave.requests',
        ).map((row) => asRecord(row, 'myLeave.request'))
        const historical = requests.find((row) => row.id === historicalRequestId)
        expect(historical).toBeDefined()
        expect(historical?.state).toBe('approved')
        employeeChecks.historicalVisible = historical?.typeId === seeded.retiringTypeId

        const retiredPreview = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave/preview`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              branchId,
              typeId: seeded.retiringTypeId,
              startDate: retiredPreviewDay,
              endDate: retiredPreviewDay,
            },
          },
        )
        employeeChecks.retiredPreviewStatus = retiredPreview.status
        employeeChecks.retiredPreviewCode = asString(
          asRecord(retiredPreview.json, 'retiredPreview').code,
          'retiredPreview.code',
        )
        expect(retiredPreview.status).toBe(404)
        expect(employeeChecks.retiredPreviewCode).toBe('LEAVE_UNAVAILABLE')

        const retiredSubmit = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId,
              typeId: seeded.retiringTypeId,
              startDate: retiredPreviewDay,
              endDate: retiredPreviewDay,
              previewRevision: 'a'.repeat(64),
            },
          },
        )
        employeeChecks.retiredSubmitStatus = retiredSubmit.status
        employeeChecks.retiredSubmitCode = asString(
          asRecord(retiredSubmit.json, 'retiredSubmit').code,
          'retiredSubmit.code',
        )
        expect(retiredSubmit.status).toBe(404)
        expect(employeeChecks.retiredSubmitCode).toBe('LEAVE_UNAVAILABLE')
      },
    })

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    writeEvidenceJson(testInfo.outputPath('salon-t097-49-evidence.json'), {
      baselineSha,
      item: 4,
      boundaryYear,
      ownerChecks,
      employeeChecks,
    })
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
// T097 item 5 — Overtime with leave, changed source & invalid minutes
// ============================================================================

test('T097 item 5: overtime blocked/covered by leave, changed attendance source review, stale 409 and invalid minutes 21/0/12.5 with reason', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('en-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const tenantId = company.id
    const owner = company.personas.owner
    const branchId = company.branches.east.id
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const passwordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
    const today = civilDateInTz(TIMEZONE_KUWAIT)
    const leaveDay = addDaysCivil(today, -1)
    const changedSourceDay = addDaysCivil(today, -2)
    const invalidMinutesDay = addDaysCivil(today, -3)

    const seeded = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
      const staff = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.ot.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Overtime Stylist',
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T097-OT',
      })
      const typeId = await seedLeaveType(client, {
        tenantId,
        createdBy: owner.id,
        name: 'Annual',
        paid: true,
      })
      await seedAllowance(client, {
        tenantId,
        userId: staff.id,
        typeId,
        year: Number(leaveDay.slice(0, 4)),
        openingDays: 10,
        createdBy: owner.id,
      })
      const leaveShift = await seedPublishedShift(client, {
        tenantId,
        ownerId: owner.id,
        branchId,
        userId: staff.id,
        workingDate: leaveDay,
        name: 'T097 Leave Day Shift',
      })
      await seedCompleteAttendance(client, {
        tenantId,
        userId: staff.id,
        branchId,
        recordedBy: owner.id,
        date: leaveDay,
      })
      const changedShift = await seedPublishedShift(client, {
        tenantId,
        ownerId: owner.id,
        branchId,
        userId: staff.id,
        workingDate: changedSourceDay,
        name: 'T097 Changed Source Shift',
      })
      const changedAttendanceId = await seedCompleteAttendance(client, {
        tenantId,
        userId: staff.id,
        branchId,
        recordedBy: owner.id,
        date: changedSourceDay,
      })
      const invalidShift = await seedPublishedShift(client, {
        tenantId,
        ownerId: owner.id,
        branchId,
        userId: staff.id,
        workingDate: invalidMinutesDay,
        name: 'T097 Invalid Minutes Shift',
      })
      await seedCompleteAttendance(client, {
        tenantId,
        userId: staff.id,
        branchId,
        recordedBy: owner.id,
        date: invalidMinutesDay,
      })
      return {
        staff,
        typeId,
        leaveShift,
        changedShift,
        changedAttendanceId,
        invalidShift,
      }
    })

    const staffPersona: SalonPersonaAccount = {
      key: 'self',
      id: seeded.staff.id,
      email: seeded.staff.email,
      fullName: seeded.staff.fullName,
      role: 'technician',
      accessMode: 'company',
      branchId: null,
      password: owner.password,
    }
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug

    let leaveRequestId = ''
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: staffPersona,
      locale: 'en',
      run: async (page) => {
        const preview = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave/preview`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              branchId,
              typeId: seeded.typeId,
              startDate: leaveDay,
              endDate: leaveDay,
            },
          },
        )
        expect(preview.status, JSON.stringify(preview.json)).toBe(200)
        const previewRevision = asString(
          asRecord(preview.json, 'preview').previewRevision,
          'previewRevision',
        )
        const submit = await apiJson(
          page,
          'POST',
          `${baseURL}/api/my/leave`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId,
              typeId: seeded.typeId,
              startDate: leaveDay,
              endDate: leaveDay,
              previewRevision,
            },
          },
        )
        expect(submit.status, JSON.stringify(submit.json)).toBe(200)
        leaveRequestId = asString(asRecord(submit.json, 'submit').id, 'submit.id')
      },
    })

    const evidence: Record<string, unknown> = {}
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const readOvertimeRow = async (day: string): Promise<JsonObject> => {
          const queue = await apiJson(
            page,
            'GET',
            `${baseURL}/api/leave/overtime?from=${day}&to=${day}&userId=${seeded.staff.id}`,
            allowedOrigins,
            egressAudit,
          )
          expect(queue.status, JSON.stringify(queue.json)).toBe(200)
          const rows = asArray(
            asRecord(queue.json, 'overtimeQueue').rows,
            'overtimeQueue.rows',
          ).map((row) => asRecord(row, 'overtimeRow'))
          const row = rows.find((entry) => entry.occurrenceId !== null && entry.workingDate === day)
          if (!row) throw new Error(`Overtime row was not found for ${day}.`)
          return row
        }

        // Pending leave blocks overtime.
        const blockedRow = await readOvertimeRow(leaveDay)
        expect(blockedRow.state).toBe('blocked')
        expect(blockedRow.proposedMinutes).toBeNull()
        expect(blockedRow.canDecide).toBe(false)
        const blockedDecision = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/overtime/${seeded.leaveShift.occurrenceId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'approve',
              sourceRevision: asString(blockedRow.sourceRevision, 'blocked.sourceRevision'),
            },
          },
        )
        expect(blockedDecision.status).toBe(409)
        expect(asRecord(blockedDecision.json, 'blockedDecision').code).toBe('SOURCE_CHANGED')

        const approveLeave = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${leaveRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        expect(approveLeave.status, JSON.stringify(approveLeave.json)).toBe(200)
        expect(asRecord(approveLeave.json, 'approveLeave').state).toBe('approved')

        // Approved leave covers overtime.
        const coveredRow = await readOvertimeRow(leaveDay)
        expect(coveredRow.state).toBe('covered')
        expect(coveredRow.proposedMinutes).toBeNull()
        expect(coveredRow.canDecide).toBe(false)
        const coveredDecision = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/overtime/${seeded.leaveShift.occurrenceId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'approve',
              sourceRevision: asString(coveredRow.sourceRevision, 'covered.sourceRevision'),
            },
          },
        )
        expect(coveredDecision.status).toBe(409)
        expect(asRecord(coveredDecision.json, 'coveredDecision').code).toBe('SOURCE_CHANGED')
        evidence.leaveOvertime = {
          blockedState: blockedRow.state,
          blockedDecisionStatus: blockedDecision.status,
          coveredState: coveredRow.state,
          coveredDecisionStatus: coveredDecision.status,
        }

        // Clean occurrence approved, then attendance source changes.
        const pendingRow = await readOvertimeRow(changedSourceDay)
        expect(pendingRow.state).toBe('pending')
        expect(pendingRow.proposedMinutes).toBe(20)
        expect(pendingRow.canDecide).toBe(true)
        expect(pendingRow.decisionId).toBeNull()
        const oldRevision = asString(pendingRow.sourceRevision, 'pending.sourceRevision')
        const approveOvertime = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/overtime/${seeded.changedShift.occurrenceId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', sourceRevision: oldRevision },
          },
        )
        expect(approveOvertime.status, JSON.stringify(approveOvertime.json)).toBe(200)
        expect(asRecord(approveOvertime.json, 'approveOvertime').approvedMinutes).toBe(20)

        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          await updateAttendanceClockOut(client, {
            tenantId,
            attendanceId: seeded.changedAttendanceId,
            date: changedSourceDay,
            clockOutLocal: '17:05',
          })
        })

        const changedRow = await readOvertimeRow(changedSourceDay)
        const newRevision = asString(changedRow.sourceRevision, 'changed.sourceRevision')
        expect(newRevision).not.toBe(oldRevision)
        expect(changedRow.state).toBe('pending')
        expect(changedRow.proposedMinutes).toBe(5)
        expect(changedRow.decisionId).toBeNull()
        expect(changedRow.canDecide).toBe(true)

        const staleDecision = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/overtime/${seeded.changedShift.occurrenceId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', sourceRevision: oldRevision },
          },
        )
        expect(staleDecision.status).toBe(409)
        expect(asRecord(staleDecision.json, 'staleDecision').code).toBe('SOURCE_CHANGED')

        const period = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/period?from=${changedSourceDay}&to=${changedSourceDay}&userId=${seeded.staff.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(period.status, JSON.stringify(period.json)).toBe(200)
        const periodRows = asArray(
          asRecord(period.json, 'period').rows,
          'period.rows',
        ).map((row) => asRecord(row, 'period.row'))
        const periodRow = periodRows.find(
          (row) => row.occurrenceId === seeded.changedShift.occurrenceId,
        )
        expect(periodRow).toBeDefined()
        expect(periodRow?.overtimeStatus).toBe('pending')
        expect(periodRow?.proposedMinutes).toBe(5)
        expect(periodRow?.approvedMinutes).toBe(0)
        expect(periodRow?.decisionId).toBeNull()
        expect(periodRow?.sourceRevision).toBe(newRevision)

        const freshDecision = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/overtime/${seeded.changedShift.occurrenceId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', sourceRevision: newRevision },
          },
        )
        expect(freshDecision.status, JSON.stringify(freshDecision.json)).toBe(200)
        expect(asRecord(freshDecision.json, 'freshDecision').approvedMinutes).toBe(5)
        evidence.changedSource = {
          revisionChanged: newRevision !== oldRevision,
          changedState: changedRow.state,
          changedProposedMinutes: changedRow.proposedMinutes,
          staleDecisionStatus: staleDecision.status,
          staleDecisionCode: asRecord(staleDecision.json, 'staleDecision').code,
          freshDecisionStatus: freshDecision.status,
        }

        // Invalid partial minutes with a valid non-empty reason.
        const invalidRow = await readOvertimeRow(invalidMinutesDay)
        expect(invalidRow.state).toBe('pending')
        expect(invalidRow.proposedMinutes).toBe(20)
        const invalidRevision = asString(invalidRow.sourceRevision, 'invalid.sourceRevision')
        const invalidResults: Record<string, unknown> = {}
        for (const input of [
          { label: 'above_available', minutes: 21, expectedStatus: 409, expectedCode: 'INVALID_MINUTES' },
          { label: 'zero', minutes: 0, expectedStatus: 400, expectedCode: 'INVALID_REQUEST' },
          { label: 'decimal', minutes: 12.5, expectedStatus: 400, expectedCode: 'INVALID_REQUEST' },
        ]) {
          const attempt = await apiJson(
            page,
            'POST',
            `${baseURL}/api/leave/overtime/${seeded.invalidShift.occurrenceId}/decision`,
            allowedOrigins,
            egressAudit,
            {
              idempotencyKey: randomUUID(),
              data: {
                action: 'partial',
                sourceRevision: invalidRevision,
                minutes: input.minutes,
                reason: 'T097 valid non-empty reason',
              },
            },
          )
          const code = asString(
            asRecord(attempt.json, `invalid-${input.label}`).code,
            `invalid-${input.label}.code`,
          )
          expect(attempt.status, `${input.label}: ${code}`).toBe(input.expectedStatus)
          expect(code).toBe(input.expectedCode)
          invalidResults[input.label] = { status: attempt.status, code }
        }
        const decisionsCount = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const result = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count
               FROM public.overtime_decisions
               WHERE tenant_id = $1 AND occurrence_id = $2`,
              [tenantId, seeded.invalidShift.occurrenceId],
            )
            return result.rows[0]?.count ?? 0
          },
        )
        expect(decisionsCount).toBe(0)
        evidence.invalidMinutes = { results: invalidResults, decisionsCount }

        // UI validation text and disabled Reduce button for all three values.
        await page.goto(`${baseURL}/c/${slug}/leave/overtime`, {
          waitUntil: 'domcontentloaded',
        })
        await expect(page.getByRole('heading', { name: 'Overtime', exact: true })).toBeVisible({
          timeout: 30_000,
        })
        await fillDateSpinbuttons(
          page,
          fieldByLabel(page, 'Start date'),
          invalidMinutesDay,
          'en',
        )
        await fillDateSpinbuttons(page, fieldByLabel(page, 'End date'), invalidMinutesDay, 'en')
        const queueResponse = page.waitForResponse((response) => {
          try {
            const url = new URL(response.url())
            return (
              url.pathname === '/api/leave/overtime' &&
              url.searchParams.get('from') === invalidMinutesDay &&
              url.searchParams.get('to') === invalidMinutesDay &&
              response.request().method() === 'GET'
            )
          } catch {
            return false
          }
        })
        await page.getByRole('button', { name: 'Refresh', exact: true }).click()
        const loaded = await queueResponse
        expect(loaded.status()).toBe(200)

        const row = page.locator('article').filter({ hasText: seeded.staff.fullName })
        await expect(row).toBeVisible({ timeout: 15_000 })
        const reasonInput = row.getByLabel('Decision reason', { exact: true })
        const minutesInput = row.getByLabel('Minutes', { exact: true })
        const reduceButton = row.getByRole('button', { name: 'Reduce', exact: true })
        const invalidText = row.getByText(
          'Enter a whole number below the proposed minutes.',
          { exact: true },
        )
        await reasonInput.fill('T097 valid UI reason')
        await minutesInput.fill('19')
        await expect(invalidText).toBeHidden()
        await expect(reduceButton).toBeEnabled()
        const valid19Enabled = true
        const uiInvalidStates: Record<string, unknown> = {}
        for (const badValue of ['21', '0', '12.5']) {
          await minutesInput.fill(badValue)
          await expect(invalidText).toBeVisible()
          await expect(reduceButton).toBeDisabled()
          uiInvalidStates[badValue] = { errorVisible: true, reduceDisabled: true }
        }
        evidence.uiValidMinutes = { valid19Enabled }
        evidence.uiInvalidMinutes = uiInvalidStates
      },
    })

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    writeEvidenceJson(testInfo.outputPath('salon-t097-49-evidence.json'), {
      baselineSha,
      item: 5,
      ...evidence,
    })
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
// T097 item 6 — Role denial, personal grant precedence & revocation
// ============================================================================

test('T097 item 6: unpermitted employee 403s, explicit role deny blocks personal grant, clearing deny allows approval, revocation is immediate', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('en-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const tenantId = company.id
    const owner = company.personas.owner
    const branchId = company.branches.east.id
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const passwordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
    const today = civilDateInTz(TIMEZONE_KUWAIT)
    const day = addDaysCivil(today, 10)
    const queryFrom = addDaysCivil(today, -7)
    const queryTo = addDaysCivil(today, 20)

    const seeded = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
      const approver = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.approver.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Role Approver',
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T097-APPROVER',
      })
      const subject = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.subject.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Leave Subject',
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T097-SUBJECT',
      })
      const typeId = await seedLeaveType(client, {
        tenantId,
        createdBy: owner.id,
        name: 'Annual',
        paid: true,
      })
      await seedAllowance(client, {
        tenantId,
        userId: subject.id,
        typeId,
        year: Number(day.slice(0, 4)),
        openingDays: 10,
        createdBy: owner.id,
      })
      const requestId = await insertPendingLeaveRequest(client, {
        tenantId,
        userId: subject.id,
        branchId,
        typeId,
        typeName: 'Annual',
        paid: true,
        startDate: day,
        endDate: day,
      })
      await client.query(
        `INSERT INTO public.role_permission_overrides (
           tenant_id, role, permission_key, is_granted, updated_by
         ) VALUES ($1, 'technician', 'approveLeaveOvertime', false, $2)`,
        [tenantId, owner.id],
      )
      return { approver, subject, requestId }
    })

    const approverPersona: SalonPersonaAccount = {
      key: 'self',
      id: seeded.approver.id,
      email: seeded.approver.email,
      fullName: seeded.approver.fullName,
      role: 'technician',
      accessMode: 'company',
      branchId: null,
      password: owner.password,
    }
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug

    const evidence: Record<string, unknown> = {}
    const assertUnpermitted = async (page: Page): Promise<void> => {
      const requests = await apiJson(
        page,
        'GET',
        `${baseURL}/api/leave/requests?from=${queryFrom}&to=${queryTo}`,
        allowedOrigins,
        egressAudit,
      )
      expect(requests.status).toBe(403)
      expect(asRecord(requests.json, 'requestsDenied').code).toBe('LEAVE_FORBIDDEN')
      const overtime = await apiJson(
        page,
        'GET',
        `${baseURL}/api/leave/overtime?from=${queryFrom}&to=${queryTo}`,
        allowedOrigins,
        egressAudit,
      )
      expect(overtime.status).toBe(403)
      expect(asRecord(overtime.json, 'overtimeDenied').code).toBe('LEAVE_FORBIDDEN')
      const detail = await apiJson(
        page,
        'GET',
        `${baseURL}/api/leave/requests/${seeded.requestId}`,
        allowedOrigins,
        egressAudit,
      )
      expect(detail.status).toBe(403)
      const decision = await apiJson(
        page,
        'POST',
        `${baseURL}/api/leave/requests/${seeded.requestId}/decision`,
        allowedOrigins,
        egressAudit,
        {
          idempotencyKey: randomUUID(),
          data: { action: 'approve', expectedVersion: 1 },
        },
      )
      expect(decision.status).toBe(403)
      expect(asRecord(decision.json, 'decisionDenied').code).toBe('LEAVE_FORBIDDEN')
      const overtimeDecision = await apiJson(
        page,
        'POST',
        `${baseURL}/api/leave/overtime/${randomUUID()}/decision`,
        allowedOrigins,
        egressAudit,
        {
          idempotencyKey: randomUUID(),
          data: { action: 'approve', sourceRevision: `ot:v1:${'0'.repeat(64)}` },
        },
      )
      expect(overtimeDecision.status).toBe(403)
    }

    const assertPreShellDashboardRedirect = async (
      page: Page,
      routePath: string,
    ): Promise<void> => {
      const response = await isolatedApiRequest(
        page.request,
        'GET',
        `${baseURL}${routePath}`,
        allowedOrigins,
        egressAudit,
      )
      expect(response.status()).toBe(307)
      const location = response.headers().location ?? ''
      expect(location.length).toBeGreaterThan(0)
      const resolvedLocation = new URL(location, `${baseURL}${routePath}`)
      expect(resolvedLocation.pathname).toBe(`/c/${slug}/dashboard`)
    }

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: approverPersona,
      locale: 'en',
      run: async (page) => {
        await assertPreShellDashboardRedirect(page, `/c/${slug}/leave/requests`)
        await assertPreShellDashboardRedirect(page, `/c/${slug}/leave/overtime`)
        await page.goto(`${baseURL}/c/${slug}/leave/requests`, {
          waitUntil: 'domcontentloaded',
        })
        await page.waitForURL((url) => url.pathname === `/c/${slug}/dashboard`, {
          timeout: 15_000,
        })
        expect(new URL(page.url()).pathname).toBe(`/c/${slug}/dashboard`)
        await page.goto(`${baseURL}/c/${slug}/leave/overtime`, {
          waitUntil: 'domcontentloaded',
        })
        await page.waitForURL((url) => url.pathname === `/c/${slug}/dashboard`, {
          timeout: 15_000,
        })
        expect(new URL(page.url()).pathname).toBe(`/c/${slug}/dashboard`)
        await assertUnpermitted(page)
        evidence.initialRoleDenied = true
        evidence.initialPagePreShellRedirect307 = true
      },
    })

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const grant = await apiJson(
          page,
          'PUT',
          `${baseURL}/api/leave/approval-grants`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { userId: seeded.approver.id, expectedVersion: 0, enabled: true },
          },
        )
        expect(grant.status, JSON.stringify(grant.json)).toBe(200)
        expect(asRecord(grant.json, 'grant').enabled).toBe(true)
        expect(asRecord(grant.json, 'grant').version).toBe(1)

        const read = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/approval-grants?userId=${seeded.approver.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(read.status, JSON.stringify(read.json)).toBe(200)
        const readBody = asRecord(read.json, 'grantRead')
        expect(readBody.enabled).toBe(true)
        expect(readBody.effective).toBe(false)
        expect(readBody.roleGranted).toBe(false)
        evidence.personalGrantWhileRoleDenied = {
          enabled: readBody.enabled,
          effective: readBody.effective,
          roleGranted: readBody.roleGranted,
        }
      },
    })

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: approverPersona,
      locale: 'en',
      run: async (page) => {
        await assertUnpermitted(page)
        evidence.personalGrantDoesNotOverrideExplicitRoleDeny = true
      },
    })

    await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      await client.query(
        `DELETE FROM public.role_permission_overrides
         WHERE tenant_id = $1 AND role = 'technician' AND permission_key = 'approveLeaveOvertime'`,
        [tenantId],
      )
    })

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const read = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/approval-grants?userId=${seeded.approver.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(read.status).toBe(200)
        const readBody = asRecord(read.json, 'grantReadAfterClear')
        expect(readBody.enabled).toBe(true)
        expect(readBody.effective).toBe(true)
        expect(readBody.roleGranted).toBe(false)
        evidence.grantEffectiveAfterRoleDenyCleared = readBody.effective === true
      },
    })

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: approverPersona,
      locale: 'en',
      run: async (page) => {
        const queue = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/requests?from=${queryFrom}&to=${queryTo}`,
          allowedOrigins,
          egressAudit,
        )
        expect(queue.status, JSON.stringify(queue.json)).toBe(200)
        const requests = asArray(
          asRecord(queue.json, 'queue').requests,
          'queue.requests',
        ).map((row) => asRecord(row, 'queue.request'))
        expect(requests.some((row) => row.id === seeded.requestId)).toBe(true)
        const approve = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${seeded.requestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        expect(approve.status, JSON.stringify(approve.json)).toBe(200)
        expect(asRecord(approve.json, 'approve').state).toBe('approved')
        evidence.personalGrantApprovalAfterDenyCleared = true

        // Keep this exact approver page/session open while the owner revokes the grant.
        await withActorPage({
          browser,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          tenantSlug: slug,
          tenantId,
          actor: owner,
          locale: 'en',
          run: async (ownerPage) => {
            const revoke = await apiJson(
              ownerPage,
              'PUT',
              `${baseURL}/api/leave/approval-grants`,
              allowedOrigins,
              egressAudit,
              {
                idempotencyKey: randomUUID(),
                data: { userId: seeded.approver.id, expectedVersion: 1, enabled: false },
              },
            )
            expect(revoke.status, JSON.stringify(revoke.json)).toBe(200)
            expect(asRecord(revoke.json, 'revoke').enabled).toBe(false)
            expect(asRecord(revoke.json, 'revoke').version).toBe(2)
            evidence.revokedVersion = 2
          },
        })

        const requestsAfterRevoke = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/requests?from=${queryFrom}&to=${queryTo}`,
          allowedOrigins,
          egressAudit,
        )
        expect(requestsAfterRevoke.status).toBe(403)
        expect(asRecord(requestsAfterRevoke.json, 'requestsRevoked').code).toBe('LEAVE_FORBIDDEN')
        const overtimeAfterRevoke = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/overtime?from=${queryFrom}&to=${queryTo}`,
          allowedOrigins,
          egressAudit,
        )
        expect(overtimeAfterRevoke.status).toBe(403)
        expect(asRecord(overtimeAfterRevoke.json, 'overtimeRevoked').code).toBe('LEAVE_FORBIDDEN')
        evidence.revocationImmediateSameSession403 = true

        await assertPreShellDashboardRedirect(page, `/c/${slug}/leave/requests`)
        await assertPreShellDashboardRedirect(page, `/c/${slug}/leave/overtime`)
        await page.goto(`${baseURL}/c/${slug}/leave/requests`, {
          waitUntil: 'domcontentloaded',
        })
        await page.waitForURL((url) => url.pathname === `/c/${slug}/dashboard`, {
          timeout: 15_000,
        })
        expect(new URL(page.url()).pathname).toBe(`/c/${slug}/dashboard`)
        await page.goto(`${baseURL}/c/${slug}/leave/overtime`, {
          waitUntil: 'domcontentloaded',
        })
        await page.waitForURL((url) => url.pathname === `/c/${slug}/dashboard`, {
          timeout: 15_000,
        })
        expect(new URL(page.url()).pathname).toBe(`/c/${slug}/dashboard`)
        evidence.revocationSameSessionPageRedirect307 = true
      },
    })

    const finalRequest = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const result = await client.query<{ state: string; version: number }>(
        `SELECT state, version FROM public.leave_requests WHERE tenant_id = $1 AND id = $2`,
        [tenantId, seeded.requestId],
      )
      return result.rows[0]
    })
    expect(finalRequest).toEqual({ state: 'approved', version: 2 })

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    writeEvidenceJson(testInfo.outputPath('salon-t097-49-evidence.json'), {
      baselineSha,
      item: 6,
      ...evidence,
      finalState: 'approved',
      finalVersion: 2,
    })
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
// T097 item 7 — Concurrent user decision conflict (409)
// ============================================================================

test('T097 item 7: two authenticated approvers racing the same pending leave decision yield exactly one 200 and one 409', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('en-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null
  let tenantId = ''
  const syntheticAccountIds: string[] = []

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    tenantId = company.id
    const owner = company.personas.owner
    const hr = company.personas.hr
    const branchId = company.branches.east.id
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const passwordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
    const today = civilDateInTz(TIMEZONE_KUWAIT)
    const day = addDaysCivil(today, 12)
    const pastOvertimeDay = addDaysCivil(today, -4)

    const seeded = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
      const subject = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.race.subject.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Race Subject',
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T097-RACE',
      })
      const typeId = await seedLeaveType(client, {
        tenantId,
        createdBy: owner.id,
        name: 'Annual',
        paid: true,
      })
      await seedAllowance(client, {
        tenantId,
        userId: subject.id,
        typeId,
        year: Number(day.slice(0, 4)),
        openingDays: 10,
        createdBy: owner.id,
      })
      const requestId = await insertPendingLeaveRequest(client, {
        tenantId,
        userId: subject.id,
        branchId,
        typeId,
        typeName: 'Annual',
        paid: true,
        startDate: day,
        endDate: day,
      })
      const overtimeShift = await seedPublishedShift(client, {
        tenantId,
        ownerId: owner.id,
        branchId,
        userId: subject.id,
        workingDate: pastOvertimeDay,
        name: 'T097 Item 7 Overtime Shift',
      })
      await seedCompleteAttendance(client, {
        tenantId,
        userId: subject.id,
        branchId,
        recordedBy: owner.id,
        date: pastOvertimeDay,
        clockInLocal: '09:00',
        clockOutLocal: '17:20',
      })
      await client.query(
        `INSERT INTO public.leave_approval_grants (
           tenant_id, user_id, enabled, version, updated_by
         ) VALUES ($1, $2, true, 1, $3)`,
        [tenantId, hr.id, owner.id],
      )
      const ownerAccount = await createSyntheticGlobalAccount(client, {
        tenantId,
        role: 'owner',
        passwordHash,
        email: `t097.delete.owner.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Delete Owner',
        language: 'en',
        isOwner: true,
      })
      const employeeAccount = await createSyntheticGlobalAccount(client, {
        tenantId,
        role: 'technician',
        passwordHash,
        email: `t097.delete.employee.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Delete Employee',
        language: 'en',
      })
      await client.query(
        `UPDATE public.users SET account_id = $1 WHERE tenant_id = $2 AND id = $3`,
        [ownerAccount.accountId, tenantId, owner.id],
      )
      await client.query(
        `UPDATE public.users SET account_id = $1 WHERE tenant_id = $2 AND id = $3`,
        [employeeAccount.accountId, tenantId, subject.id],
      )
      return { subject, requestId, ownerAccount, employeeAccount, overtimeShift }
    })
    syntheticAccountIds.push(seeded.ownerAccount.accountId, seeded.employeeAccount.accountId)

    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug
    const hrPersona: SalonPersonaAccount = {
      key: 'hr',
      id: hr.id,
      email: hr.email,
      fullName: hr.fullName,
      role: hr.role,
      accessMode: hr.accessMode,
      branchId: hr.branchId,
      password: owner.password,
    }

    let ownerSession: ActorSession | null = null
    let hrSession: ActorSession | null = null
    let statuses: number[] = []
    let winnerState = ''
    let loserCode = ''
    try {
      ownerSession = await openActorPage({
        browser,
        baseURL,
        allowedOrigins,
        audit: egressAudit,
        tenantSlug: slug,
        tenantId,
        actor: owner,
        locale: 'en',
      })
      hrSession = await openActorPage({
        browser,
        baseURL,
        allowedOrigins,
        audit: egressAudit,
        tenantSlug: slug,
        tenantId,
        actor: hrPersona,
        locale: 'en',
      })
      const url = `${baseURL}/api/leave/requests/${seeded.requestId}/decision`
      const [first, second] = await Promise.all([
        apiJson(ownerSession.page, 'POST', url, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: { action: 'approve', expectedVersion: 1 },
        }),
        apiJson(hrSession.page, 'POST', url, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: { action: 'approve', expectedVersion: 1 },
        }),
      ])
      statuses = [first.status, second.status].sort((left, right) => left - right)
      expect(statuses).toEqual([200, 409])
      const winner = first.status === 200 ? first : second
      const loser = first.status === 409 ? first : second
      winnerState = asString(asRecord(winner.json, 'raceWinner').state, 'raceWinner.state')
      loserCode = asString(asRecord(loser.json, 'raceLoser').code, 'raceLoser.code')
      expect(winnerState).toBe('approved')
      expect(loserCode).toBe('REQUEST_STALE')
    } finally {
      if (hrSession !== null) await hrSession.context.close().catch(() => undefined)
      if (ownerSession !== null) await ownerSession.context.close().catch(() => undefined)
    }

    const persisted = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const request = await client.query<{ state: string; version: number }>(
        `SELECT state, version FROM public.leave_requests WHERE tenant_id = $1 AND id = $2`,
        [tenantId, seeded.requestId],
      )
      const approvedEvents = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.leave_events
         WHERE tenant_id = $1 AND request_id = $2 AND state = 'approved'`,
        [tenantId, seeded.requestId],
      )
      const debitMovements = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.leave_movements
         WHERE tenant_id = $1 AND request_id = $2 AND kind = 'debit'`,
        [tenantId, seeded.requestId],
      )
      const doneReceipts = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.idempotency_keys
         WHERE tenant_id = $1 AND scope = 'leave.decision.v1' AND status = 'done'`,
        [tenantId],
      )
      const noticeRows = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.leave_decision_notices
         WHERE tenant_id = $1 AND user_id = $2 AND recipient_account_id = $3`,
        [tenantId, seeded.subject.id, seeded.employeeAccount.accountId],
      )
      const accountNotifications = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.account_notifications
         WHERE account_id = $1 AND type = 'salon_leave_decision'`,
        [seeded.employeeAccount.accountId],
      )
      return {
        request: request.rows[0],
        approvedEvents: approvedEvents.rows[0]?.count ?? 0,
        debitMovements: debitMovements.rows[0]?.count ?? 0,
        doneReceipts: doneReceipts.rows[0]?.count ?? 0,
        noticeRows: noticeRows.rows[0]?.count ?? 0,
        accountNotificationRows: accountNotifications.rows[0]?.count ?? 0,
      }
    })
    expect(persisted.request).toEqual({ state: 'approved', version: 2 })
    expect(persisted.approvedEvents).toBe(1)
    expect(persisted.debitMovements).toBe(1)
    expect(persisted.doneReceipts).toBe(1)
    expect(persisted.noticeRows).toBe(1)
    expect(persisted.accountNotificationRows).toBe(1)

    const r2MockOrigin = requireLoopbackR2MockEndpoint()
    const r2HealthResponse = await fetchAuditedLoopbackMock(
      `${r2MockOrigin}/__mock/health`,
      { method: 'GET' },
      r2MockOrigin,
      allowedOrigins,
      egressAudit,
    )
    expect(r2HealthResponse.status).toBe(200)
    const r2Health = asRecord(await r2HealthResponse.json(), 'r2MockHealth')
    expect(r2Health.ok).toBe(true)
    expect(r2Health.harness).toBe(R2_MOCK_HARNESS)

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const queue = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/overtime?from=${pastOvertimeDay}&to=${pastOvertimeDay}&userId=${seeded.subject.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(queue.status, JSON.stringify(queue.json)).toBe(200)
        const rows = asArray(
          asRecord(queue.json, 'overtimeQueue').rows,
          'overtimeQueue.rows',
        ).map((row) => asRecord(row, 'overtimeRow'))
        const row = rows.find(
          (entry) =>
            entry.occurrenceId === seeded.overtimeShift.occurrenceId &&
            entry.workingDate === pastOvertimeDay,
        )
        expect(row).toBeDefined()
        expect(row?.state).toBe('pending')
        expect(row?.proposedMinutes).toBe(20)
        expect(row?.canDecide).toBe(true)
        const sourceRevision = asString(row?.sourceRevision, 'overtimeRow.sourceRevision')
        const decision = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/overtime/${seeded.overtimeShift.occurrenceId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', sourceRevision },
          },
        )
        expect(decision.status, JSON.stringify(decision.json)).toBe(200)
        expect(asRecord(decision.json, 'overtimeDecision').approvedMinutes).toBe(20)
      },
    })
    const overtimeDecisionsBeforeDelete = await withTenantClient(
      poolHandle.pool,
      tenantId,
      async (client) => {
        const countResult = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM public.overtime_decisions WHERE tenant_id = $1`,
          [tenantId],
        )
        return countResult.rows[0]?.count ?? 0
      },
    )
    expect(overtimeDecisionsBeforeDelete).toBe(1)

    let companyDeletionApiStatus = 0
    const ownerAccountContext = await createIsolatedContext(
      browser,
      baseURL,
      allowedOrigins,
      egressAudit,
    )
    try {
      await loginAccountSession({
        request: ownerAccountContext.request,
        baseURL,
        allowedOrigins,
        audit: egressAudit,
        email: seeded.ownerAccount.email,
        password: owner.password,
      })
      const deletion = await requestJson(
        ownerAccountContext.request,
        'DELETE',
        `${baseURL}/api/account/companies`,
        allowedOrigins,
        egressAudit,
        { data: { tenantId, password: owner.password } },
      )
      companyDeletionApiStatus = deletion.status
      expect(deletion.status, JSON.stringify(deletion.json)).toBe(200)
      expect(asRecord(deletion.json, 'companyDeletion').success).toBe(true)
    } finally {
      await ownerAccountContext.close().catch(() => undefined)
    }

    const deletedCounts: Record<string, number> = {}
    const countClient = await poolHandle.pool.connect()
    try {
      const tenantCount = await countClient.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.tenants WHERE id = $1`,
        [tenantId],
      )
      deletedCounts.tenants = tenantCount.rows[0]?.count ?? 0
      for (const table of [
        'leave_requests',
        'leave_dates',
        'leave_events',
        'leave_movements',
        'leave_decision_notices',
        'leave_allowances',
        'leave_types',
        'leave_approval_grants',
        'overtime_decisions',
        'idempotency_keys',
      ] as const) {
        const countResult = await countClient.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM public."${table}" WHERE tenant_id = $1`,
          [tenantId],
        )
        deletedCounts[table] = countResult.rows[0]?.count ?? 0
      }
      const notificationCount = await countClient.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.account_notifications
         WHERE account_id = $1 AND type = 'salon_leave_decision'`,
        [seeded.employeeAccount.accountId],
      )
      deletedCounts.account_notifications = notificationCount.rows[0]?.count ?? 0
    } finally {
      countClient.release()
    }
    for (const [table, count] of Object.entries(deletedCounts)) {
      expect(count, `${table} rows remaining after company deletion`).toBe(0)
    }
    const deletedLeaveRowsRemaining = Object.entries(deletedCounts)
      .filter(([table]) => table !== 'account_notifications')
      .reduce((sum, [, count]) => sum + count, 0)
    const deletedAccountNotificationsRemaining =
      deletedCounts.account_notifications ?? 0

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    writeEvidenceJson(testInfo.outputPath('salon-t097-49-evidence.json'), {
      baselineSha,
      item: 7,
      statuses,
      winnerState,
      loserCode,
      approvedEvents: persisted.approvedEvents,
      debitMovements: persisted.debitMovements,
      doneReceipts: persisted.doneReceipts,
      leaveDecisionNoticeRows: persisted.noticeRows,
      accountNotificationRows: persisted.accountNotificationRows,
      r2MockHealthOk: true,
      finalRequest: persisted.request,
      companyDeletionApiStatus,
      companyDeletionSuccess: true,
      overtimeDecisionsBeforeDelete,
      deletedLeaveRowsRemaining,
      deletedAccountNotificationsRemaining,
      companyDeletionCoverage:
        'Real DELETE /api/account/companies verified: tenant rows, leave and overtime rows, idempotency keys and leave decision account notifications are removed while the control company stays unchanged.',
    })
  } finally {
    try {
      if (dataset !== null) {
        await teardownSalonClosureDataset(poolHandle, dataset)
      }
    } finally {
      try {
        if (syntheticAccountIds.length > 0 && tenantId !== '') {
          await cleanupSyntheticAccounts(poolHandle.pool, syntheticAccountIds, tenantId)
        }
      } finally {
        await poolHandle.end()
      }
    }
  }
})

// ============================================================================
// T097 item 8 — Multi-employee payroll run warnings & protection
// ============================================================================

test('T097 item 8: multi-slip draft payroll pending counts/warnings and completed-run month protection for covered staff only', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('en-1440')
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const tenantId = company.id
    const owner = company.personas.owner
    const branchId = company.branches.east.id
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const passwordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
    const today = civilDateInTz(TIMEZONE_KUWAIT)
    const month = previousMonthOf(today)
    const shiftDayA = `${month.year}-${pad2(month.month)}-11`
    const shiftDayC = `${month.year}-${pad2(month.month)}-10`
    const leaveDayA = `${month.year}-${pad2(month.month)}-17`
    const leaveDayC1 = `${month.year}-${pad2(month.month)}-15`
    const leaveDayC2 = `${month.year}-${pad2(month.month)}-16`

    const seeded = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
      const employeeA = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.pay.a.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Payroll A',
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T097-PAY-A',
      })
      const employeeB = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.pay.b.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Payroll B',
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T097-PAY-B',
      })
      const employeeC = await insertEmployeeWithProfile(client, {
        tenantId,
        ownerId: owner.id,
        passwordHash,
        password: owner.password,
        email: `t097.pay.c.${suffix}@${company.slug}.e2e.test`.toLowerCase(),
        fullName: 'T097 Payroll C',
        role: 'technician',
        accessMode: 'company',
        employeeCode: 'T097-PAY-C',
      })
      const typeId = await seedLeaveType(client, {
        tenantId,
        createdBy: owner.id,
        name: 'Annual',
        paid: true,
      })
      for (const employee of [employeeA, employeeC]) {
        await seedAllowance(client, {
          tenantId,
          userId: employee.id,
          typeId,
          year: month.year,
          openingDays: 10,
          createdBy: owner.id,
        })
      }

      const completedRunId = randomUUID()
      await client.query(
        `INSERT INTO public.payroll_runs (
           id, tenant_id, run_no, payroll_month, payroll_year, total_employees,
           status, processed_at, processed_by
         ) VALUES ($1, $2, $3, $4, $5, 2, 'completed', now(), $6)`,
        [
          completedRunId,
          tenantId,
          'T097-COMPLETED-RUN',
          month.month,
          month.year,
          owner.id,
        ],
      )
      const draftRunId = randomUUID()
      await client.query(
        `INSERT INTO public.payroll_runs (
           id, tenant_id, run_no, payroll_month, payroll_year, total_employees, status
         ) VALUES ($1, $2, $3, $4, $5, 2, 'draft')`,
        [draftRunId, tenantId, 'T097-DRAFT-RUN', month.month, month.year],
      )

      const insertSlip = async (input: {
        readonly runId: string
        readonly employee: SeededEmployee
        readonly slipNo: string
        readonly status: 'draft' | 'submitted'
      }): Promise<void> => {
        await client.query(
          `INSERT INTO public.salary_slips (
             id, tenant_id, slip_no, employee_profile_id, user_id, employee_name,
             payroll_month, payroll_year, start_date, end_date, base_salary,
             status, submitted_at, submitted_by, payroll_run_id
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9::date, $10::date, '1200.000',
             $11, $12, $13, $14
           )`,
          [
            randomUUID(),
            tenantId,
            input.slipNo,
            input.employee.profileId,
            input.employee.id,
            input.employee.fullName,
            month.month,
            month.year,
            month.start,
            month.end,
            input.status,
            input.status === 'submitted' ? new Date().toISOString() : null,
            input.status === 'submitted' ? owner.id : null,
            input.runId,
          ],
        )
      }

      await insertSlip({
        runId: completedRunId,
        employee: employeeA,
        slipNo: 'T097-COMP-A',
        status: 'submitted',
      })
      await insertSlip({
        runId: completedRunId,
        employee: employeeB,
        slipNo: 'T097-COMP-B',
        status: 'submitted',
      })
      await insertSlip({
        runId: draftRunId,
        employee: employeeA,
        slipNo: 'T097-DRAFT-A',
        status: 'draft',
      })
      await insertSlip({
        runId: draftRunId,
        employee: employeeB,
        slipNo: 'T097-DRAFT-B',
        status: 'draft',
      })

      const leaveRequestA = await insertPendingLeaveRequest(client, {
        tenantId,
        userId: employeeA.id,
        branchId,
        typeId,
        typeName: 'Annual',
        paid: true,
        startDate: leaveDayA,
        endDate: leaveDayA,
      })
      const leaveRequestC1 = await insertPendingLeaveRequest(client, {
        tenantId,
        userId: employeeC.id,
        branchId,
        typeId,
        typeName: 'Annual',
        paid: true,
        startDate: leaveDayC1,
        endDate: leaveDayC1,
      })
      const leaveRequestC2 = await insertPendingLeaveRequest(client, {
        tenantId,
        userId: employeeC.id,
        branchId,
        typeId,
        typeName: 'Annual',
        paid: true,
        startDate: leaveDayC2,
        endDate: leaveDayC2,
      })

      const shiftA = await seedPublishedShift(client, {
        tenantId,
        ownerId: owner.id,
        branchId,
        userId: employeeA.id,
        workingDate: shiftDayA,
        name: 'T097 Payroll Shift A',
      })
      await seedCompleteAttendance(client, {
        tenantId,
        userId: employeeA.id,
        branchId,
        recordedBy: owner.id,
        date: shiftDayA,
      })
      const shiftC = await seedPublishedShift(client, {
        tenantId,
        ownerId: owner.id,
        branchId,
        userId: employeeC.id,
        workingDate: shiftDayC,
        name: 'T097 Payroll Shift C',
      })
      await seedCompleteAttendance(client, {
        tenantId,
        userId: employeeC.id,
        branchId,
        recordedBy: owner.id,
        date: shiftDayC,
      })

      return {
        employeeA,
        employeeB,
        employeeC,
        completedRunId,
        draftRunId,
        leaveRequestA,
        leaveRequestC1,
        leaveRequestC2,
        shiftA,
        shiftC,
      }
    })

    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const slug = company.slug

    const evidence: Record<string, unknown> = {}
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: owner,
      locale: 'en',
      run: async (page) => {
        const pendingItems = await apiJson(
          page,
          'GET',
          `${baseURL}/api/payroll-runs/${seeded.draftRunId}/pending-items`,
          allowedOrigins,
          egressAudit,
        )
        expect(pendingItems.status, JSON.stringify(pendingItems.json)).toBe(200)
        const pendingBody = asRecord(pendingItems.json, 'pendingItems')
        const pendingLeaveCount = asNumber(pendingBody.pendingLeaveCount, 'pendingLeaveCount')
        const pendingOvertimeCount = asNumber(
          pendingBody.pendingOvertimeCount,
          'pendingOvertimeCount',
        )
        expect(pendingLeaveCount).toBe(2)
        expect(pendingOvertimeCount).toBe(1)

        const periodC = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/period?from=${month.start}&to=${month.end}&userId=${seeded.employeeC.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(periodC.status, JSON.stringify(periodC.json)).toBe(200)
        const periodCRows = asArray(
          asRecord(periodC.json, 'periodC').rows,
          'periodC.rows',
        ).map((row) => asRecord(row, 'periodC.row'))
        const overtimeRowC = periodCRows.find(
          (row) =>
            row.occurrenceId === seeded.shiftC.occurrenceId && row.workingDate === shiftDayC,
        )
        expect(overtimeRowC).toBeDefined()
        expect(overtimeRowC?.overtimeStatus).toBe('pending')
        expect(overtimeRowC?.proposedMinutes).toBe(20)
        expect(overtimeRowC?.approvedMinutes).toBe(0)

        const periodA = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/period?from=${month.start}&to=${month.end}&userId=${seeded.employeeA.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(periodA.status, JSON.stringify(periodA.json)).toBe(200)
        const periodARows = asArray(
          asRecord(periodA.json, 'periodA').rows,
          'periodA.rows',
        ).map((row) => asRecord(row, 'periodA.row'))
        const pendingLeaveRowA = periodARows.find(
          (row) => row.workingDate === leaveDayA && row.leave !== null,
        )
        expect(pendingLeaveRowA).toBeDefined()
        expect(asRecord(pendingLeaveRowA?.leave, 'pendingLeaveRowA.leave').state).toBe('pending')
        expect(pendingLeaveRowA?.pending).toBe(true)

        evidence.pendingItemsApi = {
          pendingLeaveCount,
          pendingOvertimeCount,
        }
        evidence.leavePeriodApi = {
          overtimeRowCStatus: overtimeRowC?.overtimeStatus,
          overtimeRowCProposed: overtimeRowC?.proposedMinutes,
          pendingLeaveRowAState: asRecord(pendingLeaveRowA?.leave, 'pendingLeaveRowA.leave').state,
        }

        await page.goto(`${baseURL}/c/${slug}/hr/payroll-runs/${seeded.draftRunId}`, {
          waitUntil: 'domcontentloaded',
        })
        const processButton = page.getByRole('button', {
          name: 'Process Payroll',
          exact: true,
        })
        await expect(processButton).toBeVisible({ timeout: 30_000 })
        await expect(page.getByText('2 employees', { exact: true })).toBeVisible()

        const pendingResponsePromise = page.waitForResponse((response) => {
          try {
            const url = new URL(response.url())
            return (
              url.pathname === `/api/payroll-runs/${seeded.draftRunId}/pending-items` &&
              response.request().method() === 'GET'
            )
          } catch {
            return false
          }
        })
        await processButton.click()
        const pendingResponse = await pendingResponsePromise
        expect(pendingResponse.status()).toBe(200)
        const dialog = page.locator('[role="dialog"]')
        await expect(dialog).toBeVisible({ timeout: 15_000 })
        await expect(dialog.getByText('Pending leave: 2', { exact: true })).toBeVisible()
        await expect(dialog.getByText('Pending overtime: 1', { exact: true })).toBeVisible()
        await expect(
          dialog.getByText(
            'Some decisions are pending this month. You can still proceed.',
            { exact: true },
          ),
        ).toBeVisible()
        await expect(dialog.getByText(/all 2 draft salary slips/)).toBeVisible()
        evidence.payrollDialog = {
          pendingLeaveText: true,
          pendingOvertimeText: true,
          warningText: true,
          multiSlipCountText: true,
        }

        const protectedOvertime = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/overtime?from=${shiftDayA}&to=${shiftDayA}&userId=${seeded.employeeA.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(protectedOvertime.status, JSON.stringify(protectedOvertime.json)).toBe(200)
        const protectedRow = asArray(
          asRecord(protectedOvertime.json, 'protectedOvertime').rows,
          'protectedOvertime.rows',
        )
          .map((row) => asRecord(row, 'protectedOvertime.row'))
          .find((row) => row.occurrenceId === seeded.shiftA.occurrenceId)
        expect(protectedRow).toBeDefined()
        expect(protectedRow?.protected).toBe(true)
        expect(protectedRow?.canDecide).toBe(false)
        expect(protectedRow?.state).toBe('pending')
        const protectedOvertimeDecision = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/overtime/${seeded.shiftA.occurrenceId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'approve',
              sourceRevision: asString(protectedRow?.sourceRevision, 'protectedRow.sourceRevision'),
            },
          },
        )
        expect(protectedOvertimeDecision.status).toBe(409)
        const protectedOvertimeCode = asString(
          asRecord(protectedOvertimeDecision.json, 'protectedOvertimeDecision').code,
          'protectedOvertimeDecision.code',
        )
        expect(protectedOvertimeCode).toBe('PERIOD_PROTECTED')

        const protectedLeave = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${seeded.leaveRequestA}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        expect(protectedLeave.status).toBe(409)
        const protectedLeaveCode = asString(
          asRecord(protectedLeave.json, 'protectedLeave').code,
          'protectedLeave.code',
        )
        expect(protectedLeaveCode).toBe('PERIOD_PROTECTED')

        const uncoveredOvertime = await apiJson(
          page,
          'GET',
          `${baseURL}/api/leave/overtime?from=${shiftDayC}&to=${shiftDayC}&userId=${seeded.employeeC.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(uncoveredOvertime.status, JSON.stringify(uncoveredOvertime.json)).toBe(200)
        const uncoveredRow = asArray(
          asRecord(uncoveredOvertime.json, 'uncoveredOvertime').rows,
          'uncoveredOvertime.rows',
        )
          .map((row) => asRecord(row, 'uncoveredOvertime.row'))
          .find((row) => row.occurrenceId === seeded.shiftC.occurrenceId)
        expect(uncoveredRow).toBeDefined()
        expect(uncoveredRow?.protected).toBe(false)
        expect(uncoveredRow?.canDecide).toBe(true)
        expect(uncoveredRow?.state).toBe('pending')
        const uncoveredOvertimeDecision = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/overtime/${seeded.shiftC.occurrenceId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'approve',
              sourceRevision: asString(uncoveredRow?.sourceRevision, 'uncoveredRow.sourceRevision'),
            },
          },
        )
        expect(uncoveredOvertimeDecision.status, JSON.stringify(uncoveredOvertimeDecision.json)).toBe(200)
        expect(asRecord(uncoveredOvertimeDecision.json, 'uncoveredOvertimeDecision').state).toBe('approved')
        expect(asRecord(uncoveredOvertimeDecision.json, 'uncoveredOvertimeDecision').approvedMinutes).toBe(20)

        const uncoveredLeave = await apiJson(
          page,
          'POST',
          `${baseURL}/api/leave/requests/${seeded.leaveRequestC1}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        expect(uncoveredLeave.status, JSON.stringify(uncoveredLeave.json)).toBe(200)
        expect(asRecord(uncoveredLeave.json, 'uncoveredLeave').state).toBe('approved')

        evidence.protection = {
          protectedOvertimeStatus: protectedOvertimeDecision.status,
          protectedOvertimeCode,
          protectedLeaveStatus: protectedLeave.status,
          protectedLeaveCode,
          uncoveredOvertimeStatus: uncoveredOvertimeDecision.status,
          uncoveredLeaveStatus: uncoveredLeave.status,
        }
      },
    })

    const persisted = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
      const requestA = await client.query<{ state: string; version: number }>(
        `SELECT state, version FROM public.leave_requests WHERE tenant_id = $1 AND id = $2`,
        [tenantId, seeded.leaveRequestA],
      )
      const requestC1 = await client.query<{ state: string; version: number }>(
        `SELECT state, version FROM public.leave_requests WHERE tenant_id = $1 AND id = $2`,
        [tenantId, seeded.leaveRequestC1],
      )
      const requestC2 = await client.query<{ state: string; version: number }>(
        `SELECT state, version FROM public.leave_requests WHERE tenant_id = $1 AND id = $2`,
        [tenantId, seeded.leaveRequestC2],
      )
      const overtimeA = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.overtime_decisions
         WHERE tenant_id = $1 AND occurrence_id = $2`,
        [tenantId, seeded.shiftA.occurrenceId],
      )
      const overtimeC = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.overtime_decisions
         WHERE tenant_id = $1 AND occurrence_id = $2`,
        [tenantId, seeded.shiftC.occurrenceId],
      )
      return {
        requestA: requestA.rows[0],
        requestC1: requestC1.rows[0],
        requestC2: requestC2.rows[0],
        overtimeACount: overtimeA.rows[0]?.count ?? 0,
        overtimeCCount: overtimeC.rows[0]?.count ?? 0,
      }
    })
    expect(persisted.requestA).toEqual({ state: 'pending', version: 1 })
    expect(persisted.requestC1).toEqual({ state: 'approved', version: 2 })
    expect(persisted.requestC2).toEqual({ state: 'pending', version: 1 })
    expect(persisted.overtimeACount).toBe(0)
    expect(persisted.overtimeCCount).toBe(1)

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
    writeEvidenceJson(testInfo.outputPath('salon-t097-49-evidence.json'), {
      baselineSha,
      item: 8,
      ...evidence,
      persisted: {
        protectedLeaveRemainedPending: persisted.requestA.state === 'pending',
        uncoveredLeaveApproved: persisted.requestC1.state === 'approved',
        secondUncoveredLeavePending: persisted.requestC2.state === 'pending',
        protectedOvertimeDecisions: persisted.overtimeACount,
        uncoveredOvertimeDecisions: persisted.overtimeCCount,
      },
    })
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
