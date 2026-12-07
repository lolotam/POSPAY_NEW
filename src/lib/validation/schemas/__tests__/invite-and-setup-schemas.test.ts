/** @jest-environment node */
import { acceptInviteSchema } from '@/lib/validation/schemas/auth'
import { setupCompleteSchema } from '@/lib/validation/schemas/settings'
import { userRoleValues } from '@/lib/validation/schemas/common'

describe('Invite and setup validation schemas', () => {
  // Regression: I-4 acceptInviteSchema allows existing-account credential lengths without full complexity rules
  describe('I-4: acceptInviteSchema password rules', () => {
    it('accepts a short non-empty password for existing-account verification', () => {
      const result = acceptInviteSchema.safeParse({ password: 'abc' })
      expect(result.success).toBe(true)
    })

    it('allows password to be omitted', () => {
      const result = acceptInviteSchema.safeParse({ fullName: 'Jane Doe' })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.password).toBeUndefined()
      }
    })

    it('rejects an empty password string', () => {
      const result = acceptInviteSchema.safeParse({ password: '' })
      expect(result.success).toBe(false)
    })

    it('rejects a password exceeding 128 characters', () => {
      const result = acceptInviteSchema.safeParse({ password: 'a'.repeat(129) })
      expect(result.success).toBe(false)
    })
  })

  // Regression: C-1(d) setupUserSchema (via setupCompleteSchema.users) blocks owner and unknown roles
  describe('C-1(d): setupUserSchema role restrictions', () => {
    const assignableRoles = userRoleValues.filter((role) => role !== 'owner')

    it('rejects the owner role', () => {
      const result = setupCompleteSchema.safeParse({
        users: [{ email: 'staff@example.com', role: 'owner' }],
      })
      expect(result.success).toBe(false)
    })

    it('rejects an unknown role like superuser', () => {
      const result = setupCompleteSchema.safeParse({
        users: [{ email: 'staff@example.com', role: 'superuser' }],
      })
      expect(result.success).toBe(false)
    })

    it.each(assignableRoles)('accepts assignable role %s', (role) => {
      const result = setupCompleteSchema.safeParse({
        users: [{ email: 'staff@example.com', role }],
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.users?.[0]?.role).toBe(role)
      }
    })

    it('leaves role undefined when omitted (no default applied by schema)', () => {
      const result = setupCompleteSchema.safeParse({
        users: [{ email: 'staff@example.com' }],
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.users?.[0]?.role).toBeUndefined()
      }
    })
  })

  // Security P1: the categories of a new company are bounded, so a single
  // request cannot flood the seed and every name fits the categories.name
  // column, which is a varchar(255).
  describe('C-1(e): setupCompleteSchema selectedCategories bounds', () => {
    it('accepts fifty categories', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: Array.from({ length: 50 }, (_, index) => 'Category ' + index),
      })
      expect(result.success).toBe(true)
    })

    it('rejects more than fifty categories', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: Array.from({ length: 51 }, (_, index) => 'Category ' + index),
      })
      expect(result.success).toBe(false)
    })

    it('accepts a name of 255 characters', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['a'.repeat(255)],
      })
      expect(result.success).toBe(true)
    })

    it('rejects a name of 256 characters', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['a'.repeat(256)],
      })
      expect(result.success).toBe(false)
    })

    it('rejects an empty name', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['   '],
      })
      expect(result.success).toBe(false)
    })

    it('trims the name and collapses its inner whitespace', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['  Hair   Services  '],
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.selectedCategories?.[0]).toBe('Hair Services')
      }
    })

    it('accepts a name of 255 characters with spaces around it', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['  ' + 'a'.repeat(255) + '  '],
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.selectedCategories?.[0]).toHaveLength(255)
      }
    })

    it('rejects a name that is longer than 255 characters once the spaces are collapsed', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['a'.repeat(100) + '    ' + 'b'.repeat(155)],
      })
      expect(result.success).toBe(false)
    })
  })
})
