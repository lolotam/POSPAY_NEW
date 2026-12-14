import { NextRequest, NextResponse } from 'next/server'
import { cdnUrl } from '@/lib/files'
import { isPrivateKey, normalizeObjectKey } from '@/lib/files/r2'

/**
 * Backward compatibility for old /uploads/... URLs.
 * Redirects to CDN URL on Cloudflare R2.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await params

  // The key is judged in the form the redirect will carry: each segment
  // decoded once more (an encoded separator never slips past the checks),
  // backslashes read as slashes, runs of slashes collapsed. The redirect is
  // built from that same form, so what was checked is what is served.
  let decoded: string
  try {
    decoded = segments.map((segment) => decodeURIComponent(segment)).join('/')
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const filePath = normalizeObjectKey(decoded)

  // Reject path traversal
  if (filePath.split('/').some((part) => part === '..' || part === '.')) {
    return NextResponse.json({ error: 'Access denied' }, { status: 403 })
  }

  // A private object is never addressed by a public URL: it lives in the
  // private bucket and is read only through the routes that check the session.
  // The answer does not tell whether such an object exists.
  if (!filePath || isPrivateKey(filePath)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  // Redirect to CDN URL (R2 public domain)
  const url = cdnUrl(filePath)
  return NextResponse.redirect(url, 301)
}
