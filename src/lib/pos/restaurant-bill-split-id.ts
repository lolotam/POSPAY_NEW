import { createHash } from 'node:crypto'

/**
 * The identity of the part that replaces a voided part.
 *
 * The id is derived from the voided invoice, so a retry of the void finds the
 * part it already wrote instead of writing a second one.
 */
export function replacementPartId(tenantId: string, saleId: string): string {
  const hash = createHash('sha256').update(tenantId + ':' + saleId + ':replacement-part', 'utf8').digest()
  const bytes = Buffer.from(hash.subarray(0, 16))
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return [
    hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32),
  ].join('-')
}
