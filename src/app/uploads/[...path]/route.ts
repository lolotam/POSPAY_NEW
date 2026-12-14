import { NextRequest, NextResponse } from 'next/server'
import { cdnUrl } from '@/lib/files'
import { isPrivateKey, normalizeObjectKey } from '@/lib/files/r2'

/**
 * Backward compatibility for old /uploads/... URLs.
 * Redirects to CDN URL on Cloudflare R2.
 */
function decodedOrSame(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function hasControlCharacter(value: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f]/.test(value)
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await params

  // The key is judged in the form the redirect will carry: each segment
  // decoded once more (an encoded separator never slips past the checks),
  // backslashes read as slashes, runs of slashes collapsed. The redirect is
  // built from that same form, so what was checked is what is served.
  // A segment that is not valid percent-encoding (a legacy name with a
  // literal %) is kept as it is.
  const decoded = segments.map(decodedOrSame).join('/')
  // A control character is dropped by the URL parser of the redirect, so the
  // key that was checked would not be the key that is served: refused.
  if (hasControlCharacter(decoded)) {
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

  // Redirect to CDN URL (R2 public domain). The target is parsed exactly as
  // the redirect will be, and the key it names (relative to the CDN base,
  // raw and decoded) is checked once more.
  let target: URL
  let servedKeys: string[]
  try {
    const base = new URL(cdnUrl(''), request.url).href
    target = new URL(cdnUrl(filePath), request.url)
    if (!target.href.startsWith(base)) throw new Error('outside the CDN base')
    const relative = target.href.slice(base.length).split(/[?#]/)[0]
    // Each segment is decoded on its own, so a literal % in one segment never
    // keeps another segment encoded.
    servedKeys = [relative, relative.split('/').map(decodedOrSame).join('/')]
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  if (servedKeys.some((key) => !normalizeObjectKey(key) || isPrivateKey(key) || hasControlCharacter(key))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  return NextResponse.redirect(target, 301)
}
