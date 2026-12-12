/** @jest-environment node */

/**
 * Station 1.9c.iv (section 2.6, review round 1 finding 7): the rollout switch
 * of the private attachments.
 *
 * The private mode is OFF unless the deploy says otherwise:
 *
 *   - `ATTACHMENTS_PRIVATE=true` turns it on for the whole company;
 *   - `ATTACHMENTS_PRIVATE_TENANTS` turns it on for the slugs of the list;
 *   - everything else — an unset variable above all — is off, because the
 *     code may not make an attachment private before the objects were copied
 *     and verified.
 */

import { attachmentsPrivateEnabled } from '@/lib/files/attachment-privacy'

describe('Station 1.9c.iv: the rollout switch of the private attachments', () => {
  const originalPrivate = process.env.ATTACHMENTS_PRIVATE
  const originalTenants = process.env.ATTACHMENTS_PRIVATE_TENANTS

  afterEach(() => {
    if (originalPrivate === undefined) delete process.env.ATTACHMENTS_PRIVATE
    else process.env.ATTACHMENTS_PRIVATE = originalPrivate
    if (originalTenants === undefined) delete process.env.ATTACHMENTS_PRIVATE_TENANTS
    else process.env.ATTACHMENTS_PRIVATE_TENANTS = originalTenants
  })

  it('is off when the variable is not set', () => {
    delete process.env.ATTACHMENTS_PRIVATE
    delete process.env.ATTACHMENTS_PRIVATE_TENANTS

    expect(attachmentsPrivateEnabled('acme')).toBe(false)
    expect(attachmentsPrivateEnabled(null)).toBe(false)
  })

  it('is off for every value that is not the string true', () => {
    delete process.env.ATTACHMENTS_PRIVATE_TENANTS

    for (const value of ['false', '0', '1', 'yes', 'TRUE', '']) {
      process.env.ATTACHMENTS_PRIVATE = value
      expect(attachmentsPrivateEnabled('acme')).toBe(false)
    }
  })

  it('is on for the whole company with ATTACHMENTS_PRIVATE=true', () => {
    process.env.ATTACHMENTS_PRIVATE = 'true'
    delete process.env.ATTACHMENTS_PRIVATE_TENANTS

    expect(attachmentsPrivateEnabled('acme')).toBe(true)
    expect(attachmentsPrivateEnabled('other')).toBe(true)
    expect(attachmentsPrivateEnabled(null)).toBe(true)
  })

  it('is on only for the tenants of the rollout list', () => {
    delete process.env.ATTACHMENTS_PRIVATE
    process.env.ATTACHMENTS_PRIVATE_TENANTS = 'acme, beta'

    expect(attachmentsPrivateEnabled('acme')).toBe(true)
    expect(attachmentsPrivateEnabled('beta')).toBe(true)
    expect(attachmentsPrivateEnabled('gamma')).toBe(false)
    expect(attachmentsPrivateEnabled(null)).toBe(false)
  })

  it('keeps the allowlist when the company-wide switch is explicitly off', () => {
    process.env.ATTACHMENTS_PRIVATE = 'false'
    process.env.ATTACHMENTS_PRIVATE_TENANTS = 'acme'

    expect(attachmentsPrivateEnabled('acme')).toBe(true)
    expect(attachmentsPrivateEnabled('gamma')).toBe(false)
  })
})
