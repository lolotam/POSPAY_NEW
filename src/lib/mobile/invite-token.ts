import { createHash, randomBytes } from 'node:crypto'

const MOBILE_INVITE_PREFIX = 'mob:v1:'

export function newMobileInviteToken(): string {
  return randomBytes(32).toString('base64url')
}

export function mobileInviteVerifier(token: string): string {
  return `${MOBILE_INVITE_PREFIX}${createHash('sha256').update(token, 'utf8').digest('hex')}`
}

export function isMobileInviteVerifier(storedToken: string): boolean {
  return storedToken.startsWith(MOBILE_INVITE_PREFIX)
}
