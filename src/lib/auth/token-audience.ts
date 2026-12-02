/**
 * Audience (`aud`) claim for each kind of JWT signed with NEXTAUTH_SECRET.
 * Every issuer sets its audience and every verifier requires it, so a token
 * minted for one purpose cannot be replayed as another kind of token.
 */
export const COMPANY_TRANSFER_AUDIENCE = 'pospay:company-transfer'
export const WS_AUDIENCE = 'pospay:ws'
export const PASSWORD_RESET_AUDIENCE = 'pospay:password-reset'
export const STAFF_PASSWORD_RESET_AUDIENCE = 'pospay:staff-password-reset'
export const EMAIL_VERIFICATION_AUDIENCE = 'pospay:email-verification'
