import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { staffInvites, tenants, accounts, users, accountTenants } from '@/lib/db/schema'
import { eq, and, isNull, gt, sql, type SQL } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { logError } from '@/lib/ai/error-logger'
import { validatePasswordStrength } from '@/lib/utils/validation'
import { validateBody } from '@/lib/validation'
import { acceptInviteSchema } from '@/lib/validation/schemas/auth'
import { errorResponse } from '@/lib/errors/response'
import { notifySessionsEnded, type EndedSessions } from '@/lib/auth/session-bump'
import { isMobileInviteVerifier } from '@/lib/mobile/invite-token'

// Rate limiting map for accept attempts
const rateLimitMap = new Map<string, { count: number; firstRequest: number }>()
const RATE_LIMIT_WINDOW = 60 * 1000 // 1 minute
const RATE_LIMIT_MAX = 5 // Max 5 attempts per minute per token
let acceptLastCleanup = Date.now()
const CLEANUP_INTERVAL = 5 * 60 * 1000 // 5 minutes

// One body for every "wrong mode / wrong details" failure so the response never
// reveals whether an account exists for the invite email.
const GENERIC_ACCEPT_ERROR =
  "We couldn't accept this invite with those details. If you already have an account, choose 'I already have an account' and enter its password. Otherwise choose 'I'm new here'."

// Valid bcryptjs hash (cost 12, same as real password hashes) of a random
// throwaway string. Compared against when there is nothing real to compare so
// the bcrypt cost is paid either way. Not a secret.
const DUMMY_PASSWORD_HASH = '$2b$12$Ulr9mLZK8He0JwnKZ0zT4.RGZPMofw/x1OiwKYYVOAtRXndzNM/a.'

// Thrown inside the "I'm new here" transaction to roll everything back, including the invite.
class LinkedUserAcceptError extends Error {}

// Thrown inside the "I already have an account" transaction when the password of the
// account changed between the proof and the copy: nothing is written.
class PasswordChangedRefusal extends Error {}

function genericAcceptFailure(request: Request) {
  // Every refusal of the acceptance returns the same body, and the same
  // descriptor, so the answer never tells whether an account exists.
  return errorResponse(
    request,
    { error: GENERIC_ACCEPT_ERROR },
    { status: 400, issue: { code: 'INVITE_ACCEPT_FAILED' } }
  )
}

function findAccountByEmail(email: string) {
  return db.query.accounts.findFirst({ where: eq(accounts.email, email) })
}

// Always runs exactly one bcrypt.compare, against a dummy hash when the account
// is missing or has no password hash.
async function verifyAccountPassword(password: string, passwordHash: string | null | undefined) {
  return bcrypt.compare(password, passwordHash || DUMMY_PASSWORD_HASH)
}

// POST /api/invites/[token]/accept - Accept invite
export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params

    // Periodically clean expired entries to prevent memory leaks
    const now = Date.now()
    if (now - acceptLastCleanup > CLEANUP_INTERVAL) {
      acceptLastCleanup = now
      for (const [key, entry] of rateLimitMap) {
        if (now - entry.firstRequest > RATE_LIMIT_WINDOW) rateLimitMap.delete(key)
      }
    }

    // Rate limiting by token to prevent brute force
    const rateLimitKey = `accept:${token.substring(0, 8)}`
    const rateLimit = rateLimitMap.get(rateLimitKey)

    if (rateLimit) {
      if (now - rateLimit.firstRequest < RATE_LIMIT_WINDOW) {
        if (rateLimit.count >= RATE_LIMIT_MAX) {
          return errorResponse(
            request,
            { error: 'Too many attempts. Please try again later.' },
            { status: 429, issue: { code: 'RATE_LIMITED' } }
          )
        }
        rateLimit.count++
      } else {
        rateLimitMap.set(rateLimitKey, { count: 1, firstRequest: now })
      }
    } else {
      rateLimitMap.set(rateLimitKey, { count: 1, firstRequest: now })
    }

    const parsed = await validateBody(request, acceptInviteSchema)
    if (!parsed.success) return parsed.response

    const { fullName, password } = parsed.data

    // Find invite
    const invite = await db.query.staffInvites.findFirst({
      where: and(
        eq(staffInvites.token, token),
        isNull(staffInvites.acceptedAt),
        gt(staffInvites.expiresAt, new Date())
      ),
    })

    if (!invite || isMobileInviteVerifier(invite.token)) {
      return errorResponse(
        request,
        { error: 'Invalid or expired invite' },
        { status: 400, issue: { code: 'INVITE_INVALID' } }
      )
    }

    // Create memberships and user records
    const assignments = invite.tenantAssignments as Array<{ tenantId: string; role: string }>

    // The mode comes from the request body, never from the account lookup, so
    // the status, body and bcrypt work cannot reveal whether an account exists.
    const isNewStaffRequest = Boolean(fullName)

    if (!isNewStaffRequest) {
      if (!password) {
        return errorResponse(
          request,
          { error: 'Password is required' },
          { status: 400, issue: { code: 'REQUIRED' } }
        )
      }

      const existingAccount = await findAccountByEmail(invite.email)

      // The invite token is shared with the inviter, so it must not be enough
      // to join as an existing account: prove ownership of the account first.
      const passwordValid = await verifyAccountPassword(password, existingAccount?.passwordHash)
      if (!existingAccount || !passwordValid) {
        return genericAcceptFailure(request)
      }

      // Existing account flow: create user + accountTenants (original behavior)
      let ended: EndedSessions[] = []
      try {
        ended = await db.transaction(async (tx) => {
          const endedInside: EndedSessions[] = []
          // S-02: the hash the rows copy is read under a lock on the account row,
          // inside the transaction that writes them, and the password proved above
          // is checked against THAT hash: a password sync that committed in between
          // must not let the invite be accepted with a hash the person never proved.
          const [lockedAccount] = await tx
            .select({
              id: accounts.id,
              email: accounts.email,
              fullName: accounts.fullName,
              passwordHash: accounts.passwordHash,
            })
            .from(accounts)
            .where(eq(accounts.id, existingAccount.id))
            .for('update')

          if (!lockedAccount || !(await verifyAccountPassword(password, lockedAccount.passwordHash))) {
            throw new PasswordChangedRefusal()
          }

          for (const assignment of assignments) {
            // Set tenant context for RLS
            await tx.execute(sql`SELECT set_config('app.tenant_id', ${assignment.tenantId}, true)`)
            // K2: the branch scope of the transaction, next to the tenant scope.
            await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

            // Create user record for this tenant
            const existingUser = await tx.query.users.findFirst({
              where: and(
                eq(users.email, lockedAccount.email),
                eq(users.tenantId, assignment.tenantId)
              ),
            })

            if (existingUser) {
              // Station 1.9: a staff-only row (account_id IS NULL) that is
              // linked to the account of the invite keeps its own scope in the
              // `users` row, and the loader reads the scope of THAT row. The
              // link is written here, so the account membership never decides
              // the scope of the person on its own.
              const linkToAccount = existingUser.accountId === null
              const reactivating = !existingUser.isActive

              // The patch is built first and the update only runs when it
              // changes something: an update with an empty set is refused by
              // Drizzle ("No values to set"), which would fail the whole
              // invite for a user that is already active and already linked.
              const patch: Omit<Partial<typeof users.$inferInsert>, 'sessionVersion'> & {
                sessionVersion?: SQL
              } = {
                ...(reactivating ? { isActive: true } : {}),
                ...(linkToAccount
                  ? {
                      accountId: lockedAccount.id,
                      passwordHash: lockedAccount.passwordHash,
                    }
                  : {}),
                // A real change of the row ends every session opened before it, in
                // the same statement: the hash of the row is replaced by the one of
                // the account, or the row is activated again.
                ...(reactivating || linkToAccount
                  ? { sessionVersion: sql`${users.sessionVersion} + 1` }
                  : {}),
              }

              if (Object.keys(patch).length > 0) {
                const rows = await tx.update(users)
                  .set(patch)
                  .where(eq(users.id, existingUser.id))
                  .returning({ tenantId: users.tenantId, userId: users.id })
                endedInside.push(...rows)
              }
            } else {
              await tx.insert(users).values({
                tenantId: assignment.tenantId,
                accountId: lockedAccount.id,
                email: lockedAccount.email,
                passwordHash: lockedAccount.passwordHash,
                fullName: lockedAccount.fullName,
                role: assignment.role as 'owner' | 'manager' | 'cashier' | 'technician',
                isActive: true,
              })
            }

            // Create or reactivate account-tenant membership
            const existingMembership = await tx.query.accountTenants.findFirst({
              where: and(
                eq(accountTenants.accountId, lockedAccount.id),
                eq(accountTenants.tenantId, assignment.tenantId)
              ),
            })

            if (existingMembership) {
              if (!existingMembership.isActive) {
                await tx.update(accountTenants)
                  .set({
                    isActive: true,
                    role: assignment.role as 'owner' | 'manager' | 'cashier' | 'technician',
                    acceptedAt: new Date(),
                  })
                  .where(eq(accountTenants.id, existingMembership.id))
              }
            } else {
              await tx.insert(accountTenants).values({
                accountId: lockedAccount.id,
                tenantId: assignment.tenantId,
                role: assignment.role as 'owner' | 'manager' | 'cashier' | 'technician',
                isOwner: false,
                isActive: true,
                invitedBy: invite.invitedBy,
                acceptedAt: new Date(),
              })
            }
          }

          // Mark invite as accepted
          await tx.update(staffInvites)
            .set({ acceptedAt: new Date() })
            .where(eq(staffInvites.id, invite.id))

          return endedInside
        })
      } catch (error) {
        if (error instanceof PasswordChangedRefusal) return genericAcceptFailure(request)
        throw error
      }

      // The live connections of the people whose sessions ended close after the commit.
      notifySessionsEnded(ended)
    } else {
      if (!fullName || !password) {
        return errorResponse(
          request,
          { error: 'Full name and password are required for new staff members' },
          { status: 400, issue: { code: 'VALIDATION_FAILED' } }
        )
      }

      // Validate and hash before looking up the account so that neither the
      // error nor the timing depends on whether an account exists.
      const passwordError = validatePasswordStrength(password)
      if (passwordError) {
        return errorResponse(
          request,
          { error: passwordError },
          { status: 400, issue: { code: 'PASSWORD_TOO_WEAK' } }
        )
      }

      const passwordHash = await bcrypt.hash(password, 12)

      // "I'm new here" must not attach to an existing account.
      if (await findAccountByEmail(invite.email)) {
        return genericAcceptFailure(request)
      }

      // Create users directly without account/accountTenants
      let ended: EndedSessions[] = []
      try {
        ended = await db.transaction(async (tx) => {
          const endedInside: EndedSessions[] = []
          for (const assignment of assignments) {
            // Set tenant context for RLS
            await tx.execute(sql`SELECT set_config('app.tenant_id', ${assignment.tenantId}, true)`)
          // K2: the branch scope of the transaction, next to the tenant scope.
          await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

            // Check if user already exists for this tenant
            const existingUser = await tx.query.users.findFirst({
              where: and(
                eq(users.email, invite.email),
                eq(users.tenantId, assignment.tenantId)
              ),
            })

            if (existingUser) {
              // A linked row's password belongs to its account; refuse so nothing is overwritten
              if (existingUser.accountId) throw new LinkedUserAcceptError()
              if (!existingUser.isActive) {
                const rows = await tx.update(users)
                  .set({
                    isActive: true,
                    passwordHash,
                    // The row gets a new password: nothing signed with the old one
                    // may stay valid.
                    sessionVersion: sql`${users.sessionVersion} + 1`,
                    fullName: fullName.trim(),
                    role: assignment.role as 'owner' | 'manager' | 'cashier' | 'technician',
                  })
                  .where(eq(users.id, existingUser.id))
                  .returning({ tenantId: users.tenantId, userId: users.id })
                endedInside.push(...rows)
              }
            } else {
              // Create user directly — no account, no accountTenants
              await tx.insert(users).values({
                tenantId: assignment.tenantId,
                accountId: null,
                email: invite.email,
                passwordHash,
                fullName: fullName.trim(),
                role: assignment.role as 'owner' | 'manager' | 'cashier' | 'technician',
                isActive: true,
              })
            }
          }

          // Mark invite as accepted
          await tx.update(staffInvites)
            .set({ acceptedAt: new Date() })
            .where(eq(staffInvites.id, invite.id))

          return endedInside
        })
      } catch (error) {
        if (error instanceof LinkedUserAcceptError) return genericAcceptFailure(request)
        throw error
      }

      // The live connections of the people whose sessions ended close after the commit.
      notifySessionsEnded(ended)
    }

    // Get tenant names for response
    const tenantDetails = await Promise.all(
      assignments.map(async (a) => {
        const tenant = await db.query.tenants.findFirst({
          where: eq(tenants.id, a.tenantId),
        })
        return {
          tenantId: a.tenantId,
          tenantName: tenant?.name || 'Unknown',
          tenantSlug: tenant?.slug,
          role: a.role,
        }
      })
    )

    return NextResponse.json({
      success: true,
      message: 'Invite accepted successfully',
      email: invite.email,
      companies: tenantDetails,
    })
  } catch (error) {
    logError('api/invites/[token]/accept', error)
    return errorResponse(
      request,
      { error: 'Internal server error' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}
