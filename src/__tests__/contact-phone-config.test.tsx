/** @jest-environment jsdom */

/**
 * The support page shows the phone of the platform as a tel link. The config
 * module reads the environment when it is loaded, so every case loads the page
 * in a fresh module registry with its own environment.
 */

import fs from 'node:fs'
import path from 'node:path'

type ReactModule = typeof import('react')
type RtlModule = typeof import('@testing-library/react/pure')
type SupportPageComponent = typeof import('@/app/account/support/page').default

interface LoadedSupportPage {
  React: ReactModule
  rtl: RtlModule
  SupportPage: SupportPageComponent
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
    const { default: SupportPage } = await import('@/app/account/support/page')

    loaded = { React, rtl, SupportPage }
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
    const { React, rtl, SupportPage } = await loadSupportPage(undefined)

    rtl.render(React.createElement(SupportPage, {}))

    expect(rtl.screen.queryByText('Phone Support')).toBeNull()
    expect(document.body.querySelector('a[href^="tel:"]')).toBeNull()
  })

  it('shows the configured phone as a tel link', async () => {
    const { React, rtl, SupportPage } = await loadSupportPage('+965 5000 0000')

    rtl.render(React.createElement(SupportPage, {}))

    expect(rtl.screen.getByText('Phone Support')).toBeInTheDocument()

    const link = document.body.querySelector('a[href^="tel:"]')
    expect(link).not.toBeNull()
    // A dialler cannot read the separators, so the href keeps the digits only.
    expect(link?.getAttribute('href')).toBe('tel:+96550000000')
    expect(link?.textContent).toContain('+965 5000 0000')
  })

  it('keeps the environment phone even when the administrator saved another one', async () => {
    const { React, rtl, SupportPage } = await loadSupportPage('+965 5000 0000', '+965 1111 2222')

    rtl.render(React.createElement(SupportPage, {}))
    await settle(rtl)

    const link = document.body.querySelector('a[href^="tel:"]')
    expect(link?.getAttribute('href')).toBe('tel:+96550000000')
    expect(link?.textContent).toContain('+965 5000 0000')
    expect(link?.textContent).not.toContain('+965 1111 2222')
  })

  it('falls back to the phone the administrator saved when the environment holds none', async () => {
    const { React, rtl, SupportPage } = await loadSupportPage(undefined, '+965 1111 2222')

    rtl.render(React.createElement(SupportPage, {}))
    await settle(rtl)

    expect(rtl.screen.getByText('Phone Support')).toBeInTheDocument()

    const link = document.body.querySelector('a[href^="tel:"]')
    expect(link).not.toBeNull()
    expect(link?.getAttribute('href')).toBe('tel:+96511112222')
    expect(link?.textContent).toContain('+965 1111 2222')
  })

  it('shows no phone row when neither the environment nor the administrator saved one', async () => {
    const { React, rtl, SupportPage } = await loadSupportPage(undefined, '')

    rtl.render(React.createElement(SupportPage, {}))
    await settle(rtl)

    expect(rtl.screen.queryByText('Phone Support')).toBeNull()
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
