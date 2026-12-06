/**
 * @jest-environment node
 *
 * The bare-element input defaults used to sit outside every cascade layer, so
 * they beat the Tailwind utilities. A field with a leading icon (`ps-10`) then
 * lost its padding and the icon sat on top of the text.
 *
 * These tests read the two stylesheets and check the layer placement, so a
 * future edit cannot move a padding default back out of `@layer base`.
 */

import fs from 'node:fs'
import path from 'node:path'

interface CssRule {
  selector: string
  body: string
  layers: string[]
}

/** Removes the comments, so a commented-out rule is not read as a live one. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/**
 * Walks a stylesheet and returns every style rule with the layers it sits in.
 * A rule inside `@layer base` reports `['base']`; a rule outside any layer
 * reports an empty list.
 */
function collectRules(css: string, layers: string[] = []): CssRule[] {
  const src = stripComments(css)
  const rules: CssRule[] = []
  let prelude = ''
  let index = 0

  while (index < src.length) {
    const char = src[index]

    if (char === '{') {
      const head = prelude.trim()
      prelude = ''
      let depth = 1
      let cursor = index + 1
      while (cursor < src.length && depth > 0) {
        if (src[cursor] === '{') depth += 1
        else if (src[cursor] === '}') depth -= 1
        cursor += 1
      }
      const body = src.slice(index + 1, cursor - 1)

      if (head.startsWith('@layer')) {
        const name = head.replace(/^@layer\s*/, '').split(/[\s,]+/)[0]
        rules.push(...collectRules(body, [...layers, name]))
      } else if (head.startsWith('@')) {
        // @media, @supports and friends keep the layer they sit in.
        rules.push(...collectRules(body, layers))
      } else {
        rules.push({ selector: head, body, layers })
      }

      index = cursor
      continue
    }

    if (char === ';') {
      prelude = ''
      index += 1
      continue
    }

    prelude += char
    index += 1
  }

  return rules
}

function readCss(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8')
}

describe('global input padding defaults live in the base layer', () => {
  const globalsRules = collectRules(readCss('src/app/globals.css'))

  it('keeps the compact legacy input padding inside @layer base', () => {
    const rule = globalsRules.find(
      (entry) =>
        entry.body.includes('padding: 0.25rem 0.5rem') &&
        entry.selector.includes(':where(html:not([data-theme="pospay"])) input'),
    )

    expect(rule).toBeDefined()
    expect(rule?.layers).toContain('base')
  })

  it('keeps the phone input padding inside @layer base', () => {
    const rule = globalsRules.find(
      (entry) =>
        entry.body.includes('padding: 0.75rem') &&
        entry.selector.includes(':where(html:not([data-theme="pospay"])) input[type="text"]'),
    )

    expect(rule).toBeDefined()
    expect(rule?.layers).toContain('base')
  })

  it('leaves no input padding default outside a layer', () => {
    const unlayered = globalsRules.filter(
      (entry) =>
        entry.layers.length === 0 &&
        /padding(-inline)?:/.test(entry.body) &&
        /(^|[\s,])input([\s,:]|$)/.test(entry.selector),
    )

    expect(unlayered).toEqual([])
  })
})

describe('the PosPay raw-field selector is fully wrapped in :where()', () => {
  const themeRules = collectRules(readCss('src/app/pospay-theme.css'))

  const rawFieldRule = themeRules.find((entry) => entry.body.includes('padding-inline: 8px'))

  it('exists and sits in the base layer', () => {
    expect(rawFieldRule).toBeDefined()
    expect(rawFieldRule?.layers).toContain('base')
  })

  it('wraps the whole selector in :where(), so the theme scope adds no specificity', () => {
    const selector = rawFieldRule?.selector.trim() ?? ''

    expect(selector.startsWith(':where(')).toBe(true)
    expect(selector.endsWith(')')).toBe(true)
    // The scope test and the field test are both inside the one :where().
    expect(selector).toContain('html[data-theme="pospay"]')
    expect(selector).not.toMatch(/^html\[data-theme/)
  })
})
