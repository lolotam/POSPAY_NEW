/** @jest-environment jsdom */

/**
 * The contact modal shows the phone and the WhatsApp link of the platform.
 * The config module reads the environment when it is loaded, so every case
 * loads the modal in a fresh module registry with its own environment.
 */

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}))

type ReactModule = typeof import('react')
type RtlModule = typeof import('@testing-library/react/pure')
type ContactModalComponent = typeof import('@/components/modals/ContactModal').ContactModal

interface LoadedModal {
  React: ReactModule
  rtl: RtlModule
  ContactModal: ContactModalComponent
}

async function loadContactModal(phone: string | undefined): Promise<LoadedModal> {
  if (phone === undefined) {
    delete process.env.NEXT_PUBLIC_CONTACT_PHONE
  } else {
    process.env.NEXT_PUBLIC_CONTACT_PHONE = phone
  }

  let loaded: LoadedModal

  await jest.isolateModulesAsync(async () => {
    const React = await import('react')
    const rtl = await import('@testing-library/react/pure')
    const { ContactModal } = await import('@/components/modals/ContactModal')

    loaded = { React, rtl, ContactModal }
  })

  return loaded!
}

beforeAll(() => {
  // jsdom has no performance.getEntriesByType, which ui-sdk reads when it
  // prepares the dialog.
  if (!global.performance.getEntriesByType) {
    global.performance.getEntriesByType = () => []
  }
})

describe('the contact modal of the platform', () => {
  const originalPhone = process.env.NEXT_PUBLIC_CONTACT_PHONE
  let cleanup: () => void = () => {}

  afterEach(() => {
    cleanup()

    if (originalPhone === undefined) {
      delete process.env.NEXT_PUBLIC_CONTACT_PHONE
    } else {
      process.env.NEXT_PUBLIC_CONTACT_PHONE = originalPhone
    }
  })

  it('shows neither the phone nor the WhatsApp link when no phone is set', async () => {
    const { React, rtl, ContactModal } = await loadContactModal(undefined)
    cleanup = rtl.cleanup

    rtl.render(React.createElement(ContactModal, { isOpen: true, onClose: () => {} }))

    expect(rtl.screen.queryByText('contactModal.callUs')).toBeNull()
    expect(rtl.screen.queryByText('WhatsApp')).toBeNull()
  })

  it('shows the configured phone as a tel link', async () => {
    const { React, rtl, ContactModal } = await loadContactModal('+965 5000 0000')
    cleanup = rtl.cleanup

    rtl.render(React.createElement(ContactModal, { isOpen: true, onClose: () => {} }))

    expect(rtl.screen.getByText('contactModal.callUs')).toBeInTheDocument()

    // The dialog renders into a portal, so the links live in the document.
    const link = document.body.querySelector('a[href^="tel:"]')
    expect(link).not.toBeNull()
    // A dialler cannot read the separators, so the href keeps the digits only.
    expect(link?.getAttribute('href')).toBe('tel:+96550000000')
    expect(link?.textContent).toContain('+965 5000 0000')
  })

  it('shows the WhatsApp link of the configured phone', async () => {
    const { React, rtl, ContactModal } = await loadContactModal('+965 5000 0000')
    cleanup = rtl.cleanup

    rtl.render(React.createElement(ContactModal, { isOpen: true, onClose: () => {} }))

    expect(rtl.screen.getByText('WhatsApp')).toBeInTheDocument()

    const link = document.body.querySelector('a[href^="https://wa.me/"]')
    expect(link).not.toBeNull()
    expect(link?.getAttribute('href')).toBe('https://wa.me/96550000000')
  })
})
