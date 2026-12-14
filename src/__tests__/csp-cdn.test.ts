/** @jest-environment node */

/**
 * CSP-CDN: uploaded files are served from R2_PUBLIC_URL (cdn.pospay.systems),
 * so the built Content-Security-Policy and the image optimizer allow that
 * origin, and no upstream (retailsmarterp) host is left.
 */

import { DEFAULT_R2_PUBLIC_ORIGIN, contentSecurityPolicy, r2PublicOrigin } from '@/lib/security/content-security-policy'

/** The directive of a CSP value, e.g. "img-src ...". */
function directive(csp: string, name: string): string {
  return csp.split('; ').find(part => part.startsWith(name + ' ')) ?? ''
}

async function builtConfig(publicUrl: string | undefined) {
  const saved = process.env.R2_PUBLIC_URL
  if (publicUrl === undefined) delete process.env.R2_PUBLIC_URL
  else process.env.R2_PUBLIC_URL = publicUrl
  try {
    let config: typeof import('../../next.config').default | undefined
    await jest.isolateModulesAsync(async () => {
      config = (await import('../../next.config')).default
    })
    const rules = await config!.headers!()
    const csp = rules[0].headers.find(header => header.key === 'Content-Security-Policy')!.value
    const hosts = (config!.images!.remotePatterns ?? []).map(pattern => ('hostname' in pattern ? pattern.hostname : ''))
    return { csp, hosts }
  } finally {
    if (saved === undefined) delete process.env.R2_PUBLIC_URL
    else process.env.R2_PUBLIC_URL = saved
  }
}

describe('the CSP of the built config allows the public file CDN', () => {
  it('allows the origin of R2_PUBLIC_URL for images, media and frames, and the image optimizer', async () => {
    const { csp, hosts } = await builtConfig('https://cdn.pospay.systems/')
    for (const name of ['img-src', 'media-src', 'frame-src']) {
      expect(directive(csp, name).split(' ')).toContain('https://cdn.pospay.systems')
    }
    expect(hosts).toContain('cdn.pospay.systems')
  })

  it('follows a different R2_PUBLIC_URL without a code change', async () => {
    const { csp, hosts } = await builtConfig('https://files.example.test/base')
    expect(directive(csp, 'img-src').split(' ')).toContain('https://files.example.test')
    expect(hosts).toContain('files.example.test')
  })

  it('leaves no upstream retailsmarterp host and no raw R2 API host', async () => {
    const { csp, hosts } = await builtConfig('https://cdn.pospay.systems')
    expect(csp).not.toMatch(/retailsmarterp/)
    expect(csp).not.toMatch(/r2\.cloudflarestorage\.com/)
    expect(hosts.join(' ')).not.toMatch(/retailsmarterp|r2\.cloudflarestorage/)
  })
})

describe('r2PublicOrigin', () => {
  it('falls back to cdn.pospay.systems when the URL is unset, unreadable or not https', () => {
    const saved = process.env.R2_PUBLIC_URL
    delete process.env.R2_PUBLIC_URL
    try {
      expect(r2PublicOrigin(undefined)).toBe(DEFAULT_R2_PUBLIC_ORIGIN)
      expect(directive(contentSecurityPolicy(), 'img-src')).toContain(DEFAULT_R2_PUBLIC_ORIGIN)
    } finally {
      if (saved !== undefined) process.env.R2_PUBLIC_URL = saved
    }
    expect(r2PublicOrigin('')).toBe(DEFAULT_R2_PUBLIC_ORIGIN)
    expect(r2PublicOrigin('not a url')).toBe(DEFAULT_R2_PUBLIC_ORIGIN)
    expect(r2PublicOrigin('http://cdn.example.test')).toBe(DEFAULT_R2_PUBLIC_ORIGIN)
  })
})
