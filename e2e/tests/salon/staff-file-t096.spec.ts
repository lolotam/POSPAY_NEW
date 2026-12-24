import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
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
type StaffDocumentType = 'residence_permit' | 'health_certificate'
type ClosureLocaleKey = 'ar' | 'en'

const TIMEZONE_KUWAIT = 'Asia/Kuwait'
const PRIVATE_BUCKET = 'salon-closure-private'
const PUBLIC_BUCKET = 'salon-closure-public'
const R2_MOCK_HARNESS = 'salon-closure-r2-mock'
const R2_MOCK_ENDPOINT_ENV = 'SALON_CLOSURE_R2_MOCK_ENDPOINT'
const CRON_SECRET_ENV = 'SALON_CLOSURE_EPHEMERAL_CRON_SECRET'
const CRON_HEX_PATTERN = /^[a-f0-9]{64}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface StaffDocumentCatalog {
  readonly title: string
  readonly subtitle: string
  readonly types: Readonly<Record<StaffDocumentType, string>>
  readonly statuses: Readonly<{
    missing: string
    valid: string
    expiring_soon: string
    expires_today: string
    expired: string
  }>
  readonly staffMember: string
  readonly expiresOn: string
  readonly submit: string
  readonly replace: string
  readonly download: string
  readonly messages: Readonly<{
    filed: string
    replaced: string
    loadFailed: string
    validationFailed: string
    unauthorized: string
    documentUnavailable: string
    remove: string
    removeTitle: string
    removeQuestion: string
    replaceTitle: string
    replaceQuestion: string
    confirm: string
    cancel: string
    removed: string
    conflict: string
    invalidExpiryDate: string
    invalidDocumentType: string
    invalidFileType: string
    fileTypeMismatch: string
    emptyFile: string
    fileTooLarge: string
    storageLimit: string
    storageUnavailable: string
    staffInactive: string
    inactiveStaff: string
  }>
  readonly expiryReminder: Readonly<{
    title: string
    message: string
    fallback: Readonly<{ title: string; message: string }>
  }>
}

interface SyntheticInputFile {
  readonly name: string
  readonly mimeType: string
  readonly buffer: Buffer
}

interface UploadStaffDocumentInput {
  readonly documentType: StaffDocumentType
  readonly expiresOn: string
  readonly file: SyntheticInputFile
  readonly expectedDocumentId?: string
  readonly confirmReplacement?: boolean
}

interface StaffDocumentDbRow {
  readonly id: string
  readonly expiresOn: string
  readonly objectKey: string
  readonly mimeType: string
  readonly extension: string
  readonly fileSize: number
  readonly uploadedAt: string
}

interface SeededStaffActor {
  readonly id: string
  readonly email: string
  readonly fullName: string
  readonly role: SalonPersonaAccount['role']
  readonly accessMode: 'company' | 'scoped'
  readonly branchId: string | null
}

interface SeededT096Staff {
  readonly hrMgr: SeededStaffActor
  readonly ordinaryMgr: SeededStaffActor
  readonly scopedHr: SeededStaffActor
  readonly customDocUser: SeededStaffActor
  readonly customTarget: SeededStaffActor
  readonly inactiveStaff: SeededStaffActor
  readonly multiBranchStaff: SeededStaffActor
  readonly customRoleId: string
}

interface R2MockObject {
  readonly bucket: string
  readonly key: string
  readonly size: number
}

interface R2MockObjectsSnapshot {
  readonly count: number
  readonly objects: readonly R2MockObject[]
}

interface R2MockClient {
  readonly origin: string
  health(): Promise<JsonObject>
  reset(): Promise<JsonObject>
  objects(): Promise<R2MockObjectsSnapshot>
  armFault(fault: {
    readonly method: string
    readonly statusCode: number
    readonly keySubstring?: string
  }): Promise<JsonObject>
  deleteObject(bucket: string, key: string): Promise<JsonObject>
  putProbe(bucket: string, key: string, body: string): Promise<number>
}

function canonicalMockObjects(
  list: readonly R2MockObject[],
): Array<Pick<R2MockObject, 'bucket' | 'key' | 'size'>> {
  return list
    .map((entry) => ({ bucket: entry.bucket, key: entry.key, size: entry.size }))
    .sort(
      (a, b) =>
        a.bucket.localeCompare(b.bucket) ||
        a.key.localeCompare(b.key) ||
        a.size - b.size,
    )
}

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

function locateMessagesRoot(): string {
  let current = process.cwd()
  for (let depth = 0; depth < 5; depth += 1) {
    if (
      existsSync(resolvePath(current, 'messages', 'ar', 'staff.json')) &&
      existsSync(resolvePath(current, 'messages', 'en', 'staff.json'))
    ) {
      return current
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  throw new Error('Could not locate the repository messages catalog from process.cwd().')
}

function readStaffCatalog(locale: ClosureLocaleKey): StaffDocumentCatalog {
  const filePath = resolvePath(locateMessagesRoot(), 'messages', locale, 'staff.json')
  const parsed = asRecord(JSON.parse(readFileSync(filePath, 'utf8')), `staff.json:${locale}`)
  const documents = parsed.documents
  if (documents === undefined) {
    throw new Error(`messages/${locale}/staff.json is missing the "documents" namespace.`)
  }
  return documents as unknown as StaffDocumentCatalog
}

function syntheticPdf(label: string): Buffer {
  return Buffer.from(
    `%PDF-1.7\n% T096-${label}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    'utf8',
  )
}

function syntheticJpeg(label: string): Buffer {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
  const payload = Buffer.from(`T096-JPEG-${label}`, 'utf8')
  const trailer = Buffer.from([0xff, 0xd9])
  return Buffer.concat([header, payload, trailer])
}

function requireLoopbackR2MockEndpoint(): string {
  const raw = (process.env[R2_MOCK_ENDPOINT_ENV] ?? '').trim()
  if (raw === '') {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} is required by the T096 closure spec and must be a literal http://127.0.0.1:<port> origin.`,
    )
  }
  const literalMatch = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/?$/i.exec(raw)
  if (literalMatch === null) {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} must be a literal http://127.0.0.1:<port> origin with an explicit port and no path, query, fragment or credentials.`,
    )
  }
  const port = Number(literalMatch[1])
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} must be a literal http://127.0.0.1:<port> origin with a valid port between 1 and 65535.`,
    )
  }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`${R2_MOCK_ENDPOINT_ENV} must be a valid literal http://127.0.0.1:<port> origin.`)
  }
  const isLoopback =
    parsed.hostname === '127.0.0.1'
  if (
    parsed.protocol !== 'http:' ||
    !isLoopback ||
    (parsed.port === '' && port !== 80) ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    (parsed.pathname !== '/' && parsed.pathname !== '')
  ) {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} must be a literal http://127.0.0.1:<port> origin with an explicit port and no path, query, fragment or credentials.`,
    )
  }
  return parsed.origin
}

function requireClosureCronSecret(): string {
  const raw = (process.env[CRON_SECRET_ENV] ?? '').trim()
  if (raw === '') {
    throw new Error(
      `${CRON_SECRET_ENV} is required by the T096 closure spec and must be 64 hexadecimal characters.`,
    )
  }
  if (!CRON_HEX_PATTERN.test(raw)) {
    throw new Error(`${CRON_SECRET_ENV} must be exactly 64 hexadecimal characters.`)
  }
  return raw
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

async function createR2MockClient(
  allowedOrigins: readonly string[],
  egressAudit: EgressAuditLog,
): Promise<R2MockClient> {
  const origin = requireLoopbackR2MockEndpoint()

  const call = async (path: string, init?: RequestInit): Promise<JsonObject> => {
    const response = await fetchAuditedLoopbackMock(
      `${origin}${path}`,
      init,
      origin,
      allowedOrigins,
      egressAudit,
    )
    let parsed: JsonObject = {}
    try {
      parsed = asRecord(await response.json(), `r2Mock:${path}`)
    } catch {
      parsed = {}
    }
    if (!response.ok) {
      const code = typeof parsed.error === 'string' ? parsed.error : 'request_failed'
      throw new Error(`R2 mock ${path} failed with HTTP ${response.status} (${code}).`)
    }
    return parsed
  }

  const client: R2MockClient = {
    origin,
    health: () => call('/__mock/health'),
    reset: () => call('/__mock/reset', { method: 'POST' }),
    objects: async () => {
      const body = await call('/__mock/objects')
      const count = asNumber(body.count, 'r2Mock.objects.count')
      const objects = asArray(body.objects, 'r2Mock.objects.objects').map((entry) => {
        const record = asRecord(entry, 'r2Mock.object')
        return {
          bucket: asString(record.bucket, 'r2Mock.object.bucket'),
          key: asString(record.key, 'r2Mock.object.key'),
          size: asNumber(record.size, 'r2Mock.object.size'),
        }
      })
      return { count, objects }
    },
    armFault: (fault) =>
      call('/__mock/fault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fault),
      }),
    deleteObject: (bucket, key) =>
      call('/__mock/object', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bucket, key }),
      }),
    putProbe: async (bucket, key, body) => {
      const response = await fetchAuditedLoopbackMock(
        `${origin}/${bucket}/${key}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body,
        },
        origin,
        allowedOrigins,
        egressAudit,
      )
      return response.status
    },
  }

  const health = await client.health()
  if (health.ok !== true) {
    throw new Error(`R2 mock health did not report ok: true (${R2_MOCK_ENDPOINT_ENV}).`)
  }
  if (health.harness !== R2_MOCK_HARNESS) {
    throw new Error(
      `R2 mock health harness mismatch: expected "${R2_MOCK_HARNESS}", received "${String(health.harness)}".`,
    )
  }
  await client.reset()
  return client
}

async function drainRemainingPutFaults(mock: R2MockClient): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const key = `t096-drain/${randomUUID()}.bin`
    const status = await mock.putProbe(PUBLIC_BUCKET, key, 'drain')
    if (status === 503) continue
    if (status >= 200 && status < 300) {
      await mock.deleteObject(PUBLIC_BUCKET, key)
      return
    }
    throw new Error(`Unexpected status while draining PUT fault queue: HTTP ${status}.`)
  }
  throw new Error('PUT fault queue did not drain within the bounded drain attempts.')
}

function privateTenantObjects(snapshot: R2MockObjectsSnapshot, tenantId: string): readonly R2MockObject[] {
  const prefix = `private/staff-documents/${tenantId}/`
  return snapshot.objects.filter((entry) => entry.key.startsWith(prefix))
}

function assertPrivateObjectShape(object: R2MockObject, tenantId: string): void {
  expect(object.bucket).toBe(PRIVATE_BUCKET)
  expect(object.key).toMatch(
    new RegExp(`^private/staff-documents/${tenantId}/[0-9a-f-]{36}\\.(pdf|jpg|png)$`, 'i'),
  )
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

async function insertSyntheticAccount(
  pool: pg.Pool,
  input: {
    readonly id: string
    readonly email: string
    readonly passwordHash: string
    readonly fullName: string
  },
): Promise<void> {
  await pool.query(
    `INSERT INTO public.accounts (
       id, email, password_hash, full_name, country, currency, language, timezone, is_active
     ) VALUES ($1, $2, $3, $4, 'KW', 'KWD', 'ar', 'Asia/Kuwait', true)`,
    [input.id, input.email.toLowerCase(), input.passwordHash, input.fullName],
  )
}

async function insertAccountTenantMembership(
  pool: pg.Pool,
  tenantId: string,
  accountId: string,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    await client.query(
      `INSERT INTO public.account_tenants (
         id, account_id, tenant_id, role, is_owner, is_active, accepted_at
       ) VALUES ($1, $2, $3, 'owner', true, true, now())`,
      [randomUUID(), accountId, tenantId],
    )
  })
}

async function seedT096Staff(
  pool: pg.Pool,
  company: SalonClosureDataset['companyA'],
): Promise<SeededT096Staff> {
  const passwordHash = await readOwnerPasswordHash(pool, company.id, company.personas.owner.id)
  const ownerId = company.personas.owner.id
  const emailDomain = `${company.slug}.t096.e2e.test`.toLowerCase()

  return withTenantClient(pool, company.id, async (client) => {
    const customRoleId = randomUUID()
    await client.query(
      `INSERT INTO public.custom_roles (
         id, tenant_id, name, slug, base_role, description, is_active, created_by
       ) VALUES ($1, $2, $3, $4, 'cashier', $5, true, $6)`,
      [
        customRoleId,
        company.id,
        'T096 Document Clerk',
        't096-document-clerk',
        'Synthetic custom role for T096 with only manageStaffDocuments.',
        ownerId,
      ],
    )
    await client.query(
      `INSERT INTO public.role_permission_overrides (
         id, tenant_id, custom_role_id, permission_key, is_granted, updated_by
       ) VALUES ($1, $2, $3, 'manageStaffDocuments', true, $4)`,
      [randomUUID(), company.id, customRoleId, ownerId],
    )

    const createStaff = async (input: {
      readonly emailLocal: string
      readonly fullName: string
      readonly role: SalonPersonaAccount['role']
      readonly accessMode: 'company' | 'scoped'
      readonly customRoleId?: string
      readonly scopeBranchId?: string
    }): Promise<SeededStaffActor> => {
      const id = randomUUID()
      const email = `${input.emailLocal}@${emailDomain}`.toLowerCase()
      await client.query(
        `INSERT INTO public.users (
           id, tenant_id, email, password_hash, full_name, role, access_mode, is_active, custom_role_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8)`,
        [
          id,
          company.id,
          email,
          passwordHash,
          input.fullName,
          input.role,
          input.accessMode,
          input.customRoleId ?? null,
        ],
      )
      if (input.scopeBranchId) {
        await client.query(
          `INSERT INTO public.user_scopes (id, tenant_id, user_id, branch_id, created_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [randomUUID(), company.id, id, input.scopeBranchId, ownerId],
        )
      }
      return {
        id,
        email,
        fullName: input.fullName,
        role: input.role,
        accessMode: input.accessMode,
        branchId: input.scopeBranchId ?? null,
      }
    }

    const hrMgr = await createStaff({
      emailLocal: 't096-hr-manager',
      fullName: 'T096 HR Manager',
      role: 'hr_manager',
      accessMode: 'company',
    })
    const ordinaryMgr = await createStaff({
      emailLocal: 't096-ordinary-manager',
      fullName: 'T096 Ordinary Manager',
      role: 'manager',
      accessMode: 'company',
    })
    const scopedHr = await createStaff({
      emailLocal: 't096-scoped-hr',
      fullName: 'T096 Scoped HR',
      role: 'hr_manager',
      accessMode: 'scoped',
      scopeBranchId: company.branches.east.id,
    })
    const customDocUser = await createStaff({
      emailLocal: 't096-custom-docs',
      fullName: 'T096 Custom Docs',
      role: 'cashier',
      accessMode: 'company',
      customRoleId,
    })
    const customTarget = await createStaff({
      emailLocal: 't096-doc-target',
      fullName: 'T096 Doc Target',
      role: 'technician',
      accessMode: 'company',
    })
    const inactiveStaff = await createStaff({
      emailLocal: 't096-inactive-staff',
      fullName: 'T096 Inactive Staff',
      role: 'technician',
      accessMode: 'company',
    })
    const multiBranchStaff = await createStaff({
      emailLocal: 't096-multi-branch',
      fullName: 'T096 Multi Branch',
      role: 'technician',
      accessMode: 'scoped',
      scopeBranchId: company.branches.east.id,
    })

    return {
      hrMgr,
      ordinaryMgr,
      scopedHr,
      customDocUser,
      customTarget,
      inactiveStaff,
      multiBranchStaff,
      customRoleId,
    }
  })
}

function makeLoginPersona(input: {
  readonly id: string
  readonly email: string
  readonly fullName: string
  readonly role: SalonPersonaAccount['role']
  readonly accessMode: 'company' | 'scoped'
  readonly branchId: string | null
  readonly password: string
}): SalonPersonaAccount {
  return {
    key: 'self',
    id: input.id,
    email: input.email.toLowerCase(),
    fullName: input.fullName,
    role: input.role,
    accessMode: input.accessMode,
    branchId: input.branchId,
    password: input.password,
  }
}

async function cleanupSyntheticAccount(pool: pg.Pool, accountId: string): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(`DELETE FROM public.account_notifications WHERE account_id = $1`, [accountId])
    await client.query(`DELETE FROM public.account_sessions WHERE account_id = $1`, [accountId])
    await client.query(`DELETE FROM public.staff_document_reminders WHERE recipient_account_id = $1`, [
      accountId,
    ])
    await client.query(`DELETE FROM public.account_tenants WHERE account_id = $1`, [accountId])
    await client.query(`DELETE FROM public.accounts WHERE id = $1`, [accountId])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function readStaffDocumentRow(
  pool: pg.Pool,
  tenantId: string,
  userId: string,
  documentType: StaffDocumentType,
): Promise<StaffDocumentDbRow | null> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{
      id: string
      expires_on: string
      object_key: string
      mime_type: string
      extension: string
      file_size: number
      uploaded_at: string
    }>(
      `SELECT id, expires_on::text AS expires_on, object_key, mime_type, extension,
              file_size, uploaded_at::text AS uploaded_at
         FROM public.staff_documents
        WHERE tenant_id = $1 AND user_id = $2 AND document_type = $3::public.staff_document_type
        LIMIT 1`,
      [tenantId, userId, documentType],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
      id: row.id,
      expiresOn: row.expires_on,
      objectKey: row.object_key,
      mimeType: row.mime_type,
      extension: row.extension,
      fileSize: Number(row.file_size),
      uploadedAt: row.uploaded_at,
    }
  })
}

async function readStaffDocumentRowById(
  pool: pg.Pool,
  tenantId: string,
  documentId: string,
): Promise<StaffDocumentDbRow | null> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{
      id: string
      expires_on: string
      object_key: string
      mime_type: string
      extension: string
      file_size: number
      uploaded_at: string
    }>(
      `SELECT id, expires_on::text AS expires_on, object_key, mime_type, extension,
              file_size, uploaded_at::text AS uploaded_at
         FROM public.staff_documents
        WHERE tenant_id = $1 AND id = $2
        LIMIT 1`,
      [tenantId, documentId],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
      id: row.id,
      expiresOn: row.expires_on,
      objectKey: row.object_key,
      mimeType: row.mime_type,
      extension: row.extension,
      fileSize: Number(row.file_size),
      uploadedAt: row.uploaded_at,
    }
  })
}

async function countStaffDocumentsForUser(
  pool: pg.Pool,
  tenantId: string,
  userId: string,
): Promise<number> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM public.staff_documents
        WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, userId],
    )
    return result.rows[0]?.count ?? 0
  })
}

async function countTenantReminderRows(
  pool: pg.Pool,
  tenantId: string,
  documentId?: string,
): Promise<number> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = documentId
      ? await client.query<{ count: number }>(
          `SELECT count(*)::int AS count
             FROM public.staff_document_reminders
            WHERE tenant_id = $1 AND document_id = $2`,
          [tenantId, documentId],
        )
      : await client.query<{ count: number }>(
          `SELECT count(*)::int AS count
             FROM public.staff_document_reminders
            WHERE tenant_id = $1`,
          [tenantId],
        )
    return result.rows[0]?.count ?? 0
  })
}

async function readReminderRowsForDocument(
  pool: pg.Pool,
  tenantId: string,
  documentId: string,
): Promise<
  Array<{
    readonly thresholdDays: number
    readonly messageKey: string
    readonly messageParams: JsonObject
    readonly recipientUserId: string
    readonly recipientAccountId: string
    readonly notificationId: string
  }>
> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{
      threshold_days: number
      message_key: string
      message_params: unknown
      recipient_user_id: string
      recipient_account_id: string
      notification_id: string
    }>(
      `SELECT threshold_days, message_key, message_params,
              recipient_user_id, recipient_account_id, notification_id
         FROM public.staff_document_reminders
        WHERE tenant_id = $1 AND document_id = $2
        ORDER BY threshold_days ASC`,
      [tenantId, documentId],
    )
    return result.rows.map((row) => ({
      thresholdDays: Number(row.threshold_days),
      messageKey: row.message_key,
      messageParams:
        row.message_params !== null && typeof row.message_params === 'object'
          ? (row.message_params as JsonObject)
          : asRecord(JSON.parse(String(row.message_params)), 'message_params'),
      recipientUserId: row.recipient_user_id,
      recipientAccountId: row.recipient_account_id,
      notificationId: row.notification_id,
    }))
  })
}

async function readAccountNotificationRows(
  pool: pg.Pool,
  accountId: string,
): Promise<
  Array<{
    readonly id: string
    readonly accountId: string
    readonly type: string
    readonly title: string
    readonly message: string
    readonly link: string | null
    readonly metadata: JsonObject
  }>
> {
  const result = await pool.query<{
    id: string
    account_id: string
    type: string
    title: string
    message: string
    link: string | null
    metadata: unknown
  }>(
    `SELECT id, account_id, type, title, message, link, metadata
       FROM public.account_notifications
      WHERE account_id = $1
      ORDER BY created_at ASC`,
    [accountId],
  )
  return result.rows.map((row) => ({
    id: row.id,
    accountId: row.account_id,
    type: row.type,
    title: row.title,
    message: row.message,
    link: row.link,
    metadata:
      row.metadata !== null && typeof row.metadata === 'object'
        ? (row.metadata as JsonObject)
        : asRecord(JSON.parse(String(row.metadata ?? '{}')), 'notification.metadata'),
  }))
}

async function readStaffDocumentReminderSnapshot(
  pool: pg.Pool,
  tenantId: string,
  documentId: string,
): Promise<string[]> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{ row_json: string }>(
      `SELECT row_to_json(r)::text AS row_json
         FROM public.staff_document_reminders AS r
        WHERE r.tenant_id = $1::uuid AND r.document_id = $2::uuid
        ORDER BY r.threshold_days ASC, r.id ASC`,
      [tenantId, documentId],
    )
    return result.rows.map((row) => row.row_json)
  })
}

async function readAccountNotificationSnapshot(
  pool: pg.Pool,
  accountId: string,
): Promise<string[]> {
  const result = await pool.query<{ row_json: string }>(
    `SELECT row_to_json(n)::text AS row_json
       FROM public.account_notifications AS n
      WHERE n.account_id = $1::uuid
      ORDER BY n.id ASC`,
    [accountId],
  )
  return result.rows.map((row) => row.row_json)
}

async function countGenericFileRows(
  pool: pg.Pool,
  tenantId: string,
): Promise<{ readonly files: number; readonly fileVersions: number }> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{ files: number; file_versions: number }>(
      `SELECT
         (SELECT count(*)::int FROM public.files WHERE tenant_id = $1) AS files,
         (SELECT count(*)::int FROM public.file_versions WHERE tenant_id = $1) AS file_versions`,
      [tenantId],
    )
    return {
      files: result.rows[0]?.files ?? 0,
      fileVersions: result.rows[0]?.file_versions ?? 0,
    }
  })
}

async function readFileStorageBytes(pool: pg.Pool, tenantId: string): Promise<number> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{ bytes: string | null }>(
      `SELECT file_storage_bytes::text AS bytes
         FROM public.tenant_usage
        WHERE tenant_id = $1`,
      [tenantId],
    )
    return Number(result.rows[0]?.bytes ?? '0')
  })
}

async function linkUserToAccount(
  pool: pg.Pool,
  tenantId: string,
  userId: string,
  accountId: string,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query(
      `UPDATE public.users
          SET account_id = $1
        WHERE tenant_id = $2 AND id = $3`,
      [accountId, tenantId, userId],
    )
    if ((result.rowCount ?? 0) !== 1) {
      throw new Error('Failed to link the synthetic account to the user row.')
    }
  })
}

async function setUserActive(
  pool: pg.Pool,
  tenantId: string,
  userId: string,
  isActive: boolean,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query(
      `UPDATE public.users
          SET is_active = $1
        WHERE tenant_id = $2 AND id = $3`,
      [isActive, tenantId, userId],
    )
    if ((result.rowCount ?? 0) !== 1) {
      throw new Error('Failed to update the synthetic user active state.')
    }
  })
}

async function transferUserScope(
  pool: pg.Pool,
  tenantId: string,
  userId: string,
  branchId: string,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query(
      `UPDATE public.user_scopes
          SET branch_id = $1
        WHERE tenant_id = $2 AND user_id = $3`,
      [branchId, tenantId, userId],
    )
    if ((result.rowCount ?? 0) !== 1) {
      throw new Error('Failed to transfer the branch scope of the staff member.')
    }
  })
}

async function setCustomRolePermissionOverride(
  pool: pg.Pool,
  tenantId: string,
  customRoleId: string,
  permissionKey: string,
  isGranted: boolean,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query(
      `UPDATE public.role_permission_overrides
          SET is_granted = $1
        WHERE tenant_id = $2 AND custom_role_id = $3 AND permission_key = $4`,
      [isGranted, tenantId, customRoleId, permissionKey],
    )
    if ((result.rowCount ?? 0) !== 1) {
      throw new Error('Failed to update the synthetic custom role override.')
    }
  })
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
    readonly headers?: Readonly<Record<string, string>>
  },
): Promise<{ readonly response: APIResponse; readonly status: number; readonly json: JsonObject }> {
  const headers: Record<string, string> = { ...(options?.headers ?? {}) }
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
  let json: JsonObject = {}
  try {
    const parsed: unknown = await response.json()
    json =
      parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as JsonObject)
        : {}
  } catch {
    json = {}
  }
  return { response, status, json }
}

async function uploadStaffDocumentApi(
  requestContext: APIRequestContext,
  baseURL: string,
  userId: string,
  input: UploadStaffDocumentInput,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
): Promise<{ readonly status: number; readonly json: JsonObject }> {
  const multipart: Record<string, string | SyntheticInputFile> = {
    documentType: input.documentType,
    expiresOn: input.expiresOn,
    file: input.file,
  }
  if (input.expectedDocumentId !== undefined) {
    multipart.expectedDocumentId = input.expectedDocumentId
    if (input.confirmReplacement === true) {
      multipart.confirmReplacement = 'true'
    }
  }
  const response = await isolatedApiRequest(
    requestContext,
    'POST',
    `${baseURL}/api/hr/staff-documents/${userId}/upload`,
    allowedOrigins,
    audit,
    { multipart },
  )
  const status = response.status()
  let json: JsonObject = {}
  try {
    const parsed: unknown = await response.json()
    json =
      parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as JsonObject)
        : {}
  } catch {
    json = {}
  }
  return { status, json }
}

async function downloadStaffDocumentViaRequest(
  requestContext: APIRequestContext,
  url: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
): Promise<{
  readonly response: APIResponse
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly buffer: Buffer
  readonly json: JsonObject
}> {
  const response = await isolatedApiRequest(requestContext, 'GET', url, allowedOrigins, audit, {
    headers: { 'Accept-Encoding': 'identity' },
  })
  const status = response.status()
  const headers = response.headers()
  const buffer = Buffer.from(await response.body())
  let json: JsonObject = {}
  try {
    const parsed: unknown = JSON.parse(buffer.toString('utf8'))
    json =
      parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as JsonObject)
        : {}
  } catch {
    json = {}
  }
  return { response, status, headers, buffer, json }
}

function staffFileRoot(page: Page): Locator {
  return page.locator('[data-testid="staff-file"]')
}

function staffChoiceButton(page: Page, fullName: string): Locator {
  return staffFileRoot(page)
    .locator('ul > li button')
    .filter({ hasText: fullName })
    .first()
}

function staffFileSection(page: Page, fullName: string): Locator {
  return page
    .locator('section[aria-label]')
    .filter({ has: page.getByRole('heading', { level: 2, name: fullName, exact: true }) })
    .first()
}

function documentCard(section: Locator, page: Page, label: string): Locator {
  return section
    .locator('article')
    .filter({ has: page.getByRole('heading', { level: 3, name: label, exact: true }) })
    .first()
}

async function waitForStaffFileSelection(
  page: Page,
  userId: string,
  fullName: string,
): Promise<Locator> {
  const button = staffChoiceButton(page, fullName)
  await expect(button).toBeVisible({ timeout: 30_000 })
  const responsePromise = page.waitForResponse((response) => {
    try {
      const url = new URL(response.url())
      return (
        url.pathname === `/api/hr/staff-documents/${userId}` &&
        response.request().method() === 'GET'
      )
    } catch {
      return false
    }
  })
  await button.click()
  const response = await responsePromise
  expect(response.status()).toBe(200)
  const section = staffFileSection(page, fullName)
  await expect(section).toBeVisible({ timeout: 30_000 })
  return section
}

async function uploadStaffDocumentViaUi(args: {
  readonly page: Page
  readonly card: Locator
  readonly userId: string
  readonly catalog: StaffDocumentCatalog
  readonly expiresOn: string
  readonly file: SyntheticInputFile
  readonly expectSuccessReload: boolean
}): Promise<{
  readonly status: number
  readonly json: JsonObject
  readonly reloadStatus: number | null
}> {
  if (args.expiresOn !== '') {
    const dateInput = args.card.getByLabel(args.catalog.expiresOn)
    await dateInput.fill(args.expiresOn)
  }
  await args.card.locator('input[type="file"]').setInputFiles({
    name: args.file.name,
    mimeType: args.file.mimeType,
    buffer: args.file.buffer,
  })
  const uploadResponsePromise = args.page.waitForResponse((response) => {
    try {
      const url = new URL(response.url())
      return (
        url.pathname === `/api/hr/staff-documents/${args.userId}/upload` &&
        response.request().method() === 'POST'
      )
    } catch {
      return false
    }
  })
  const reloadResponsePromise = args.expectSuccessReload
    ? args.page.waitForResponse((response) => {
        try {
          const url = new URL(response.url())
          return (
            url.pathname === `/api/hr/staff-documents/${args.userId}` &&
            response.request().method() === 'GET'
          )
        } catch {
          return false
        }
      })
    : null
  const submit = args.card.getByRole('button', { name: args.catalog.submit, exact: true })
  await expect(submit).toBeVisible()
  await submit.click()
  const uploadResponse = await uploadResponsePromise
  const status = uploadResponse.status()
  let json: JsonObject = {}
  try {
    const parsed: unknown = await uploadResponse.json()
    json =
      parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as JsonObject)
        : {}
  } catch {
    json = {}
  }
  let reloadStatus: number | null = null
  if (reloadResponsePromise !== null) {
    const reloadResponse = await reloadResponsePromise
    reloadStatus = reloadResponse.status()
  }
  return { status, json, reloadStatus }
}

async function loginSyntheticAccountContext(args: {
  readonly browser: Browser
  readonly baseURL: string
  readonly allowedOrigins: readonly string[]
  readonly audit: EgressAuditLog
  readonly email: string
  readonly password: string
}): Promise<BrowserContext> {
  const context = await createIsolatedContext(
    args.browser,
    args.baseURL,
    args.allowedOrigins,
    args.audit,
  )
  try {
    const csrfResponse = await isolatedApiRequest(
      context.request,
      'GET',
      `${args.baseURL}/api/account-auth/csrf`,
      args.allowedOrigins,
      args.audit,
    )
    if (csrfResponse.status() !== 200) {
      throw new Error(`Account CSRF endpoint returned HTTP ${csrfResponse.status()}.`)
    }
    const csrfJson = asRecord(await csrfResponse.json(), 'accountCsrf')
    const csrfToken = asString(csrfJson.csrfToken, 'accountCsrf.csrfToken')
    const loginResponse = await isolatedApiRequest(
      context.request,
      'POST',
      `${args.baseURL}/api/account-auth/callback/credentials`,
      args.allowedOrigins,
      args.audit,
      {
        form: {
          email: args.email.toLowerCase(),
          password: args.password,
          csrfToken,
          callbackUrl: `${args.baseURL}/`,
        },
      },
    )
    if (loginResponse.status() >= 400) {
      throw new Error(`Account credentials login returned HTTP ${loginResponse.status()}.`)
    }
    const location = loginResponse.headers().location ?? ''
    if (location.includes('error=')) {
      throw new Error('Account credentials login redirected with an error.')
    }
    return context
  } catch (error) {
    await context.close()
    throw error
  }
}

// ============================================================================
// Test 1 — T096 (4.13) functional closure: AC3-AC6, AC8-AC13, AC15-AC22
// ============================================================================

test('T096 (4.13): Upload/AC3-AC4 refusals, AC5 expires-today, AC6 transfer retention, AC8-AC11 scope/role/revocation/generic-files isolation, AC13 5-day double reminder & locale, AC15-AC22 renewal/conflict/inactive & physical R2 mock proof', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('ar-1440')
  const mock = await createR2MockClient(closureBoundary.allowedOrigins, egressAudit)
  const cronSecret = requireClosureCronSecret()
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null
  let accountId: string | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const tenantId = company.id
    const slug = company.slug
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const catalogAr = readStaffCatalog('ar')
    const catalogEn = readStaffCatalog('en')

    for (const key of [
      'invalidExpiryDate',
      'invalidFileType',
      'fileTypeMismatch',
      'emptyFile',
      'loadFailed',
      'removeQuestion',
      'replaceQuestion',
      'staffInactive',
      'inactiveStaff',
      'documentUnavailable',
    ] as const) {
      expect(catalogEn.messages[key].trim().length).toBeGreaterThan(0)
    }
    expect(catalogEn.messages.invalidExpiryDate).not.toBe(catalogEn.messages.loadFailed)
    expect(catalogEn.messages.invalidFileType).not.toBe(catalogEn.messages.loadFailed)
    expect(catalogEn.messages.fileTypeMismatch).not.toBe(catalogEn.messages.loadFailed)
    expect(catalogEn.messages.emptyFile).not.toBe(catalogEn.messages.loadFailed)
    expect(catalogEn.messages.removeQuestion).not.toBe(catalogEn.messages.replaceQuestion)
    expect(catalogEn.messages.removeQuestion.toLowerCase()).not.toContain('company file')
    expect(catalogAr.messages.removeQuestion).not.toContain('ملف الشركة')
    expect(catalogAr.messages.removeQuestion).not.toBe(catalogAr.messages.replaceQuestion)

    const seeded = await seedT096Staff(poolHandle.pool, company)
    const syntheticAccountId = randomUUID()
    const syntheticAccountEmail = `t096-owner@${slug}.e2e.test`.toLowerCase()
    const ownerPasswordHash = await readOwnerPasswordHash(
      poolHandle.pool,
      tenantId,
      company.personas.owner.id,
    )
    await insertSyntheticAccount(poolHandle.pool, {
      id: syntheticAccountId,
      email: syntheticAccountEmail,
      passwordHash: ownerPasswordHash,
      fullName: 'T096 Owner Account',
    })
    accountId = syntheticAccountId
    await insertAccountTenantMembership(poolHandle.pool, tenantId, syntheticAccountId)

    const ownerLogin = makeLoginPersona({
      id: company.personas.owner.id,
      email: company.personas.owner.email,
      fullName: company.personas.owner.fullName,
      role: company.personas.owner.role,
      accessMode: company.personas.owner.accessMode,
      branchId: company.personas.owner.branchId,
      password: company.personas.owner.password,
    })
    const hrMgrLogin = makeLoginPersona({
      id: seeded.hrMgr.id,
      email: seeded.hrMgr.email,
      fullName: seeded.hrMgr.fullName,
      role: seeded.hrMgr.role,
      accessMode: seeded.hrMgr.accessMode,
      branchId: seeded.hrMgr.branchId,
      password: company.personas.owner.password,
    })
    const ordinaryMgrLogin = makeLoginPersona({
      id: seeded.ordinaryMgr.id,
      email: seeded.ordinaryMgr.email,
      fullName: seeded.ordinaryMgr.fullName,
      role: seeded.ordinaryMgr.role,
      accessMode: seeded.ordinaryMgr.accessMode,
      branchId: seeded.ordinaryMgr.branchId,
      password: company.personas.owner.password,
    })
    const scopedHrLogin = makeLoginPersona({
      id: seeded.scopedHr.id,
      email: seeded.scopedHr.email,
      fullName: seeded.scopedHr.fullName,
      role: seeded.scopedHr.role,
      accessMode: seeded.scopedHr.accessMode,
      branchId: seeded.scopedHr.branchId,
      password: company.personas.owner.password,
    })
    const customDocLogin = makeLoginPersona({
      id: seeded.customDocUser.id,
      email: seeded.customDocUser.email,
      fullName: seeded.customDocUser.fullName,
      role: seeded.customDocUser.role,
      accessMode: seeded.customDocUser.accessMode,
      branchId: seeded.customDocUser.branchId,
      password: company.personas.owner.password,
    })

    const todayKuwait = civilDateInTz(TIMEZONE_KUWAIT, 0)
    const expiryFiveDays = civilDateInTz(TIMEZONE_KUWAIT, 5)
    const expiryThirtyDays = civilDateInTz(TIMEZONE_KUWAIT, 30)
    const expiryHundredDays = civilDateInTz(TIMEZONE_KUWAIT, 100)
    const expiryReplacementShort = civilDateInTz(TIMEZONE_KUWAIT, 200)
    const expiryReplacementLong = civilDateInTz(TIMEZONE_KUWAIT, 365)

    const evidence: JsonObject = {
      baselineSha,
      layoutKey: layout.key,
      suite: 'T096-4.13-functional',
      mock: {
        healthOk: true,
        harness: R2_MOCK_HARNESS,
        resetOk: true,
      },
    }

    // ------------------------------------------------------------------
    // AC8 / AC9 / AC10: Permissions, company scope and fresh revocation
    // ------------------------------------------------------------------
    let ownerListStatus = 0
    let ownerListHasStaffData = false
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: ownerLogin,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const list = await apiJson(
          page,
          'GET',
          `${baseURL}/api/hr/staff-documents?status=all&page=1&pageSize=100`,
          allowedOrigins,
          egressAudit,
        )
        ownerListStatus = list.status
        ownerListHasStaffData = Array.isArray(list.json.data)
        expect(list.status).toBe(200)
        expect(Array.isArray(list.json.data)).toBe(true)
      },
    })
    expect(ownerListStatus).toBe(200)
    expect(ownerListHasStaffData).toBe(true)

    let hrMgrListStatus = 0
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: hrMgrLogin,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const list = await apiJson(
          page,
          'GET',
          `${baseURL}/api/hr/staff-documents?status=active&page=1&pageSize=25`,
          allowedOrigins,
          egressAudit,
        )
        hrMgrListStatus = list.status
        expect(list.status).toBe(200)
      },
    })
    expect(hrMgrListStatus).toBe(200)

    let ordinaryMgrListStatus = 0
    let ordinaryMgrListCode = ''
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: ordinaryMgrLogin,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const list = await apiJson(
          page,
          'GET',
          `${baseURL}/api/hr/staff-documents?status=active&page=1&pageSize=25`,
          allowedOrigins,
          egressAudit,
        )
        ordinaryMgrListStatus = list.status
        ordinaryMgrListCode = typeof list.json.code === 'string' ? list.json.code : ''
        expect(list.status).toBe(403)
      },
    })
    expect(ordinaryMgrListStatus).toBe(403)
    expect(ordinaryMgrListCode).toBe('PERMISSION_NOT_HELD')

    let scopedHrListStatus = 0
    let scopedHrListReason = ''
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: scopedHrLogin,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const list = await apiJson(
          page,
          'GET',
          `${baseURL}/api/hr/staff-documents?status=active&page=1&pageSize=25`,
          allowedOrigins,
          egressAudit,
        )
        scopedHrListStatus = list.status
        scopedHrListReason = typeof list.json.reason === 'string' ? list.json.reason : ''
        expect(list.status).toBe(403)
        expect(list.json.reason).toBe('COMPANY_SCOPE_REQUIRED')
      },
    })
    expect(scopedHrListStatus).toBe(403)
    expect(scopedHrListReason).toBe('COMPANY_SCOPE_REQUIRED')

    let customDocListStatus = 0
    let customDocEmployeesStatus = 0
    let customDocUploadStatus = 0
    let customDocDownloadStatus = 0
    let customDocDownloadMatches = false
    let revokedDownloadStatus = 0
    let revokedDownloadCode = ''
    let revokedDownloadLeakedBytes = false
    const customDocPdf = syntheticPdf('custom-doc-user')

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: customDocLogin,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const list = await apiJson(
          page,
          'GET',
          `${baseURL}/api/hr/staff-documents?status=all&page=1&pageSize=100`,
          allowedOrigins,
          egressAudit,
        )
        customDocListStatus = list.status
        expect(list.status).toBe(200)

        const employees = await apiJson(
          page,
          'GET',
          `${baseURL}/api/employee-profiles`,
          allowedOrigins,
          egressAudit,
        )
        customDocEmployeesStatus = employees.status
        expect(employees.status).toBe(403)

        const upload = await uploadStaffDocumentApi(
          page.request,
          baseURL,
          seeded.customTarget.id,
          {
            documentType: 'residence_permit',
            expiresOn: civilDateInTz(TIMEZONE_KUWAIT, 60),
            file: { name: 'permit.pdf', mimeType: 'application/pdf', buffer: customDocPdf },
          },
          allowedOrigins,
          egressAudit,
        )
        customDocUploadStatus = upload.status
        expect(upload.status).toBe(201)
        const uploadedDocument = asRecord(upload.json.document, 'customDoc.document')
        const customDocDocumentId = asString(uploadedDocument.id, 'customDoc.document.id')

        const downloadUrl = `${baseURL}/api/hr/staff-documents/${seeded.customTarget.id}/${customDocDocumentId}/download`
        const download = await downloadStaffDocumentViaRequest(
          page.request,
          downloadUrl,
          allowedOrigins,
          egressAudit,
        )
        customDocDownloadStatus = download.status
        expect(download.status).toBe(200)
        customDocDownloadMatches = Buffer.compare(download.buffer, customDocPdf) === 0
        expect(customDocDownloadMatches).toBe(true)

        await setCustomRolePermissionOverride(
          poolHandle.pool,
          tenantId,
          seeded.customRoleId,
          'manageStaffDocuments',
          false,
        )

        const revoked = await downloadStaffDocumentViaRequest(
          page.request,
          downloadUrl,
          allowedOrigins,
          egressAudit,
        )
        revokedDownloadStatus = revoked.status
        revokedDownloadCode = typeof revoked.json.code === 'string' ? revoked.json.code : ''
        revokedDownloadLeakedBytes = Buffer.compare(revoked.buffer, customDocPdf) === 0
        expect(revoked.status).toBe(403)
        expect(revoked.json.code).toBe('PERMISSION_NOT_HELD')
        expect(revokedDownloadLeakedBytes).toBe(false)
        expect(revoked.headers['content-disposition'] ?? '').not.toContain('attachment')
      },
    })

    evidence.permissions = {
      ownerListStatus,
      hrMgrListStatus,
      ordinaryMgrListStatus,
      ordinaryMgrListCode,
      scopedHrListStatus,
      scopedHrListReason,
      customDocListStatus,
      customDocEmployeesStatus,
      customDocUploadStatus,
      customDocDownloadStatus,
      customDocDownloadMatches,
      revokedDownloadStatus,
      revokedDownloadCode,
      revokedDownloadLeakedBytes,
    }

    // ------------------------------------------------------------------
    // AC3 / AC4 / AC5 / AC6 / AC11 / AC13 / AC15-AC22 in the owner UI
    // ------------------------------------------------------------------
    const inactiveRetainedPdf = syntheticPdf('inactive-retained')
    const residenceTodayPdf = syntheticPdf('residence-expires-today')
    const healthFiveDayJpeg = syntheticJpeg('health-five-days')
    const replacementFaultPdf = syntheticPdf('replacement-fault')
    const replacementConflictPdf = syntheticPdf('replacement-conflict')
    const replacementValidPdf = syntheticPdf('replacement-valid')

    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: ownerLogin,
      locale: 'ar',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const probeBlocked = await probeBlockedExternalEgress(page, egressAudit)
        expect(probeBlocked).toBe(true)

        // AC22: upload a retained document while active, then deactivate.
        const retainedUpload = await uploadStaffDocumentApi(
          page.request,
          baseURL,
          seeded.inactiveStaff.id,
          {
            documentType: 'residence_permit',
            expiresOn: expiryHundredDays,
            file: { name: 'permit.pdf', mimeType: 'application/pdf', buffer: inactiveRetainedPdf },
          },
          allowedOrigins,
          egressAudit,
        )
        expect(retainedUpload.status).toBe(201)
        const retainedUploadedDoc = asRecord(retainedUpload.json.document, 'inactive.retainedDoc')
        const retainedDocId = asString(retainedUploadedDoc.id, 'inactive.retainedDoc.id')
        const retainedRow = await readStaffDocumentRow(
          poolHandle.pool,
          tenantId,
          seeded.inactiveStaff.id,
          'residence_permit',
        )
        if (retainedRow === null) throw new Error('Retained inactive staff document row was not found.')

        await setUserActive(poolHandle.pool, tenantId, seeded.inactiveStaff.id, false)

        const objectsBeforeInactiveAttempt = await mock.objects()
        const inactiveUploadRefusal = await uploadStaffDocumentApi(
          page.request,
          baseURL,
          seeded.inactiveStaff.id,
          {
            documentType: 'health_certificate',
            expiresOn: expiryThirtyDays,
            file: { name: 'health.pdf', mimeType: 'application/pdf', buffer: syntheticPdf('inactive-refusal') },
          },
          allowedOrigins,
          egressAudit,
        )
        expect(inactiveUploadRefusal.status).toBe(409)
        expect(inactiveUploadRefusal.json.code).toBe('STAFF_INACTIVE')
        const objectsAfterInactiveAttempt = await mock.objects()
        expect(objectsAfterInactiveAttempt.count).toBe(objectsBeforeInactiveAttempt.count)
        expect(
          await countStaffDocumentsForUser(poolHandle.pool, tenantId, seeded.inactiveStaff.id),
        ).toBe(1)

        const inactiveFileRead = await apiJson(
          page,
          'GET',
          `${baseURL}/api/hr/staff-documents/${seeded.inactiveStaff.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(inactiveFileRead.status).toBe(200)
        const inactiveFileStaff = asRecord(inactiveFileRead.json.staff, 'inactive.file.staff')
        expect(inactiveFileStaff.isActive).toBe(false)
        const inactiveSlots = asArray(inactiveFileRead.json.documents, 'inactive.file.documents')
        const inactiveResidenceSlot = asRecord(inactiveSlots[0], 'inactive.residenceSlot')
        expect(inactiveResidenceSlot.documentType).toBe('residence_permit')
        expect(inactiveResidenceSlot.status).toBe('valid')

        const inactiveDownload = await downloadStaffDocumentViaRequest(
          page.request,
          `${baseURL}/api/hr/staff-documents/${seeded.inactiveStaff.id}/${retainedDocId}/download`,
          allowedOrigins,
          egressAudit,
        )
        expect(inactiveDownload.status).toBe(200)
        expect(Buffer.compare(inactiveDownload.buffer, inactiveRetainedPdf) === 0).toBe(true)
        expect(inactiveDownload.headers['content-disposition']).toContain('residence-permit.pdf')

        evidence.inactive = {
          uploadRefusedStatus: inactiveUploadRefusal.status,
          uploadRefusedCode: inactiveUploadRefusal.json.code,
          retainedDocumentVisible: inactiveResidenceSlot.status === 'valid',
          retainedDownloadStatus: inactiveDownload.status,
          retainedBytesMatch: true,
        }

        // ---------- UI: AC3/AC4 refusal messages (ar + en) ----------
        await page.goto(`${baseURL}/c/${slug}/hr/staff-documents`, {
          waitUntil: 'domcontentloaded',
        })
        const multiSection = await waitForStaffFileSelection(
          page,
          seeded.multiBranchStaff.id,
          seeded.multiBranchStaff.fullName,
        )
        const residenceCard = documentCard(
          multiSection,
          page,
          catalogAr.types.residence_permit,
        )
        await expect(residenceCard).toBeVisible({ timeout: 30_000 })
        await expect(
          residenceCard.getByText(catalogAr.statuses.missing, { exact: true }),
        ).toBeVisible()

        const runRefusalCases = async (args: {
          readonly locale: ClosureLocaleKey
          readonly refusalPage: Page
          readonly catalog: StaffDocumentCatalog
          readonly refusalCard: Locator
        }): Promise<JsonObject> => {
          const objectsBeforeRefusals = await mock.objects()
          const refusalMessages = new Set<string>()
          const refusalEvidence: Record<string, unknown> = {}

          const runRefusalCase = async (
            name: 'invalidExpiryDate' | 'invalidFileType' | 'fileTypeMismatch' | 'emptyFile',
            input: {
              readonly expectedCode: string
              readonly expiresOn: string
              readonly file: SyntheticInputFile
            },
          ): Promise<void> => {
            const result = await uploadStaffDocumentViaUi({
              page: args.refusalPage,
              card: args.refusalCard,
              userId: seeded.multiBranchStaff.id,
              catalog: args.catalog,
              expiresOn: input.expiresOn,
              file: input.file,
              expectSuccessReload: false,
            })
            expect(result.status).toBe(400)
            expect(result.json.code).toBe(input.expectedCode)
            const expectedMessage = args.catalog.messages[name]
            const alert = staffFileRoot(args.refusalPage).getByRole('alert')
            await expect(alert).toHaveText(expectedMessage)
            const actual = (await alert.textContent())?.trim() ?? ''
            expect(actual).toBe(expectedMessage)
            expect(actual).not.toBe(args.catalog.messages.loadFailed)
            refusalMessages.add(actual)
            refusalEvidence[name] = {
              status: result.status,
              code: result.json.code,
              messageDistinctFromLoadFailed: actual !== args.catalog.messages.loadFailed,
              messageDistinctFromOthers: refusalMessages.size,
              matchedCatalogKey: true,
            }
          }

          // AC3 missing expiry date (valid PDF selected, no date)
          await runRefusalCase('invalidExpiryDate', {
            expectedCode: 'INVALID_EXPIRY_DATE',
            expiresOn: '',
            file: { name: 'permit.pdf', mimeType: 'application/pdf', buffer: syntheticPdf('missing-date') },
          })
          // AC4 invalid file type (text bytes, text/plain)
          await runRefusalCase('invalidFileType', {
            expectedCode: 'INVALID_FILE_TYPE',
            expiresOn: expiryThirtyDays,
            file: {
              name: 'notes.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('T096 plain text not a document', 'utf8'),
            },
          })
          // AC4 declared MIME vs detected content mismatch
          await runRefusalCase('fileTypeMismatch', {
            expectedCode: 'FILE_TYPE_MISMATCH',
            expiresOn: expiryThirtyDays,
            file: {
              name: 'permit.pdf',
              mimeType: 'image/png',
              buffer: syntheticPdf('declared-png-actual-pdf'),
            },
          })
          // AC4 empty file
          await runRefusalCase('emptyFile', {
            expectedCode: 'EMPTY_FILE',
            expiresOn: expiryThirtyDays,
            file: { name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) },
          })

          expect(refusalMessages.size).toBe(4)
          expect(refusalMessages.has(args.catalog.messages.loadFailed)).toBe(false)
          expect(
            new Set([
              args.catalog.messages.invalidExpiryDate,
              args.catalog.messages.invalidFileType,
              args.catalog.messages.fileTypeMismatch,
              args.catalog.messages.emptyFile,
            ]).size,
          ).toBe(4)
          const objectsAfterRefusals = await mock.objects()
          expect(objectsAfterRefusals.count).toBe(objectsBeforeRefusals.count)
          expect(canonicalMockObjects(objectsAfterRefusals.objects)).toEqual(
            canonicalMockObjects(objectsBeforeRefusals.objects),
          )
          expect(
            await countStaffDocumentsForUser(poolHandle.pool, tenantId, seeded.multiBranchStaff.id),
          ).toBe(0)
          return {
            locale: args.locale,
            distinctMessages: refusalMessages.size,
            noneEqualToLoadFailed: true,
            dbRowsCreated: 0,
            objectsAdded: objectsAfterRefusals.count - objectsBeforeRefusals.count,
            cases: refusalEvidence,
          }
        }

        const arRefusals = await runRefusalCases({
          locale: 'ar',
          refusalPage: page,
          catalog: catalogAr,
          refusalCard: residenceCard,
        })

        const enRefusals = await withActorPage({
          browser,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          tenantSlug: slug,
          tenantId,
          actor: ownerLogin,
          locale: 'en',
          viewport: { width: 1440, height: 900 },
          run: async (enPage) => {
            await enPage.goto(`${baseURL}/c/${slug}/hr/staff-documents`, {
              waitUntil: 'domcontentloaded',
            })
            const enSection = await waitForStaffFileSelection(
              enPage,
              seeded.multiBranchStaff.id,
              seeded.multiBranchStaff.fullName,
            )
            const enResidenceCard = documentCard(
              enSection,
              enPage,
              catalogEn.types.residence_permit,
            )
            await expect(enResidenceCard).toBeVisible({ timeout: 30_000 })
            await expect(
              enResidenceCard.getByText(catalogEn.statuses.missing, { exact: true }),
            ).toBeVisible()
            return await runRefusalCases({
              locale: 'en',
              refusalPage: enPage,
              catalog: catalogEn,
              refusalCard: enResidenceCard,
            })
          },
        })

        expect(arRefusals.locale).toBe('ar')
        expect(enRefusals.locale).toBe('en')
        expect(arRefusals.distinctMessages).toBe(4)
        expect(enRefusals.distinctMessages).toBe(4)
        evidence.refusals = {
          locales: ['ar', 'en'],
          bothLocalesVerified: true,
          enKeysVerified: true,
          distinctMessages: arRefusals.distinctMessages,
          noneEqualToLoadFailed: true,
          dbRowsCreated: 0,
          objectsAdded: arRefusals.objectsAdded,
          cases: arRefusals.cases,
          ar: arRefusals,
          en: enRefusals,
        }

        // ---------- AC5: expires today + private headers + AC11 files isolation ----------
        const residenceUploadUi = await uploadStaffDocumentViaUi({
          page,
          card: residenceCard,
          userId: seeded.multiBranchStaff.id,
          catalog: catalogAr,
          expiresOn: todayKuwait,
          file: { name: 'permit.pdf', mimeType: 'application/pdf', buffer: residenceTodayPdf },
          expectSuccessReload: true,
        })
        expect(residenceUploadUi.status).toBe(201)
        expect(residenceUploadUi.reloadStatus).toBe(200)
        expect(residenceUploadUi.json.operation).toBe('created')
        expect(residenceUploadUi.json.status).toBe('expires_today')
        const residenceUploadedDoc = asRecord(
          residenceUploadUi.json.document,
          'residence.uploadedDocument',
        )
        const residenceDocId = asString(residenceUploadedDoc.id, 'residence.uploadedDocument.id')
        await expect(
          residenceCard.getByText(catalogAr.statuses.expires_today, { exact: true }),
        ).toBeVisible({ timeout: 15_000 })

        const residenceFileRead = await apiJson(
          page,
          'GET',
          `${baseURL}/api/hr/staff-documents/${seeded.multiBranchStaff.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(residenceFileRead.status).toBe(200)
        const residenceSlots = asArray(residenceFileRead.json.documents, 'residence.file.documents')
        const residenceSlot = asRecord(residenceSlots[0], 'residence.file.slot')
        expect(residenceSlot.documentType).toBe('residence_permit')
        expect(residenceSlot.status).toBe('expires_today')
        const residenceDocProjection = asRecord(residenceSlot.document, 'residence.file.document')
        expect(residenceDocProjection.id).toBe(residenceDocId)
        expect(residenceDocProjection.expiresOn).toBe(todayKuwait)
        const residenceFileSerialized = JSON.stringify(residenceFileRead.json)
        const responseHasStorageLocator =
          residenceFileSerialized.includes('objectKey') ||
          residenceFileSerialized.includes('private/staff-documents') ||
          residenceFileSerialized.includes('"fileUrl"') ||
          residenceFileSerialized.includes('"url"')
        expect(responseHasStorageLocator).toBe(false)

        const residenceRow = await readStaffDocumentRow(
          poolHandle.pool,
          tenantId,
          seeded.multiBranchStaff.id,
          'residence_permit',
        )
        if (residenceRow === null) throw new Error('Residence permit row was not found after upload.')
        expect(residenceRow.id).toBe(residenceDocId)
        expect(residenceRow.expiresOn).toBe(todayKuwait)
        expect(residenceRow.mimeType).toBe('application/pdf')
        expect(residenceRow.fileSize).toBe(residenceTodayPdf.length)

        const objectsAfterResidence = await mock.objects()
        const residenceObject = objectsAfterResidence.objects.find(
          (entry) => entry.key === residenceRow.objectKey,
        )
        if (!residenceObject) throw new Error('Residence permit object was not found in the R2 mock.')
        assertPrivateObjectShape(residenceObject, tenantId)
        expect(residenceObject.size).toBe(residenceTodayPdf.length)
        const publicTenantObjects = objectsAfterResidence.objects.filter(
          (entry) => entry.bucket === PUBLIC_BUCKET && entry.key.includes(tenantId),
        )
        expect(publicTenantObjects.length).toBe(0)

        const genericFileCounts = await countGenericFileRows(poolHandle.pool, tenantId)
        expect(genericFileCounts.files).toBe(0)
        expect(genericFileCounts.fileVersions).toBe(0)

        const residenceDownload = await downloadStaffDocumentViaRequest(
          page.request,
          `${baseURL}/api/hr/staff-documents/${seeded.multiBranchStaff.id}/${residenceDocId}/download`,
          allowedOrigins,
          egressAudit,
        )
        expect(residenceDownload.status).toBe(200)
        expect(residenceDownload.headers['cache-control']).toBe('private, no-store')
        expect(residenceDownload.headers['x-content-type-options']).toBe('nosniff')
        expect(residenceDownload.headers['content-disposition']).toBe(
          'attachment; filename="residence-permit.pdf"',
        )
        expect(residenceDownload.headers['content-type']).toBe('application/pdf')
        // The route handler's Content-Length contract
        // (specs/010-salon-staff-file/contracts/download-staff-document.md) is verified
        // directly by the PGlite integration test
        // (src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts). Over live HTTP
        // (next start), this request sends Accept-Encoding: identity so gzip compression cannot strip
        // Content-Length; if an intermediary/runtime still reframes with
        // Transfer-Encoding: chunked, chunked is accepted while any present Content-Length
        // must be exact and the body byte count/equality is always verified.
        const rawContentLength = residenceDownload.headers['content-length']
        const contentLengthHeaderPresent = rawContentLength !== undefined
        const transferEncoding = (residenceDownload.headers['transfer-encoding'] ?? '').toLowerCase()
        let contentLengthMatchedOrChunked = false
        if (contentLengthHeaderPresent) {
          const trimmedContentLength = (rawContentLength ?? '').trim()
          contentLengthMatchedOrChunked =
            /^\d+$/.test(trimmedContentLength) &&
            Number(trimmedContentLength) === residenceTodayPdf.length
        } else {
          const transferCodings = transferEncoding
            .split(',')
            .map((coding) => coding.trim())
            .filter((coding) => coding.length > 0)
          const chunkedFinalCoding = transferCodings.at(-1) === 'chunked'
          expect(chunkedFinalCoding).toBe(true)
          contentLengthMatchedOrChunked = chunkedFinalCoding
        }
        expect(contentLengthMatchedOrChunked).toBe(true)
        expect(residenceDownload.buffer.length).toBe(residenceTodayPdf.length)
        expect(Buffer.compare(residenceDownload.buffer, residenceTodayPdf) === 0).toBe(true)

        const genericFilesIsolation = await withActorPage({
          browser,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          tenantSlug: slug,
          tenantId,
          actor: ordinaryMgrLogin,
          locale: 'en',
          viewport: { width: 1440, height: 900 },
          run: async (ordinaryPage) => {
            const staffDocumentsDenied = await apiJson(
              ordinaryPage,
              'GET',
              `${baseURL}/api/hr/staff-documents?status=active&page=1&pageSize=25`,
              allowedOrigins,
              egressAudit,
            )
            expect(staffDocumentsDenied.status).toBe(403)
            expect(staffDocumentsDenied.json.code).toBe('PERMISSION_NOT_HELD')

            const list = await apiJson(
              ordinaryPage,
              'GET',
              `${baseURL}/api/files?page=1&pageSize=25`,
              allowedOrigins,
              egressAudit,
            )
            expect(list.status).toBe(200)
            expect(list.json).toEqual({
              data: [],
              pagination: { page: 1, pageSize: 25, total: 0, totalPages: 0 },
            })
            const listSerialized = JSON.stringify(list.json)
            const listLeaksResidenceData =
              listSerialized.includes(residenceDocId) ||
              listSerialized.includes(residenceRow.objectKey) ||
              listSerialized.includes('residence-permit')
            expect(listLeaksResidenceData).toBe(false)

            const search = await apiJson(
              ordinaryPage,
              'GET',
              `${baseURL}/api/files/search?q=residence`,
              allowedOrigins,
              egressAudit,
            )
            expect(search.status).toBe(200)
            expect(search.json).toEqual({
              data: [],
              pagination: { page: 1, pageSize: 50, total: 0, totalPages: 0 },
            })
            const searchSerialized = JSON.stringify(search.json)
            const searchLeaksResidenceData =
              searchSerialized.includes(residenceDocId) ||
              searchSerialized.includes(residenceRow.objectKey) ||
              searchSerialized.includes('residence-permit')
            expect(searchLeaksResidenceData).toBe(false)

            const detail = await apiJson(
              ordinaryPage,
              'GET',
              `${baseURL}/api/files/${residenceDocId}`,
              allowedOrigins,
              egressAudit,
            )
            expect(detail.status).toBe(404)
            expect(detail.json.error).toBe('File not found')
            const detailSerialized = JSON.stringify(detail.json)
            const detailLeaksResidenceData =
              detailSerialized.includes(residenceDocId) ||
              detailSerialized.includes(residenceRow.objectKey) ||
              detailSerialized.includes('residence-permit')
            expect(detailLeaksResidenceData).toBe(false)

            const download = await downloadStaffDocumentViaRequest(
              ordinaryPage.request,
              `${baseURL}/api/files/${residenceDocId}/download`,
              allowedOrigins,
              egressAudit,
            )
            expect(download.status).toBe(404)
            expect(download.json.error).toBe('File not found')
            expect(download.headers['content-disposition'] ?? '').not.toContain('attachment')
            expect(download.headers['content-type'] ?? '').not.toContain('application/pdf')
            const downloadBody = download.buffer.toString('utf8')
            const downloadLeaksResidenceData =
              downloadBody.includes('%PDF-') ||
              downloadBody.includes('T096-residence-expires-today') ||
              downloadBody.includes(residenceDocId) ||
              downloadBody.includes(residenceRow.objectKey) ||
              downloadBody.includes('residence-permit')
            expect(downloadLeaksResidenceData).toBe(false)

            const view = await downloadStaffDocumentViaRequest(
              ordinaryPage.request,
              `${baseURL}/api/files/${residenceDocId}/view`,
              allowedOrigins,
              egressAudit,
            )
            expect(view.status).toBe(404)
            expect(view.json.error).toBe('File not found')
            expect(view.headers['content-disposition'] ?? '').not.toContain('attachment')
            expect(view.headers['content-type'] ?? '').not.toContain('application/pdf')
            const viewBody = view.buffer.toString('utf8')
            const viewLeaksResidenceData =
              viewBody.includes('%PDF-') ||
              viewBody.includes('T096-residence-expires-today') ||
              viewBody.includes(residenceDocId) ||
              viewBody.includes(residenceRow.objectKey) ||
              viewBody.includes('residence-permit')
            expect(viewLeaksResidenceData).toBe(false)

            return {
              staffDocumentsDeniedStatus: staffDocumentsDenied.status,
              staffDocumentsDeniedCode:
                typeof staffDocumentsDenied.json.code === 'string'
                  ? staffDocumentsDenied.json.code
                  : '',
              listStatus: list.status,
              listEmpty: true,
              listLeaksResidenceData,
              searchStatus: search.status,
              searchEmpty: true,
              searchLeaksResidenceData,
              detailStatus: detail.status,
              detailLeaksResidenceData,
              downloadStatus: download.status,
              downloadLeaksResidenceData,
              viewStatus: view.status,
              viewLeaksResidenceData,
            }
          },
        })

        evidence.ac11 = {
          actorScope: 'company',
          actorHasGenericFilesAccess: true,
          actorDeniedManageStaffDocuments: true,
          ...genericFilesIsolation,
        }

        evidence.ac5 = {
          uploadStatus: residenceUploadUi.status,
          slotStatus: residenceSlot.status,
          expiresTodayUiStatusVisible: true,
          downloadStatus: residenceDownload.status,
          headers: {
            cacheControlPrivateNoStore: residenceDownload.headers['cache-control'] === 'private, no-store',
            xContentTypeOptionsNosniff:
              residenceDownload.headers['x-content-type-options'] === 'nosniff',
            contentDispositionAttachment:
              (residenceDownload.headers['content-disposition'] ?? '').startsWith('attachment;'),
            contentLengthHeaderPresent,
            contentLengthMatchedOrChunked,
          },
          bytesMatch: true,
          privateBucketObjectPresent: residenceObject.bucket === PRIVATE_BUCKET,
          publicTenantObjects: publicTenantObjects.length,
          filesRows: genericFileCounts.files,
          fileVersionsRows: genericFileCounts.fileVersions,
          responseHasStorageLocator,
          genericFilesListStatus: genericFilesIsolation.listStatus,
          genericFilesSearchStatus: genericFilesIsolation.searchStatus,
          genericFilesDetailStatus: genericFilesIsolation.detailStatus,
          genericFilesDownloadStatus: genericFilesIsolation.downloadStatus,
          genericFilesViewStatus: genericFilesIsolation.viewStatus,
          genericFilesLeakFree:
            genericFilesIsolation.listLeaksResidenceData === false &&
            genericFilesIsolation.searchLeaksResidenceData === false &&
            genericFilesIsolation.detailLeaksResidenceData === false &&
            genericFilesIsolation.downloadLeaksResidenceData === false &&
            genericFilesIsolation.viewLeaksResidenceData === false,
        }

        // ---------- AC6: branch transfer retention ----------
        await transferUserScope(
          poolHandle.pool,
          tenantId,
          seeded.multiBranchStaff.id,
          company.branches.west.id,
        )
        const scopeAfterTransfer = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const result = await client.query<{ branch_id: string }>(
            `SELECT branch_id FROM public.user_scopes
              WHERE tenant_id = $1 AND user_id = $2
              LIMIT 1`,
            [tenantId, seeded.multiBranchStaff.id],
          )
          return result.rows[0]?.branch_id ?? ''
        })
        expect(scopeAfterTransfer).toBe(company.branches.west.id)
        const afterTransferFile = await apiJson(
          page,
          'GET',
          `${baseURL}/api/hr/staff-documents/${seeded.multiBranchStaff.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(afterTransferFile.status).toBe(200)
        const afterTransferSlots = asArray(afterTransferFile.json.documents, 'transfer.file.documents')
        const afterTransferResidence = asRecord(afterTransferSlots[0], 'transfer.file.residence')
        expect(afterTransferResidence.status).toBe('expires_today')
        const afterTransferDoc = asRecord(afterTransferResidence.document, 'transfer.file.document')
        expect(afterTransferDoc.id).toBe(residenceDocId)
        const afterTransferDownload = await downloadStaffDocumentViaRequest(
          page.request,
          `${baseURL}/api/hr/staff-documents/${seeded.multiBranchStaff.id}/${residenceDocId}/download`,
          allowedOrigins,
          egressAudit,
        )
        expect(afterTransferDownload.status).toBe(200)
        expect(Buffer.compare(afterTransferDownload.buffer, residenceTodayPdf) === 0).toBe(true)
        evidence.ac6 = {
          scopeTransferred: scopeAfterTransfer === company.branches.west.id,
          residenceStatusAfterTransfer: afterTransferResidence.status,
          sameRevisionAfterTransfer: afterTransferDoc.id === residenceDocId,
          downloadStatus: afterTransferDownload.status,
          bytesMatch: true,
        }

        // ---------- AC13: 5-day double reminder, cron auth, duplicate skip, Arabic locale ----------
        const healthUpload = await uploadStaffDocumentApi(
          page.request,
          baseURL,
          seeded.multiBranchStaff.id,
          {
            documentType: 'health_certificate',
            expiresOn: expiryFiveDays,
            file: { name: 'health.jpg', mimeType: 'image/jpeg', buffer: healthFiveDayJpeg },
          },
          allowedOrigins,
          egressAudit,
        )
        expect(healthUpload.status).toBe(201)
        expect(healthUpload.json.operation).toBe('created')
        expect(healthUpload.json.status).toBe('expiring_soon')
        const healthUploadedDoc = asRecord(healthUpload.json.document, 'health.uploadedDocument')
        const healthDocumentId = asString(healthUploadedDoc.id, 'health.uploadedDocument.id')
        const healthReminderCountBeforeLink = await countTenantReminderRows(
          poolHandle.pool,
          tenantId,
          healthDocumentId,
        )
        expect(healthReminderCountBeforeLink).toBe(0)

        await linkUserToAccount(
          poolHandle.pool,
          tenantId,
          company.personas.owner.id,
          syntheticAccountId,
        )

        const cronUrl = `${baseURL}/api/cron/staff-document-expiry`
        const cronNoAuth = await apiJson(page, 'POST', cronUrl, allowedOrigins, egressAudit)
        expect(cronNoAuth.status).toBe(401)
        const cronQuery = await apiJson(
          page,
          'POST',
          `${cronUrl}?tenantId=${tenantId}`,
          allowedOrigins,
          egressAudit,
          { headers: { Authorization: `Bearer ${cronSecret}` } },
        )
        expect(cronQuery.status).toBe(400)
        const cronBody = await apiJson(page, 'POST', cronUrl, allowedOrigins, egressAudit, {
          headers: { Authorization: `Bearer ${cronSecret}` },
          data: { refused: true },
        })
        expect(cronBody.status).toBe(400)
        const cronFirst = await apiJson(page, 'POST', cronUrl, allowedOrigins, egressAudit, {
          headers: { Authorization: `Bearer ${cronSecret}` },
        })
        expect(cronFirst.status).toBe(200)
        expect(cronFirst.json.success).toBe(true)
        const firstNotificationsCreated = asNumber(
          cronFirst.json.notificationsCreated,
          'cronFirst.notificationsCreated',
        )
        expect(firstNotificationsCreated).toBeGreaterThanOrEqual(2)
        const cronSecond = await apiJson(page, 'POST', cronUrl, allowedOrigins, egressAudit, {
          headers: { Authorization: `Bearer ${cronSecret}` },
        })
        expect(cronSecond.status).toBe(200)
        expect(cronSecond.json.success).toBe(true)
        expect(asNumber(cronSecond.json.notificationsCreated, 'cronSecond.notificationsCreated')).toBe(0)
        const secondDuplicateClaimsSkipped = asNumber(
          cronSecond.json.duplicateClaimsSkipped,
          'cronSecond.duplicateClaimsSkipped',
        )
        expect(secondDuplicateClaimsSkipped).toBeGreaterThanOrEqual(2)

        const reminderRows = await readReminderRowsForDocument(
          poolHandle.pool,
          tenantId,
          healthDocumentId,
        )
        expect(reminderRows.map((row) => row.thresholdDays)).toEqual([7, 30])
        for (const row of reminderRows) {
          expect(row.messageKey).toBe('staff.documents.expiryReminder')
          expect(row.messageParams).toEqual({ thresholdDays: String(row.thresholdDays) })
          expect(row.recipientUserId).toBe(company.personas.owner.id)
          expect(row.recipientAccountId).toBe(syntheticAccountId)
        }
        const expectedReminderNotificationIds = reminderRows.map((row) => row.notificationId)
        const rawNotifications = await readAccountNotificationRows(
          poolHandle.pool,
          syntheticAccountId,
        )
        expect(rawNotifications.length).toBe(2)
        const rawNotificationIds = rawNotifications.map((row) => row.id).sort()
        expect(rawNotificationIds).toEqual([...expectedReminderNotificationIds].sort())
        for (const row of rawNotifications) {
          expect(row.type).toBe('staff_document_expiry')
          expect(row.title).toBe('staff.documents.expiryReminder.title')
          expect(row.message).toBe('staff.documents.expiryReminder.message')
          expect(row.link).toBe(
            `/c/${slug}/login?destination=staff-documents&company=${tenantId}`,
          )
          const threshold = typeof row.metadata.thresholdDays === 'string' ? row.metadata.thresholdDays : ''
          expect(['7', '30']).toContain(threshold)
        }

        let arabicNotificationsRendered = false
        let renderedThresholds: readonly string[] = []
        const accountContext = await loginSyntheticAccountContext({
          browser,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          email: syntheticAccountEmail,
          password: company.personas.owner.password,
        })
        try {
          const notificationsResponse = await isolatedApiRequest(
            accountContext.request,
            'GET',
            `${baseURL}/api/account/notifications`,
            allowedOrigins,
            egressAudit,
          )
          expect(notificationsResponse.status()).toBe(200)
          const notificationsJson = asRecord(
            await notificationsResponse.json(),
            'account.notifications',
          )
          const notifications = asArray(
            notificationsJson.notifications,
            'account.notifications.list',
          ).map((entry) => asRecord(entry, 'account.notification'))
          const relevant = notifications.filter(
            (entry) => entry.type === 'staff_document_expiry',
          )
          expect(relevant.length).toBe(2)
          const seenThresholds: string[] = []
          for (const notification of relevant) {
            const id = asString(notification.id, 'account.notification.id')
            expect(expectedReminderNotificationIds).toContain(id)
            const metadata = asRecord(notification.metadata, 'account.notification.metadata')
            const threshold = asString(metadata.thresholdDays, 'account.notification.thresholdDays')
            seenThresholds.push(threshold)
            expect(notification.title).toBe(catalogAr.expiryReminder.title)
            expect(notification.message).toBe(
              catalogAr.expiryReminder.message.replace('{thresholdDays}', threshold),
            )
            expect(notification.link).toBe(
              `/c/${slug}/login?destination=staff-documents&company=${tenantId}`,
            )
            expect(notification.isRead).toBe(false)
          }
          renderedThresholds = [...seenThresholds].sort((a, b) => Number(a) - Number(b))
          expect(renderedThresholds).toEqual(['7', '30'])
          arabicNotificationsRendered =
            catalogAr.expiryReminder.title.trim().length > 0 &&
            catalogAr.expiryReminder.title !== catalogEn.expiryReminder.title
          expect(arabicNotificationsRendered).toBe(true)
        } finally {
          await accountContext.close()
        }

        evidence.ac13 = {
          cronNoAuthStatus: cronNoAuth.status,
          cronQueryStatus: cronQuery.status,
          cronBodyStatus: cronBody.status,
          cronFirstStatus: cronFirst.status,
          firstNotificationsCreated,
          cronSecondStatus: cronSecond.status,
          secondNotificationsCreated: 0,
          secondDuplicateClaimsSkipped,
          reminderThresholds: reminderRows.map((row) => row.thresholdDays),
          notificationRows: rawNotifications.length,
          accountLanguage: 'ar',
          arabicNotificationsRendered,
          renderedThresholds,
        }

        // ---------- AC15/AC16/AC18/AC19: fault rollback, conflict, valid replacement ----------
        const healthRowBeforeFault = await readStaffDocumentRow(
          poolHandle.pool,
          tenantId,
          seeded.multiBranchStaff.id,
          'health_certificate',
        )
        if (healthRowBeforeFault === null) throw new Error('Health certificate row was not found.')
        expect(healthRowBeforeFault.id).toBe(healthDocumentId)
        expect(healthRowBeforeFault.expiresOn).toBe(expiryFiveDays)
        expect(healthRowBeforeFault.mimeType).toBe('image/jpeg')

        const objectsBeforeFault = await mock.objects()
        const tenantObjectsBeforeFault = privateTenantObjects(objectsBeforeFault, tenantId).length

        const remindersBeforeFault = await readStaffDocumentReminderSnapshot(
          poolHandle.pool,
          tenantId,
          healthDocumentId,
        )
        const notificationsBeforeFault = await readAccountNotificationSnapshot(
          poolHandle.pool,
          syntheticAccountId,
        )
        const storageBytesBeforeFault = await readFileStorageBytes(poolHandle.pool, tenantId)
        expect(remindersBeforeFault.length).toBe(2)
        expect(notificationsBeforeFault.length).toBe(2)

        // Arm enough PUT 503 faults to exhaust the SDK retry budget.
        for (let index = 0; index < 6; index += 1) {
          await mock.armFault({ method: 'PUT', statusCode: 503 })
        }
        const faultReplacement = await uploadStaffDocumentApi(
          page.request,
          baseURL,
          seeded.multiBranchStaff.id,
          {
            documentType: 'health_certificate',
            expiresOn: expiryReplacementShort,
            file: { name: 'health.pdf', mimeType: 'application/pdf', buffer: replacementFaultPdf },
            expectedDocumentId: healthDocumentId,
            confirmReplacement: true,
          },
          allowedOrigins,
          egressAudit,
        )
        expect(faultReplacement.status).toBe(503)
        expect(faultReplacement.json.code).toBe('STORAGE_UNAVAILABLE')
        await drainRemainingPutFaults(mock)

        const remindersAfterFault = await readStaffDocumentReminderSnapshot(
          poolHandle.pool,
          tenantId,
          healthDocumentId,
        )
        const notificationsAfterFault = await readAccountNotificationSnapshot(
          poolHandle.pool,
          syntheticAccountId,
        )
        const storageBytesAfterFault = await readFileStorageBytes(poolHandle.pool, tenantId)
        const remindersPreservedAfterFault =
          remindersAfterFault.length === remindersBeforeFault.length &&
          remindersAfterFault.every((row, idx) => row === remindersBeforeFault[idx])
        const notificationsPreservedAfterFault =
          notificationsAfterFault.length === notificationsBeforeFault.length &&
          notificationsAfterFault.every((row, idx) => row === notificationsBeforeFault[idx])
        const storageBytesPreservedAfterFault = storageBytesAfterFault === storageBytesBeforeFault
        expect(
          remindersPreservedAfterFault,
          'Staff document reminders changed during failed PUT 503 replacement.',
        ).toBe(true)
        expect(
          notificationsPreservedAfterFault,
          'Account notifications changed during failed PUT 503 replacement.',
        ).toBe(true)
        expect(
          storageBytesPreservedAfterFault,
          'Tenant file storage bytes changed during failed PUT 503 replacement.',
        ).toBe(true)

        const healthRowAfterFault = await readStaffDocumentRow(
          poolHandle.pool,
          tenantId,
          seeded.multiBranchStaff.id,
          'health_certificate',
        )
        if (healthRowAfterFault === null) throw new Error('Health row disappeared after fault.')
        const oldRevisionPreservedAfterFault =
          healthRowAfterFault.id === healthDocumentId &&
          healthRowAfterFault.expiresOn === expiryFiveDays &&
          healthRowAfterFault.mimeType === 'image/jpeg' &&
          healthRowAfterFault.fileSize === healthFiveDayJpeg.length
        expect(oldRevisionPreservedAfterFault).toBe(true)
        const fileAfterFault = await apiJson(
          page,
          'GET',
          `${baseURL}/api/hr/staff-documents/${seeded.multiBranchStaff.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(fileAfterFault.status).toBe(200)
        const slotsAfterFault = asArray(fileAfterFault.json.documents, 'fault.file.documents')
        const healthSlotAfterFault = asRecord(slotsAfterFault[1], 'fault.file.health')
        expect(healthSlotAfterFault.status).toBe('expiring_soon')
        const oldHealthDownloadAfterFault = await downloadStaffDocumentViaRequest(
          page.request,
          `${baseURL}/api/hr/staff-documents/${seeded.multiBranchStaff.id}/${healthDocumentId}/download`,
          allowedOrigins,
          egressAudit,
        )
        expect(oldHealthDownloadAfterFault.status).toBe(200)
        expect(
          Buffer.compare(oldHealthDownloadAfterFault.buffer, healthFiveDayJpeg) === 0,
        ).toBe(true)
        const objectsAfterFault = await mock.objects()
        const tenantObjectsAfterFault = privateTenantObjects(objectsAfterFault, tenantId).length
        expect(tenantObjectsAfterFault).toBe(tenantObjectsBeforeFault)
        expect(
          objectsAfterFault.objects.some(
            (entry) => entry.key === healthRowBeforeFault.objectKey,
          ),
        ).toBe(true)

        // Stale expectedDocumentId -> 409 DOCUMENT_CONFLICT before storing bytes.
        const conflictReplacement = await uploadStaffDocumentApi(
          page.request,
          baseURL,
          seeded.multiBranchStaff.id,
          {
            documentType: 'health_certificate',
            expiresOn: expiryReplacementShort,
            file: { name: 'health.pdf', mimeType: 'application/pdf', buffer: replacementConflictPdf },
            expectedDocumentId: randomUUID(),
            confirmReplacement: true,
          },
          allowedOrigins,
          egressAudit,
        )
        expect(conflictReplacement.status).toBe(409)
        expect(conflictReplacement.json.code).toBe('DOCUMENT_CONFLICT')
        const objectsAfterConflict = await mock.objects()
        expect(objectsAfterConflict.count).toBe(objectsAfterFault.count)
        const healthRowAfterConflict = await readStaffDocumentRow(
          poolHandle.pool,
          tenantId,
          seeded.multiBranchStaff.id,
          'health_certificate',
        )
        expect(healthRowAfterConflict?.id).toBe(healthDocumentId)
        expect(healthRowAfterConflict?.expiresOn).toBe(expiryFiveDays)

        // Valid confirmed replacement.
        const validReplacement = await uploadStaffDocumentApi(
          page.request,
          baseURL,
          seeded.multiBranchStaff.id,
          {
            documentType: 'health_certificate',
            expiresOn: expiryReplacementLong,
            file: { name: 'health.pdf', mimeType: 'application/pdf', buffer: replacementValidPdf },
            expectedDocumentId: healthDocumentId,
            confirmReplacement: true,
          },
          allowedOrigins,
          egressAudit,
        )
        expect(validReplacement.status).toBe(200)
        expect(validReplacement.json.operation).toBe('replaced')
        expect(validReplacement.json.status).toBe('valid')
        const newHealthDoc = asRecord(validReplacement.json.document, 'replacement.document')
        const newHealthDocumentId = asString(newHealthDoc.id, 'replacement.document.id')
        expect(newHealthDocumentId).toMatch(UUID_PATTERN)
        expect(newHealthDocumentId).not.toBe(healthDocumentId)
        expect(newHealthDoc.expiresOn).toBe(expiryReplacementLong)

        const newHealthRow = await readStaffDocumentRowById(
          poolHandle.pool,
          tenantId,
          newHealthDocumentId,
        )
        if (newHealthRow === null) throw new Error('Replacement health row was not found.')
        expect(newHealthRow.objectKey).toBe(
          `private/staff-documents/${tenantId}/${newHealthDocumentId}.pdf`,
        )
        expect(newHealthRow.mimeType).toBe('application/pdf')
        expect(newHealthRow.extension).toBe('pdf')
        expect(newHealthRow.fileSize).toBe(replacementValidPdf.length)

        const departedHealthRow = await readStaffDocumentRowById(
          poolHandle.pool,
          tenantId,
          healthDocumentId,
        )
        expect(departedHealthRow).toBeNull()
        expect(await countTenantReminderRows(poolHandle.pool, tenantId, healthDocumentId)).toBe(0)
        const remainingNotificationRows = await readAccountNotificationRows(
          poolHandle.pool,
          syntheticAccountId,
        )
        const oldNotificationsStillPresent = remainingNotificationRows.some((row) =>
          expectedReminderNotificationIds.includes(row.id),
        )
        expect(oldNotificationsStillPresent).toBe(false)

        const objectsAfterReplacement = await mock.objects()
        const oldObjectStillPresent = objectsAfterReplacement.objects.some(
          (entry) => entry.key === healthRowBeforeFault.objectKey,
        )
        const newObjectEntry = objectsAfterReplacement.objects.find(
          (entry) => entry.key === newHealthRow.objectKey,
        )
        expect(oldObjectStillPresent).toBe(false)
        if (!newObjectEntry) throw new Error('Replacement object was not found in the R2 mock.')
        assertPrivateObjectShape(newObjectEntry, tenantId)
        expect(newObjectEntry.size).toBe(replacementValidPdf.length)

        const oldDownloadAfterReplacement = await downloadStaffDocumentViaRequest(
          page.request,
          `${baseURL}/api/hr/staff-documents/${seeded.multiBranchStaff.id}/${healthDocumentId}/download`,
          allowedOrigins,
          egressAudit,
        )
        expect(oldDownloadAfterReplacement.status).toBe(404)
        expect(oldDownloadAfterReplacement.json.code).toBe('DOCUMENT_NOT_FOUND')
        expect(oldDownloadAfterReplacement.headers['content-disposition'] ?? '').not.toContain(
          'attachment',
        )
        expect(Buffer.compare(oldDownloadAfterReplacement.buffer, healthFiveDayJpeg) === 0).toBe(false)
        expect(
          oldDownloadAfterReplacement.buffer.includes(Buffer.from('%PDF-', 'utf8')),
        ).toBe(false)

        const newDownload = await downloadStaffDocumentViaRequest(
          page.request,
          `${baseURL}/api/hr/staff-documents/${seeded.multiBranchStaff.id}/${newHealthDocumentId}/download`,
          allowedOrigins,
          egressAudit,
        )
        expect(newDownload.status).toBe(200)
        expect(newDownload.headers['cache-control']).toBe('private, no-store')
        expect(newDownload.headers['x-content-type-options']).toBe('nosniff')
        expect(newDownload.headers['content-disposition']).toBe(
          'attachment; filename="health-certificate.pdf"',
        )
        expect(Buffer.compare(newDownload.buffer, replacementValidPdf) === 0).toBe(true)

        evidence.renewal = {
          faultUploadStatus: faultReplacement.status,
          faultCode: faultReplacement.json.code,
          oldRevisionPreservedAfterFault,
          oldBytesStillDownloadableAfterFault: true,
          remindersPreservedAfterFault,
          notificationsPreservedAfterFault,
          storageBytesPreservedAfterFault,
          conflictUploadStatus: conflictReplacement.status,
          conflictCode: conflictReplacement.json.code,
          conflictObjectsUnchanged: objectsAfterConflict.count === objectsAfterFault.count,
          replacementStatus: validReplacement.status,
          replacementOperation: validReplacement.json.operation,
          replacementNewRevision: newHealthDocumentId !== healthDocumentId,
          oldDownloadStatus: oldDownloadAfterReplacement.status,
          oldDownloadCode: oldDownloadAfterReplacement.json.code,
          oldDownloadBytesLeaked: false,
          oldObjectAbsent: !oldObjectStillPresent,
          newObjectPresent: true,
          newObjectSizeMatches: newObjectEntry.size === replacementValidPdf.length,
          newDownloadStatus: newDownload.status,
          newBytesMatch: true,
          oldReminderRowsRemaining: 0,
          oldNotificationsRemoved: !oldNotificationsStillPresent,
        }

        // Physical object deletion -> 503 DOCUMENT_UNAVAILABLE with zero document bytes.
        const deleteObjectResult = await mock.deleteObject(PRIVATE_BUCKET, newHealthRow.objectKey)
        expect(deleteObjectResult.deleted).toBe(true)
        const objectsAfterMockDelete = await mock.objects()
        expect(
          objectsAfterMockDelete.objects.some(
            (entry) => entry.key === newHealthRow.objectKey,
          ),
        ).toBe(false)
        const unavailableDownload = await downloadStaffDocumentViaRequest(
          page.request,
          `${baseURL}/api/hr/staff-documents/${seeded.multiBranchStaff.id}/${newHealthDocumentId}/download`,
          allowedOrigins,
          egressAudit,
        )
        expect(unavailableDownload.status).toBe(503)
        expect(unavailableDownload.json.code).toBe('DOCUMENT_UNAVAILABLE')
        expect(unavailableDownload.headers['content-disposition'] ?? '').not.toContain('attachment')
        expect(unavailableDownload.buffer.includes(Buffer.from('%PDF-', 'utf8'))).toBe(false)
        expect(Buffer.compare(unavailableDownload.buffer, replacementValidPdf) === 0).toBe(false)
        expect(unavailableDownload.buffer.length).toBeLessThan(1024)

        evidence.physicalDeletion = {
          mockDeleteOk: true,
          downloadStatus: unavailableDownload.status,
          downloadCode: unavailableDownload.json.code,
          zeroDocumentBytesLeaked: true,
          objectAbsentAfterDelete: true,
        }

        // ---------- Remove retained inactive document through UI confirmation ----------
        await page.reload({ waitUntil: 'domcontentloaded' })
        await expect(staffFileRoot(page)).toBeVisible({ timeout: 30_000 })
        await page.locator('[data-testid="staff-file"] select').selectOption('all')
        const inactiveSection = await waitForStaffFileSelection(
          page,
          seeded.inactiveStaff.id,
          seeded.inactiveStaff.fullName,
        )
        await expect(
          inactiveSection.getByText(catalogAr.messages.inactiveStaff, { exact: true }).first(),
        ).toBeVisible()
        await expect(
          inactiveSection.getByRole('button', { name: catalogAr.submit, exact: true }),
        ).toHaveCount(0)
        const inactiveResidenceCard = documentCard(
          inactiveSection,
          page,
          catalogAr.types.residence_permit,
        )
        await expect(inactiveResidenceCard).toBeVisible()
        await expect(
          inactiveResidenceCard.getByText(catalogAr.statuses.valid, { exact: true }),
        ).toBeVisible()
        const removeButton = inactiveResidenceCard.getByRole('button', {
          name: catalogAr.messages.remove,
          exact: true,
        })
        await expect(removeButton).toBeVisible()
        await removeButton.click()

        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible({ timeout: 10_000 })
        await expect(
          dialog.getByText(catalogAr.messages.removeTitle, { exact: true }),
        ).toBeVisible()
        const dialogDescription = dialog.getByText(catalogAr.messages.removeQuestion, {
          exact: true,
        })
        await expect(dialogDescription).toBeVisible()
        const dialogQuestion = (await dialogDescription.textContent())?.trim() ?? ''
        expect(dialogQuestion).toBe(catalogAr.messages.removeQuestion)
        expect(dialogQuestion).not.toContain('ملف الشركة')
        expect(dialogQuestion.toLowerCase()).not.toContain('company file')
        expect(dialogQuestion).not.toBe(catalogAr.messages.replaceQuestion)
        expect(
          dialog.getByRole('button', { name: catalogAr.messages.cancel, exact: true }),
        ).toBeVisible()

        const storageBeforeRemoval = await readFileStorageBytes(poolHandle.pool, tenantId)
        const deleteResponsePromise = page.waitForResponse((response) => {
          try {
            const url = new URL(response.url())
            return (
              url.pathname ===
                `/api/hr/staff-documents/${seeded.inactiveStaff.id}/${retainedDocId}` &&
              response.request().method() === 'DELETE'
            )
          } catch {
            return false
          }
        })
        const reloadAfterRemovePromise = page.waitForResponse((response) => {
          try {
            const url = new URL(response.url())
            return (
              url.pathname === `/api/hr/staff-documents/${seeded.inactiveStaff.id}` &&
              response.request().method() === 'GET'
            )
          } catch {
            return false
          }
        })
        await dialog
          .getByRole('button', { name: catalogAr.messages.confirm, exact: true })
          .click()
        const deleteResponse = await deleteResponsePromise
        expect(deleteResponse.status()).toBe(204)
        const reloadAfterRemove = await reloadAfterRemovePromise
        expect(reloadAfterRemove.status()).toBe(200)
        await expect(
          inactiveResidenceCard.getByText(catalogAr.statuses.missing, { exact: true }),
        ).toBeVisible({ timeout: 15_000 })
        await expect(dialog).toBeHidden({ timeout: 10_000 }).catch(() => undefined)

        const storageAfterRemoval = await readFileStorageBytes(poolHandle.pool, tenantId)
        const removedBytes = retainedRow.fileSize
        expect(storageAfterRemoval).toBe(storageBeforeRemoval - removedBytes)
        expect(
          await countStaffDocumentsForUser(poolHandle.pool, tenantId, seeded.inactiveStaff.id),
        ).toBe(0)
        const objectsAfterRemoval = await mock.objects()
        const retainedObjectStillPresent = objectsAfterRemoval.objects.some(
          (entry) => entry.key === retainedRow.objectKey,
        )
        expect(retainedObjectStillPresent).toBe(false)

        evidence.removal = {
          dialogQuestionMatchesCatalog: dialogQuestion === catalogAr.messages.removeQuestion,
          dialogContainsAmbiguousCompanyFile: dialogQuestion.includes('ملف الشركة'),
          dialogDistinctFromReplaceQuestion:
            dialogQuestion !== catalogAr.messages.replaceQuestion,
          deleteStatus: deleteResponse.status(),
          slotStatusAfterRemoval: 'missing',
          objectAbsentAfterRemoval: !retainedObjectStillPresent,
          dbRowsAfterRemoval: 0,
          storageUsageReconciled: storageAfterRemoval === storageBeforeRemoval - removedBytes,
          removedBytes,
        }

        const genericFileCountsAfter = await countGenericFileRows(poolHandle.pool, tenantId)
        expect(genericFileCountsAfter.files).toBe(0)
        expect(genericFileCountsAfter.fileVersions).toBe(0)
      },
    })

    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)

    const evidencePath = testInfo.outputPath('salon-t096-413-functional-evidence.json')
    mkdirSync(dirname(evidencePath), { recursive: true })
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8')
  } finally {
    try {
      if (dataset !== null) {
        await teardownSalonClosureDataset(poolHandle, dataset)
      }
    } finally {
      try {
        if (accountId !== null) {
          await cleanupSyntheticAccount(poolHandle.pool, accountId)
        }
      } finally {
        await poolHandle.end()
      }
    }
  }
})

// ============================================================================
// Test 2 — T096 (4.13 AC23): responsive LTR 390/820 & 1024px ar/en layout
// ============================================================================

test('T096 (4.13 AC23): Responsive LTR 390/820 & 1024px ar/en layout + >=44px touch targets', async ({
  browser,
  closureBoundary,
  egressAudit,
}, testInfo) => {
  test.setTimeout(300_000)
  const baselineSha = resolveBaselineSha()
  expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
  const layout = closureLayout('ar-1440')
  await createR2MockClient(closureBoundary.allowedOrigins, egressAudit)
  const runtime = assertClosureRuntimeReady(process.env)
  const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
  let dataset: SalonClosureDataset | null = null

  try {
    dataset = await seedSalonClosureDataset(poolHandle, layout)
    const company = dataset.companyA
    const tenantId = company.id
    const slug = company.slug
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const catalogAr = readStaffCatalog('ar')
    const catalogEn = readStaffCatalog('en')

    const ownerLogin = makeLoginPersona({
      id: company.personas.owner.id,
      email: company.personas.owner.email,
      fullName: company.personas.owner.fullName,
      role: company.personas.owner.role,
      accessMode: company.personas.owner.accessMode,
      branchId: company.personas.owner.branchId,
      password: company.personas.owner.password,
    })

    const targetStaff = company.personas.self
    const expiryDate = civilDateInTz(TIMEZONE_KUWAIT, 20)
    const populatedPdf = syntheticPdf('responsive-populated-card')
    let populatedDocumentId = ''

    // Upload one valid synthetic PDF (residence permit) so populated cards render.
    await withActorPage({
      browser,
      baseURL,
      allowedOrigins,
      audit: egressAudit,
      tenantSlug: slug,
      tenantId,
      actor: ownerLogin,
      locale: 'en',
      viewport: { width: 1440, height: 900 },
      run: async (page) => {
        const upload = await uploadStaffDocumentApi(
          page.request,
          baseURL,
          targetStaff.id,
          {
            documentType: 'residence_permit',
            expiresOn: expiryDate,
            file: { name: 'permit.pdf', mimeType: 'application/pdf', buffer: populatedPdf },
          },
          allowedOrigins,
          egressAudit,
        )
        expect(upload.status).toBe(201)
        const uploadedDocument = asRecord(upload.json.document, 'responsive.uploadedDocument')
        populatedDocumentId = asString(uploadedDocument.id, 'responsive.uploadedDocument.id')
        expect(uploadedDocument.expiresOn).toBe(expiryDate)
      },
    })

    const row = await readStaffDocumentRow(
      poolHandle.pool,
      tenantId,
      targetStaff.id,
      'residence_permit',
    )
    if (row === null) throw new Error('Responsive populated document row was not found.')
    expect(row.id).toBe(populatedDocumentId)

    const records: ViewportMeasurementRecord[] = []
    let dialogTouchTargetsCheckedCount = 0
    const keys = ['en-390', 'en-820', 'ar-390', 'ar-820', 'en-1024', 'ar-1024'] as const

    for (const key of keys) {
      const auditLayout = closureLayout(key)
      const catalog = auditLayout.locale === 'ar' ? catalogAr : catalogEn
      await withActorPage({
        browser,
        baseURL,
        allowedOrigins,
        audit: egressAudit,
        tenantSlug: slug,
        tenantId,
        actor: ownerLogin,
        locale: auditLayout.locale,
        viewport: { width: auditLayout.width, height: auditLayout.height },
        run: async (page) => {
          await page.goto(`${baseURL}/c/${slug}/hr/staff-documents`, {
            waitUntil: 'domcontentloaded',
          })
          const section = await waitForStaffFileSelection(
            page,
            targetStaff.id,
            targetStaff.fullName,
          )
          const card = documentCard(section, page, catalog.types.residence_permit)
          await expect(card).toBeVisible({ timeout: 30_000 })
          await expect(
            card.getByRole('button', { name: catalog.download, exact: true }),
          ).toBeVisible()
          await expect(
            card.getByRole('button', { name: catalog.messages.remove, exact: true }),
          ).toBeVisible()
          await expect(
            card.getByRole('button', { name: catalog.replace, exact: true }),
          ).toBeVisible()
          await expect(
            card.getByText(catalog.statuses.expiring_soon, { exact: true }),
          ).toBeVisible()

          const record = await auditSalonViewportSurface(page, {
            station: 'salon-4.13',
            screen: 'staff-file',
            role: 'owner',
            layout: auditLayout,
            touchPolicy: 'constitution-v',
            currency: 'KWD',
            rootSelector: '[data-testid="staff-file"]',
            noMonetaryValuesOnScreen: true,
            dateSelectors: ['[data-testid="staff-file"] article dl dd:not(:last-child)'],
            expectedDates: [expiryDate],
            minExpectedControls: 4,
            keyboard: { maxTabs: 14, minExpectedTabStops: 2 },
            timeZone: TIMEZONE_KUWAIT,
          })
          records.push(record)
          expect(
            record.status,
            JSON.stringify({
              layout: key,
              rtl: record.rtl.reason,
              overflow: record.overflow.reason,
              touchTargets: record.touchTargets.reason,
              keyboard: record.keyboard.reason,
              formatting: record.formatting.reason,
            }),
          ).toBe('passed')
          expect(record.rtl.passed).toBe(true)
          expect(record.overflow.passed).toBe(true)
          expect(record.touchTargets.passed).toBe(true)
          expect(record.formatting.passed).toBe(true)
          expect(record.keyboard.passed).toBe(true)
          if (auditLayout.width < 1024) {
            expect(record.touchTargets.enforced).toBe(true)
            expect(record.touchTargets.minPx).toBe(44)

            await card
              .getByRole('button', { name: catalog.messages.remove, exact: true })
              .click()
            const dialog = page.getByRole('dialog')
            await expect(dialog).toBeVisible({ timeout: 10_000 })
            const confirmButton = dialog.getByRole('button', {
              name: catalog.messages.confirm,
              exact: true,
            })
            const cancelButton = dialog.getByRole('button', {
              name: catalog.messages.cancel,
              exact: true,
            })
            await expect(confirmButton).toBeVisible()
            await expect(cancelButton).toBeVisible()
            const confirmBox = await confirmButton.boundingBox()
            const cancelBox = await cancelButton.boundingBox()
            expect(
              confirmBox,
              `${key} dialog confirm button bounding box should be measurable`,
            ).not.toBeNull()
            expect(
              cancelBox,
              `${key} dialog cancel button bounding box should be measurable`,
            ).not.toBeNull()
            if (confirmBox === null || cancelBox === null) {
              throw new Error(`${key} dialog button bounding box was not measurable.`)
            }
            expect(
              confirmBox.width,
              `${key} dialog confirm button width must be at least 44px`,
            ).toBeGreaterThanOrEqual(44)
            expect(
              confirmBox.height,
              `${key} dialog confirm button height must be at least 44px`,
            ).toBeGreaterThanOrEqual(44)
            expect(
              cancelBox.width,
              `${key} dialog cancel button width must be at least 44px`,
            ).toBeGreaterThanOrEqual(44)
            expect(
              cancelBox.height,
              `${key} dialog cancel button height must be at least 44px`,
            ).toBeGreaterThanOrEqual(44)
            await cancelButton.click()
            await expect(dialog).toBeHidden({ timeout: 10_000 })
            dialogTouchTargetsCheckedCount += 1
          }
        },
      })
    }

    expect(records).toHaveLength(keys.length)
    expect(records.map((record) => record.screen)).toEqual(keys.map(() => 'staff-file'))
    expect(dialogTouchTargetsCheckedCount).toBe(4)
    await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)

    const evidencePath = testInfo.outputPath('salon-t096-413-responsive-evidence.json')
    mkdirSync(dirname(evidencePath), { recursive: true })
    const responsiveEvidence = {
      baselineSha,
      viewports: records,
      generatedAt: new Date().toISOString(),
      dialogTouchTargetsCheckedCount,
      dialogTouchTargetsPassed: true,
    }
    writeSanitizedClosureEvidence(responsiveEvidence, evidencePath)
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
