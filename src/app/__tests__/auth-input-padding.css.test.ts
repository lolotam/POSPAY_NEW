/**
 * @jest-environment node
 *
 * The bare-element input defaults used to sit outside every cascade layer, so
 * they beat the Tailwind utilities. A field with a leading icon (`ps-10`) then
 * lost its padding and the icon sat on top of the text.
 *
 * These tests read the two stylesheets and check the layer placement, so a
 * future edit cannot move a padding default back out of `@layer base`.
 *
 * The second half checks the other side of the same trade-off: the PosPay
 * defaults have to outrank Tailwind Preflight, which resets the native
 * controls with an element selector. Preflight wins over a zero specificity
 * rule, so the theme lost its background, colour and font size, and iOS Safari
 * zoomed on focus because the phone rule asked for 16px and got 14px.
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

/* ===== Specificity ===== */

interface Specificity {
  ids: number
  classes: number
  types: number
}

/** Compares two specificities the way the cascade does. */
function compare(a: Specificity, b: Specificity): number {
  if (a.ids !== b.ids) return a.ids - b.ids
  if (a.classes !== b.classes) return a.classes - b.classes
  return a.types - b.types
}

/** Returns the content of the parenthesis that opens at `open`, and its index. */
function readParenthesis(source: string, open: number): { body: string; end: number } {
  let depth = 0

  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '(') depth += 1
    else if (source[index] === ')') {
      depth -= 1
      if (depth === 0) return { body: source.slice(open + 1, index), end: index }
    }
  }

  return { body: '', end: source.length - 1 }
}

/** Splits a selector list on the commas that are not inside a parenthesis. */
function splitSelectorList(body: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''

  for (const char of body) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1

    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }

    current += char
  }

  parts.push(current)

  return parts.map((part) => part.trim()).filter(Boolean)
}

/**
 * Counts the specificity of a selector: ids, then classes and attributes,
 * then type selectors. `:where()` adds nothing, `:is()` and `:not()` add
 * their most specific argument.
 */
function specificityOf(selector: string): Specificity {
  const result: Specificity = { ids: 0, classes: 0, types: 0 }
  let index = 0

  while (index < selector.length) {
    const char = selector[index]

    if (char === ':') {
      if (selector[index + 1] === ':') {
        // A pseudo-element counts as a type selector.
        result.types += 1
        index += 2
        continue
      }

      const name = /^:([a-zA-Z-]+)/.exec(selector.slice(index))?.[1] ?? ''

      if (name === 'where') {
        const open = index + name.length + 1
        const { end } = readParenthesis(selector, open)
        index = end + 1
        continue
      }

      if (name === 'is' || name === 'not' || name === 'has') {
        const open = index + name.length + 1
        const { body, end } = readParenthesis(selector, open)
        let best: Specificity = { ids: 0, classes: 0, types: 0 }

        for (const argument of splitSelectorList(body)) {
          const candidate = specificityOf(argument)
          if (compare(candidate, best) > 0) best = candidate
        }

        result.ids += best.ids
        result.classes += best.classes
        result.types += best.types
        index = end + 1
        continue
      }

      // Any other pseudo-class counts as a class.
      result.classes += 1
      index += name.length + 1
      continue
    }

    if (char === '#') {
      result.ids += 1
      index += 1
      continue
    }

    if (char === '.') {
      result.classes += 1
      index += 1
      continue
    }

    if (char === '[') {
      result.classes += 1
      const end = selector.indexOf(']', index)
      index = end === -1 ? selector.length : end + 1
      continue
    }

    if (/[a-zA-Z*]/.test(char)) {
      const match = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(selector.slice(index))

      if (match) {
        result.types += 1
        index += match[0].length
        continue
      }

      // The universal selector adds nothing.
      index += 1
      continue
    }

    index += 1
  }

  return result
}

/**
 * The selectors Tailwind Preflight uses on the native controls. Preflight
 * resets their font, colour and background with an element selector, which is
 * what the PosPay defaults have to outrank.
 */
function readPreflightSelectors(): string[] {
  const file = path.join(process.cwd(), 'node_modules/tailwindcss/preflight.css')

  if (!fs.existsSync(file)) return ['input']

  const rules = collectRules(fs.readFileSync(file, 'utf8'))
  const reset = rules.find((rule) => rule.body.includes('font: inherit'))

  return reset ? splitSelectorList(reset.selector) : ['input']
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

describe('the PosPay raw fields outrank Tailwind Preflight', () => {
  const themeRules = collectRules(readCss('src/app/pospay-theme.css'))
  const preflightSelectors = readPreflightSelectors()

  const preflight = preflightSelectors.reduce(
    (strongest, selector) => {
      const candidate = specificityOf(selector)
      return compare(candidate, strongest) > 0 ? candidate : strongest
    },
    { ids: 0, classes: 0, types: 0 },
  )

  const fieldRules = themeRules.filter(
    (rule) => rule.selector.includes('input') && /font-size:/.test(rule.body),
  )

  const winners = fieldRules.filter(
    (rule) => compare(specificityOf(rule.selector), preflight) > 0,
  )

  it('finds the Preflight reset the theme has to beat', () => {
    expect(preflightSelectors.length).toBeGreaterThan(0)
    // Preflight resets the native controls with a plain element selector.
    expect(preflight.types).toBeGreaterThan(0)
  })

  it('keeps a font-size rule for the PosPay fields that beats Preflight', () => {
    expect(winners.length).toBeGreaterThan(0)
  })

  it('restores the background, the colour and the font size of the fields', () => {
    const desktop = winners.find((rule) => rule.body.includes('font-size: var(--pp-text-sm)'))

    expect(desktop).toBeDefined()
    expect(desktop?.body).toContain('background-color: var(--pp-surface)')
    expect(desktop?.body).toContain('color: var(--pp-fg)')
  })

  it('keeps the 16px phone font size that stops iOS from zooming on focus', () => {
    const phone = winners.find((rule) => rule.body.includes('font-size: 16px'))

    expect(phone).toBeDefined()
  })

  it('leaves the theme rules in the base layer, so the utilities still win', () => {
    for (const rule of winners) {
      expect(rule.layers).toContain('base')
      expect(rule.layers).not.toContain('utilities')
    }
  })
})
