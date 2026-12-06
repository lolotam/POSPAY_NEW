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

async function loadSupportPage(phone: string | undefined): Promise<LoadedSupportPage> {
  if (phone === undefined) {
    delete process.env.NEXT_PUBLIC_CONTACT_PHONE
  } else {
    process.env.NEXT_PUBLIC_CONTACT_PHONE = phone
  }

  let loaded: LoadedSupportPage

  await jest.isolateModulesAsync(async () => {
    const React = await import('react')
    const rtl = await import('@testing-library/react/pure')
    const { default: SupportPage } = await import('@/app/account/support/page')

    loaded = { React, rtl, SupportPage }
  })

  return loaded!
}

describe('the contact phone of the account support page', () => {
  const originalPhone = process.env.NEXT_PUBLIC_CONTACT_PHONE

  beforeEach(() => {
    // The page asks the public settings API for the contact details; the phone
    // under test comes from the config, so the API answers without one.
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ contactInfo: null }),
    }) as unknown as typeof fetch
  })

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
