import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
import { E2E_BASE_URL, loadUIState, loginViaAPI, setLocaleCookie } from './ui-helpers'

export type Locale = 'ar' | 'en'
type Business = keyof ReturnType<typeof loadUIState>['companies']

export interface ScreenFixture {
  business: Business
  path: string
  ready: string
  touchTargets: string
  tables: Array<{ selector: string; columns: number; rowText: string; scrollOnPhone: boolean }>
  setup?: Array<
    | { action: 'click'; selector: string }
    | { action: 'fill' | 'select'; selector: string; value: string }
  >
  dialog?: { trigger: string; ready: string }
}

export interface ChannelFixture {
  business: Business
  saleId: string
  invoiceNo: string
  itemName: string
  total: string
  createdAt: string
}

interface FormattingFixtures {
  screens: Record<string, ScreenFixture>
  channel: ChannelFixture
}

export function loadFormattingFixtures(): FormattingFixtures {
  const origin = new URL(E2E_BASE_URL)
  expect(['localhost', '127.0.0.1', '[::1]'], 'Use a loopback server backed by a throwaway database').toContain(origin.hostname)
  const file = process.env.FORMATTING_E2E_FIXTURES
  if (!file) throw new Error('Set FORMATTING_E2E_FIXTURES to the isolated formatting fixture manifest')
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as FormattingFixtures
  if (!manifest?.screens || !manifest.channel) {
    throw new Error('The formatting fixture manifest needs screens and channel entries')
  }
  const channel = manifest.channel
  if (channel.business !== 'retail' || !channel.saleId || !channel.invoiceNo || !channel.itemName?.trim() ||
    channel.total !== '1234.567' || !Number.isFinite(Date.parse(channel.createdAt))) {
    throw new Error('The channel fixture needs the retail KWD return with header total 1234.567 and its API timestamp')
  }
  for (const [name, screen] of Object.entries(manifest.screens)) {
    if (!screen?.business || !screen.path || !screen.ready || !screen.touchTargets || !Array.isArray(screen.tables)) {
      throw new Error(`Incomplete screen fixture for ${name}`)
    }
    for (const table of screen.tables) {
      if (!table?.selector || !Number.isInteger(table.columns) || table.columns < 1 ||
        !table.rowText?.trim() || typeof table.scrollOnPhone !== 'boolean') {
        throw new Error(`Incomplete table fixture for ${name}`)
      }
    }
  }
  return manifest
}

export async function signIn(page: Page, business: Business, locale: Locale): Promise<string> {
  const company = loadUIState().companies[business]
  if (!company?.slug || !company.email || !company.password) {
    throw new Error(`Provision the ${business} company in the isolated .ui-test-state.json`)
  }
  await setLocaleCookie(page.context(), locale)
  await loginViaAPI(page.request, company.email, company.password, company.slug)
  return company.slug
}

export async function openFixture(page: Page, path: string, slug: string, locale: Locale) {
  const pathname = path.replaceAll('{slug}', encodeURIComponent(slug))
  expect(pathname, 'Fixture must address a local page').toMatch(/^\/(?!\/)/)
  const target = new URL(pathname, E2E_BASE_URL)
  expect(target.origin).toBe(new URL(E2E_BASE_URL).origin)
  const response = await page.goto(target.href)
  expect(response?.ok(), `Unable to open fixture ${target.pathname}`).toBe(true)
  expect(new URL(page.url()).pathname, 'Unexpected redirect from fixture').toBe(target.pathname)
  await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}(?:-|$)`))
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr')
}
