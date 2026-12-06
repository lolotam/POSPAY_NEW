/** @jest-environment node */

/**
 * The config module reads the environment when it is loaded, so every case
 * loads it again in a fresh module registry.
 */

async function loadContactConfig(phone: string | undefined) {
  jest.resetModules()

  if (phone === undefined) {
    delete process.env.NEXT_PUBLIC_CONTACT_PHONE
  } else {
    process.env.NEXT_PUBLIC_CONTACT_PHONE = phone
  }

  return import('@/lib/config/contact')
}

describe('the contact phone of the platform', () => {
  const originalPhone = process.env.NEXT_PUBLIC_CONTACT_PHONE

  afterEach(() => {
    if (originalPhone === undefined) {
      delete process.env.NEXT_PUBLIC_CONTACT_PHONE
    } else {
      process.env.NEXT_PUBLIC_CONTACT_PHONE = originalPhone
    }
  })

  it('is empty when the environment holds no phone', async () => {
    const config = await loadContactConfig(undefined)

    expect(config.CONTACT_PHONE).toBe('')
    expect(config.CONTACT_WHATSAPP_HREF).toBe('')
  })

  it('is the trimmed value of NEXT_PUBLIC_CONTACT_PHONE', async () => {
    const config = await loadContactConfig('  +965 5000 0000  ')

    expect(config.CONTACT_PHONE).toBe('+965 5000 0000')
  })

  it('builds the WhatsApp link of the phone', async () => {
    const config = await loadContactConfig('+965 5000 0000')

    expect(config.CONTACT_WHATSAPP_HREF).toBe('https://wa.me/96550000000')
  })
})
