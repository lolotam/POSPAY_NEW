import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

type Cursor = { asOf: string; digest: string; last: string }
function sign(payload: string, kind: 'period' | 'overtime' = 'overtime') {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) throw Error('SIGNING_UNAVAILABLE')
  return createHmac('sha256', secret).update('leave.' + kind + '.page.v1:' + payload).digest('base64url')
}
export const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function decode(cursor: string, binding: string, kind: 'period' | 'overtime' = 'overtime'): Cursor | null {
  const [payload, signature, extra] = cursor.split('.')
  if (!signature || extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(signature)) return null
  const expected = sign(payload, kind)
  if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null
  const value = JSON.parse(Buffer.from(payload, 'base64url').toString())
  return value.binding === binding ? value : null
}

export function encode(kind: 'period' | 'overtime', binding: string, cursor: Cursor) {
  const payload = Buffer.from(JSON.stringify({ binding, ...cursor })).toString('base64url')
  return payload + '.' + sign(payload, kind)
}
