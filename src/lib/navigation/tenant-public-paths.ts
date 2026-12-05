// Company (tenant) pages a signed-out visitor must reach. The company layout skips its
// auth check for these; every other /c/<slug>/... page redirects to the company login.
// forgot-password also handles the reset link (?token=...), so it covers password reset.
const PUBLIC_TENANT_PAGES = ['login', 'forgot-password'] as const

export function isPublicTenantPath(pathname: string, slug: string): boolean {
  const base = `/c/${slug}/`
  if (!pathname.startsWith(base)) return false
  const rest = pathname.slice(base.length).replace(/\/$/, '')
  return (PUBLIC_TENANT_PAGES as readonly string[]).includes(rest)
}
