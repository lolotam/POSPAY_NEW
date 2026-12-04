import { redirect } from 'next/navigation'
import { validateAdminSession } from './session'

/** Where an admin page sends a visitor who has no valid super admin session. */
export const ADMIN_LOGIN_PATH = '/sys-control/login'

/**
 * Page-level check for a super admin page (Server Components only).
 *
 * The protected layout runs the same check, but a layout is not rendered again on a
 * client-side navigation between admin pages, so each page checks for itself.
 * Read-only: it does not refresh the session cookie.
 */
export async function requireAdminPage() {
  const session = await validateAdminSession()

  if (!session) {
    redirect(ADMIN_LOGIN_PATH)
  }

  return session
}
