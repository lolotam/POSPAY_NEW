type CompanyDestination = '/login' | '/setup' | '/dashboard'

export function accountCompanyHref(
  slug: string,
  path: CompanyDestination,
  location: Pick<Location, 'hostname' | 'port'>
): string {
  const baseDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN
  const company = encodeURIComponent(slug)
  const atLocalRoot = location.hostname === 'localhost' || location.hostname === '127.0.0.1'

  if (!baseDomain || (baseDomain === 'localhost' && atLocalRoot)) {
    return `/c/${company}${path}`
  }

  if (baseDomain === 'localhost') {
    const port = location.port ? `:${location.port}` : ''
    return `http://${company}.localhost${port}${path}`
  }

  return `https://${company}.${baseDomain}${path}`
}
