import { cookies, headers } from 'next/headers'
import { readResetTokenCookie, resetContext } from '@/lib/auth/reset-token-cookie'
import StaffForgotPasswordClient from './StaffForgotPasswordClient'

export default async function StaffForgotPasswordPage({ params }: { params: Promise<{ slug: string }> }) {
  const [{ slug }, cookieStore, requestHeaders] = await Promise.all([params, cookies(), headers()])
  const hasResetToken = Boolean(readResetTokenCookie(cookieStore, resetContext({ headers: requestHeaders })))
  return <StaffForgotPasswordClient slug={slug} hasResetToken={hasResetToken} />
}
