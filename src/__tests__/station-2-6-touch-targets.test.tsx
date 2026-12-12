/**
 * The hit area of the controls of the screens of station 2.6.
 *
 * The design system asks every control the user can touch to be at least
 * 44px tall below 1280px, and an icon-only control to be at least 44px wide
 * as well. The control keeps the look it has; only the area the finger lands
 * on grows, so the class of the control carries the rule.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next-auth/react', () => ({
  signIn: jest.fn(),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next/image', () => ({
  __esModule: true,
  default: () => null,
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
  ToastContainer: () => null,
  useToastStore: jest.fn(),
}))

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

import { StepCountry } from '@/app/(auth)/register/_components/StepCountry'
import LoginClient from '@/app/(auth)/login/LoginClient'
import { SmsSettingsForm } from '@/components/notifications/SmsSettingsForm'
import { TemplateEditor } from '@/components/notifications/TemplateEditor'
import { SendMessageModal } from '@/components/notifications/SendMessageModal'
import { ExportDialog } from '@/components/import-export/ExportDialog'

/** The rule: the height of the control, and the width of an icon-only one. */
const TOUCH_HEIGHT = /(^|\s)(min-h-\[44px\]|size-\[44px\])(\s|$)/
const TOUCH_WIDTH = /(^|\s)(min-w-\[44px\]|size-\[44px\])(\s|$)/

/** The rule of the project: the control is 44px below 1280px and free above. */
const TOUCH_UNTIL_DESKTOP = /(^|\s)xl:(min-h-0|size-5)(\s|$)/

function classesOf(element: Element): string[] {
  return element.className.split(/\s+/).filter(Boolean)
}

/** A control the finger lands on: the rule is in the class of the control. */
function expectTouchTarget(element: Element | null, iconOnly = false) {
  expect(element).not.toBeNull()
  const classes = classesOf(element as Element)
  expect({ classes, height: TOUCH_HEIGHT.test(classes.join(' ')) }).toEqual({
    classes,
    height: true,
  })
  expect(TOUCH_UNTIL_DESKTOP.test(classes.join(' '))).toBe(true)
  if (iconOnly) {
    expect(TOUCH_WIDTH.test(classes.join(' '))).toBe(true)
  }
}

describe('the hit area of the controls of station 2.6', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/account-auth/session')) {
        return { ok: true, status: 200, json: async () => ({ user: null }) } as Response
      }
      if (url.includes('/api/sms-settings')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            isEnabled: true,
            genericApiUrl: 'https://sms.example.test/send',
            genericMethod: 'POST',
            genericMessageParam: 'msg',
            genericRecipientParam: 'phone',
            genericStaticParams: [],
            dailyLimit: 250,
            monthlyLimit: 5000,
          }),
        } as Response
      }
      if (url.includes('/api/notification-templates')) {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      if (url.includes('/api/export')) {
        return { ok: true, status: 200, json: async () => ({ count: 3, totalCount: 3 }) } as Response
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('gives the country step of the register a hit area to every control', async () => {
    renderWithIntl(
      <StepCountry
        country="KW"
        tosAccepted={false}
        onCountryChange={jest.fn()}
        onTosChange={jest.fn()}
        onNext={jest.fn()}
      />,
    )

    expectTouchTarget(await screen.findByRole('combobox', { name: 'Country' }))
    expectTouchTarget(document.getElementById('tos-checkbox'))
    expectTouchTarget(screen.getByRole('button', { name: 'Terms of Service' }))
    expectTouchTarget(screen.getByRole('button', { name: 'Privacy Policy' }))
    expectTouchTarget(screen.getByRole('button', { name: 'Continue' }))
  })

  it('gives the login a hit area to every control', async () => {
    renderWithIntl(<LoginClient />, { locale: 'en' })

    const email = await screen.findByLabelText('Email Address')
    expectTouchTarget(email)
    expectTouchTarget(screen.getByLabelText('Password'))
    expectTouchTarget(screen.getByRole('button', { name: 'Show password' }), true)
    expectTouchTarget(screen.getByRole('button', { name: 'Sign In' }))
    expectTouchTarget(screen.getByRole('link', { name: 'Create account' }))
  })

  it('gives the settings of the messages a hit area to the switch and to the box of the method', async () => {
    renderWithIntl(<SmsSettingsForm />, { locale: 'en' })

    await screen.findByDisplayValue('https://sms.example.test/send')

    const usePost = screen.getByRole('checkbox', { name: 'Use POST' })
    expectTouchTarget(usePost)
    // The switch of the screen is the field itself, and it covers the switch.
    const enable = document.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(enable.className).toContain('opacity-0')
    expect(enable.className).toContain('inset-0')
  })

  it('gives the editor of a template a hit area to every box', async () => {
    renderWithIntl(
      <TemplateEditor isOpen onClose={jest.fn()} onSave={jest.fn()} />,
      { locale: 'en' },
    )

    expectTouchTarget(await screen.findByRole('checkbox', { name: 'Auto-send on trigger event' }))
    expectTouchTarget(screen.getByRole('checkbox', { name: 'Template is active' }))
  })

  it('gives the modal of the message a hit area to its box', async () => {
    renderWithIntl(<SendMessageModal isOpen onClose={jest.fn()} />, { locale: 'en' })

    expectTouchTarget(await screen.findByRole('checkbox', { name: 'Use template' }))
  })

  it('gives every column of the export a hit area to its box', async () => {
    renderWithIntl(<ExportDialog isOpen onClose={jest.fn()} entity="items" />, { locale: 'en' })

    const boxes = await screen.findAllByRole('checkbox')
    expect(boxes.length).toBeGreaterThan(0)
    for (const box of boxes) expectTouchTarget(box)
  })
})
