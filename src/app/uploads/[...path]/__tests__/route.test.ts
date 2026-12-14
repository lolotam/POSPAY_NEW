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

  it('redirects a public key to the CDN', async () => {
    const response = await call(['acme', 'logo.png'])
    expect(response.status).toBe(301)
    expect(response.headers.get('location')).toBe('https://cdn.example/acme/logo.png')
  })
})
