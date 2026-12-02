/**
 * Escape text for safe interpolation into HTML element content or
 * double/single-quoted attribute values. `&` is replaced first so the
 * entities produced by the later replacements are not escaped twice.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
