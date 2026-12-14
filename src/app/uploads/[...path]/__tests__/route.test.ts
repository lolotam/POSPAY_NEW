/** @jest-environment node */
/**
 * The legacy /uploads redirect never addresses a private object: a key under
 * `private/` is a 404 that does not tell whether the object exists, and a
 * public key still redirects to the CDN.
 */
import { NextRequest } from 'next/server'

jest.mock('@/lib/files', () => ({ cdnUrl: (key: string) => `https://cdn.example/${key}` }))

import { GET } from '../route'

function call(segments: string[]) {
  return GET(new NextRequest(`http://localhost/uploads/${segments.join('/')}`), {
    params: Promise.resolve({ path: segments }),
  })
}

describe('/uploads/[...path]', () => {
  it('refuses a private key with a 404 and no redirect', async () => {
    const response = await call(['private', 'acme', 'staff-documents', 'id.pdf'])
    expect(response.status).toBe(404)
    expect(response.headers.get('location')).toBeNull()
  })

  it.each([
    ['the private folder itself', ['private']],
    ['an encoded separator', ['private%2Facme%2Fid.pdf']],
    ['an encoded backslash', ['private%5Cacme', 'id.pdf']],
    ['a backslash', ['private\\acme', 'id.pdf']],
    ['a control character', ['\u0009private', 'acme', 'id.pdf']],
    ['an encoded control character', ['%09private', 'acme', 'id.pdf']],
    ['a control character that appears only in the served key', ['acme', 'a%2509.png']],
    ['an encoded control character next to a literal percent sign', ['100%', 'a%2509.png']],
    ['an empty leading segment', ['', 'private', 'acme', 'id.pdf']],
  ])('refuses a private key reached through %s', async (_label, segments) => {
    const response = await call(segments)
    expect(response.status).toBe(404)
    expect(response.headers.get('location')).toBeNull()
  })

  it('refuses a traversal', async () => {
    const response = await call(['acme', '%2E%2E', 'private', 'x.pdf'])
    expect(response.status).toBe(403)
  })

  it('redirects a legacy public name with a literal percent sign', async () => {
    const response = await call(['acme', '100%.png'])
    expect(response.status).toBe(301)
  })

  it('redirects a public key to the CDN', async () => {
    const response = await call(['acme', 'logo.png'])
    expect(response.status).toBe(301)
    expect(response.headers.get('location')).toBe('https://cdn.example/acme/logo.png')
  })
})
