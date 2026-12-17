/**
 * Every super admin page checks the admin session itself, before it renders anything.
 * The protected layout also checks, but it is not rendered again on a client-side
 * navigation, so a page that relied on it alone would render for an expired session.
 */
import { readdirSync, statSync } from 'fs'
import { join, relative, sep } from 'path'
import type { ReactElement } from 'react'

const LOGIN_PATH = '/sys-control/login'
const SYS_CONTROL_DIR = join(process.cwd(), 'src', 'app', 'sys-control')
const PROTECTED_DIR = join(SYS_CONTROL_DIR, '(protected)')

/** The only admin pages a visitor may open without a session. */
const PUBLIC_PAGES = ['(auth)/login']

class RedirectSignal extends Error {
  constructor(readonly path: string) {
    super(`redirect:${path}`)
  }
}

const mockValidateAdminSession = jest.fn()
const mockRedirect = jest.fn((path: string) => {
  // The real redirect() throws, so nothing after it runs.
  throw new RedirectSignal(path)
})
const mockDbTouched = jest.fn()

jest.mock('next-intl/server', () => ({
  getLocale: jest.fn(async () => 'en'),
  getTranslations: jest.fn(async () => (key: string) => key),
}))

jest.mock('@/i18n/formatting-clock', () => ({ getRequestClock: async () => new Date('2026-12-18T00:00:00Z') }))

jest.mock('next/navigation', () => ({
  redirect: (path: string) => mockRedirect(path),
}))

jest.mock('@/lib/admin/session', () => ({
  validateAdminSession: () => mockValidateAdminSession(),
}))

jest.mock('@/lib/admin', () => ({
  validateAdminSession: () => mockValidateAdminSession(),
}))

// Any database access by a page counts as "the page started rendering".
jest.mock('@/lib/db', () => {
  const reached = (name: string) => {
    mockDbTouched(name)
    throw new Error(`${name} reached`)
  }
  const db = new Proxy({}, { get: (_target, prop) => reached(`db.${String(prop)}`) })
  // Every export of the module, so no entry point to the database goes unnoticed.
  return new Proxy(
    { __esModule: true, db },
    {
      get: (target, prop) =>
        prop in target ? target[prop as keyof typeof target] : () => reached(String(prop)),
    },
  )
})

jest.mock('@/lib/admin/companies', () => ({
  listAdminCompanies: () => {
    mockDbTouched('listAdminCompanies')
    return Promise.resolve([])
  },
}))

function clientStub(name: string) {
  const Stub = () => null
  Stub.displayName = name
  return { __esModule: true, default: Stub }
}

jest.mock('../(protected)/audit-logs/AuditLogsClient', () => clientStub('AuditLogsClient'))
jest.mock('../(protected)/error-logs/ErrorLogsClient', () => clientStub('ErrorLogsClient'))
jest.mock('../(protected)/messages/MessagesClient', () => clientStub('MessagesClient'))
jest.mock('../(protected)/messages/[conversationId]/ConversationClient', () => clientStub('ConversationClient'))
jest.mock('../(protected)/notifications/NotificationsClient', () => clientStub('NotificationsClient'))
jest.mock('../(protected)/plan/PlanClient', () => clientStub('PlanClient'))
jest.mock('../(protected)/payments/PaymentsClient', () => clientStub('PaymentsClient'))
jest.mock('../(protected)/send-email/SendEmailClient', () => clientStub('SendEmailClient'))
jest.mock('../(protected)/settings/SettingsClient', () => clientStub('SettingsClient'))
jest.mock('../(protected)/subscriptions/SubscriptionsClient', () => clientStub('SubscriptionsClient'))
jest.mock('../(protected)/users/UsersClient', () => clientStub('UsersClient'))

type PageModule = { default: () => Promise<ReactElement>; dynamic?: string; revalidate?: unknown }

/** Pages that only wrap a client component: route -> the component they must render. */
const CLIENT_PAGES: Record<string, string> = {
  'audit-logs': 'AuditLogsClient',
  'error-logs': 'ErrorLogsClient',
  messages: 'MessagesClient',
  'messages/[conversationId]': 'ConversationClient',
  notifications: 'NotificationsClient',
  payments: 'PaymentsClient',
  plan: 'PlanClient',
  'send-email': 'SendEmailClient',
  settings: 'SettingsClient',
  subscriptions: 'SubscriptionsClient',
  users: 'UsersClient',
}

/** Pages that query on the server themselves. */
const SERVER_PAGES = ['', 'companies']

function findPageRoutes(dir: string, root: string = dir): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) return findPageRoutes(full, root)
    // Every extension Next.js accepts for a page file, so a page.ts or page.jsx cannot slip past.
    if (!/^page\.(tsx|ts|jsx|js)$/.test(entry)) return []
    return [relative(root, dir).split(sep).join('/')]
  })
}

function loadPage(route: string): PageModule {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- the route is a runtime value
  return require(`../(protected)/${route ? `${route}/` : ''}page`) as PageModule
}

const ALL_ROUTES = [...SERVER_PAGES, ...Object.keys(CLIENT_PAGES)].sort()

beforeEach(() => {
  mockValidateAdminSession.mockReset()
  mockRedirect.mockClear()
  mockDbTouched.mockClear()
})

describe('super admin page guards', () => {
  it('covers every page under sys-control/(protected)', () => {
    expect(findPageRoutes(PROTECTED_DIR).sort()).toEqual(ALL_ROUTES)
  })

  it('has no admin page outside (protected) except the login page', () => {
    // (protected) is a route group: a page beside it would be served with no layout check at all.
    const outside = findPageRoutes(SYS_CONTROL_DIR).filter((route) => !route.startsWith('(protected)'))

    expect(outside.sort()).toEqual(PUBLIC_PAGES)
  })

  it.each(ALL_ROUTES)('"/%s" is rendered on every request, never cached', (route) => {
    const page = loadPage(route)

    expect(page.dynamic).toBe('force-dynamic')
    expect(page.revalidate).toBeUndefined()
  })

  it.each(ALL_ROUTES)('"/%s" redirects to the login page and renders nothing without a session', async (route) => {
    mockValidateAdminSession.mockResolvedValue(null)

    await expect(loadPage(route).default()).rejects.toMatchObject({ path: LOGIN_PATH })

    expect(mockRedirect).toHaveBeenCalledTimes(1)
    expect(mockRedirect).toHaveBeenCalledWith(LOGIN_PATH)
    expect(mockDbTouched).not.toHaveBeenCalled()
  })

  it.each(Object.entries(CLIENT_PAGES))('"/%s" renders %s for a valid session', async (route, clientName) => {
    mockValidateAdminSession.mockResolvedValue({ id: 'session-1', superAdminId: 'admin-1' })

    const element = await loadPage(route).default()

    expect(mockRedirect).not.toHaveBeenCalled()
    expect((element.type as { displayName?: string }).displayName).toBe(clientName)
  })

  it.each(SERVER_PAGES)('"/%s" goes on to its own queries for a valid session', async (route) => {
    mockValidateAdminSession.mockResolvedValue({ id: 'session-1', superAdminId: 'admin-1' })

    // The dashboard swallows query errors (safeQuery) and warns; companies resolves an empty list.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await loadPage(route).default()
    } finally {
      warn.mockRestore()
    }

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(mockDbTouched).toHaveBeenCalled()
  })
})
