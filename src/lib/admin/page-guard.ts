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
 *
 * It runs whenever the server renders the page. It does not cover content the browser
 * already holds: Back/Forward can show a page loaded earlier with a valid session, and a
 * prefetched page was checked when it was prefetched. The API routes check on every call.
 */
export async function requireAdminPage() {
  const session = await validateAdminSession()

  if (!session) {
    redirect(ADMIN_LOGIN_PATH)
  }

  return session
}
