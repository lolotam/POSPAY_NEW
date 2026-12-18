/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'

/**
 * Station 4.11 (Carbon round 5, finding 7): leaving the return mode drops the
 * share of the deposit and the total of the returns that were already posted.
 * They belong to the invoice of the return that is cancelled, and keeping
 * them would plan the next return with the money of the last one.
 */
function cancelReturnModeBody(): string {
  const source = fs.readFileSync(path.join(process.cwd(), 'src/app/c/[slug]/pos/page.tsx'), 'utf8')
  const start = source.indexOf('function cancelReturnMode()')
  expect(start).toBeGreaterThan(-1)
  const open = source.indexOf('{', start)
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    if (source[index] === '}') depth -= 1
    if (depth === 0) return source.slice(open + 1, index)
  }
  throw new Error('cancelReturnMode has no closing brace')
}

it('drops the basis of the share of the deposit and the prior returns on cancel', () => {
  const body = cancelReturnModeBody()
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  expect(body).toMatch(/setDepositReturnBasis\(null\)/)
  expect(body).toMatch(/setDepositPriorReturnedTotal\(null\)/)
})
