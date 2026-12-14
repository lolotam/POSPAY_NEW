import { NextRequest, NextResponse } from 'next/server'
import { cdnUrl } from '@/lib/files'
import { isPrivateKey } from '@/lib/files/r2'

/**
 * Backward compatibility for old /uploads/... URLs.
 * Redirects to CDN URL on Cloudflare R2.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await params
  const filePath = segments.join('/')

  // Reject path traversal
  if (filePath.includes('..')) {
    return NextResponse.json({ error: 'Access denied' }, { status: 403 })
  }

  // A private object is never addressed by a public URL: it lives in the
  // private bucket and is read only through the routes that check the session.
  // The answer does not tell whether such an object exists.
  if (isPrivateKey(filePath.replace(/^\/+/, ''))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  // Redirect to CDN URL (R2 public domain)
  const url = cdnUrl(filePath)
  return NextResponse.redirect(url, 301)
}
