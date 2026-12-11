/** @jest-environment jsdom */

/**
 * The support page shows the phone of the platform as a tel link. The config
 * module reads the environment when it is loaded, so every case loads the page
 * in a fresh module registry with its own environment.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { FunctionComponent } from 'react'
import type { AppLocale } from '@/i18n/config'

// The shared intl helper imports the full build of the testing library, and
// that build registers an automatic cleanup hook when it is loaded. The cases
// of this file clean up on their own, so the automatic cleanup stays off.
process.env.RTL_SKIP_AUTO_CLEANUP = 'true'

type ReactModule = typeof import('react')
type RtlModule = typeof import('@testing-library/react/pure')
type SupportPageComponent = typeof import('@/app/account/support/page').default
type IntlTestProviderComponent = typeof import('@/test-utils/intl').IntlTestProvider

interface LoadedSupportPage {
  React: ReactModule
  rtl: RtlModule
  SupportPage: SupportPageComponent
  IntlTestProvider: IntlTestProviderComponent
}

async function loadSupportPage(
  phone: string | undefined,
  savedPhone?: string
): Promise<LoadedSupportPage> {
  if (phone === undefined) {
    delete process.env.NEXT_PUBLIC_CONTACT_PHONE
  } else {
    process.env.NEXT_PUBLIC_CONTACT_PHONE = phone
  }

  // The page asks the public settings API for the contact details; the phone
  // the administrator saved there arrives as contactInfo.phone.
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: () =>
      Promise.resolve(savedPhone === undefined ? { contactInfo: null } : { contactInfo: { phone: savedPhone } }),
  }) as unknown as typeof fetch

  let loaded: LoadedSupportPage

  await jest.isolateModulesAsync(async () => {
    const React = await import('react')
    const rtl = await import('@testing-library/react/pure')
    // The page reads its copy from the account namespace, so the render needs
    // the intl provider with the English messages.
    const { IntlTestProvider } = await import('@/test-utils/intl')
    const { default: SupportPage } = await import('@/app/account/support/page')

    loaded = { React, rtl, SupportPage, IntlTestProvider }
  })

  activeRtl = loaded!.rtl

  return loaded!
}

// The pure build of the testing library does not clean up on its own, and the
// renders of one case would otherwise stay on the page of the next one.
let activeRtl: RtlModule | undefined

afterEach(() => {
  activeRtl?.cleanup()
  activeRtl = undefined
})

function renderSupportPage(loaded: LoadedSupportPage): void {
  const { React, rtl, SupportPage, IntlTestProvider } = loaded

  // The shared provider types its children as required, so the element takes
  // them as arguments.
  const Provider = IntlTestProvider as unknown as FunctionComponent<{ locale?: AppLocale }>

  rtl.render(
    React.createElement(
      Provider,
      { locale: 'en' },
      React.createElement(SupportPage, {})
    )
  )
}

async function settle(rtl: RtlModule): Promise<void> {
  // The phone of the administrator arrives over the settings API, so the
  // promise chain of the page has to run before the row is read.
  await rtl.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('the contact phone of the account support page', () => {
  const originalPhone = process.env.NEXT_PUBLIC_CONTACT_PHONE

  afterEach(() => {
    if (originalPhone === undefined) {
      delete process.env.NEXT_PUBLIC_CONTACT_PHONE
    } else {
      process.env.NEXT_PUBLIC_CONTACT_PHONE = originalPhone
    }
  })

  it('shows no phone row when the environment holds no phone', async () => {
    const loaded = await loadSupportPage(undefined)

    renderSupportPage(loaded)

    expect(loaded.rtl.screen.queryByText('Phone Support')).toBeNull()
    expect(document.body.querySelector('a[href^="tel:"]')).toBeNull()
  })

  it('shows the configured phone as a tel link', async () => {
    const loaded = await loadSupportPage('+965 5000 0000')

    renderSupportPage(loaded)

    expect(loaded.rtl.screen.getByText('Phone Support')).toBeInTheDocument()

    const link = document.body.querySelector('a[href^="tel:"]')
    expect(link).not.toBeNull()
    // A dialler cannot read the separators, so the href keeps the digits only.
    expect(link?.getAttribute('href')).toBe('tel:+96550000000')
    expect(link?.textContent).toContain('+965 5000 0000')
  })

  it('keeps the environment phone even when the administrator saved another one', async () => {
    const loaded = await loadSupportPage('+965 5000 0000', '+965 1111 2222')

    renderSupportPage(loaded)
    await settle(loaded.rtl)

    const link = document.body.querySelector('a[href^="tel:"]')
    expect(link?.getAttribute('href')).toBe('tel:+96550000000')
    expect(link?.textContent).toContain('+965 5000 0000')
    expect(link?.textContent).not.toContain('+965 1111 2222')
  })

  it('falls back to the phone the administrator saved when the environment holds none', async () => {
    const loaded = await loadSupportPage(undefined, '+965 1111 2222')

    renderSupportPage(loaded)
    await settle(loaded.rtl)

    const link = document.body.querySelector('a[href^="tel:"]')
    expect(loaded.rtl.screen.getByText('Phone Support')).toBeInTheDocument()

    expect(link).not.toBeNull()
    expect(link?.getAttribute('href')).toBe('tel:+96511112222')
    expect(link?.textContent).toContain('+965 1111 2222')
  })

  it('shows no phone row when neither the environment nor the administrator saved one', async () => {
    const loaded = await loadSupportPage(undefined, '')

    renderSupportPage(loaded)
    await settle(loaded.rtl)

    expect(loaded.rtl.screen.queryByText('Phone Support')).toBeNull()
    expect(document.body.querySelector('a[href^="tel:"]')).toBeNull()
  })
})

describe('the phone number of the platform', () => {
  const repoRoot = process.cwd()

  function readSource(relativePath: string): string {
    return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8')
  }

  const SOURCES = [
    'src/lib/config/contact.ts',
    'src/components/modals/ContactModal.tsx',
    'src/app/account/support/page.tsx',
  ]

  it.each(SOURCES)('%s holds no Sri Lankan phone number', (relativePath) => {
    const source = readSource(relativePath)

    expect(source).not.toContain('+94')
    expect(source).not.toContain('94778407616')
    expect(source).not.toContain('77 840 7616')
  })
})
