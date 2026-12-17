export const NO_ANALYTICS_REQUEST_HEADER = 'x-pospay-no-analytics'

export function isResetTokenPath(pathname: string): boolean {
  const path = pathname.replace(/^\/c\/[^/]+(?=\/|$)/, '').replace(/\/$/, '')
  return path === '/forgot-password' || path === '/reset-password'
}
