/** @jest-environment node */

/**
 * Dark-mode contrast of the account designs.
 *
 * The token blocks are read from the real stylesheets in layout import order.
 * Only the token declarations and the contrast arithmetic are checked here;
 * selector rendering is browser QA. Translucent colors are composited over
 * the surfaces they are painted on (page -> card surface -> selected/soft
 * background) before the WCAG 4.5:1 text contrast check.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'

const MIN_TEXT_CONTRAST = 4.5
const DESIGNS = ['zest', 'ledger', 'glass'] as const

const SELECTED_CARD_TOKENS = [
  ['selected card name', '--pp-fg'],
  ['selected card muted description', '--pp-fg-muted'],
] as const

const STATUS_PAIRS = [
  ['danger', '--pp-danger', '--pp-danger-soft'],
  ['warning', '--pp-warning', '--pp-warning-soft'],
  ['success', '--pp-success', '--pp-success-soft'],
  ['info', '--pp-info', '--pp-info-soft'],
] as const

const EXECUTIVE_CSS = readFileSync(path.resolve(__dirname, '../account-executive.css'), 'utf8')
const DESIGNS_CSS = readFileSync(path.resolve(__dirname, '../account-designs.css'), 'utf8')

/** Reads the custom properties of one token block. */
function tokenBlock(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.replace(/\/\*[\s\S]*?\*\//g, '').match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  if (!match) throw new Error(`Missing token block: ${selector}`)
  const tokens: Record<string, string> = {}
  for (const declaration of match[1].split(';')) {
    const colon = declaration.indexOf(':')
    const name = declaration.slice(0, colon).trim()
    if (colon > 0 && name.startsWith('--')) tokens[name] = declaration.slice(colon + 1).trim()
  }
  return tokens
}

/** Cascade order of the actual token blocks: base dark, design light, design dark. */
function darkTokens(design: (typeof DESIGNS)[number]): Record<string, string> {
  const designSelector = `.account-executive[data-account-design="${design}"]`
  return {
    ...tokenBlock(EXECUTIVE_CSS, 'html[data-theme="pospay"].dark:has(.account-executive)'),
    ...tokenBlock(DESIGNS_CSS, `html[data-theme="pospay"]:has(${designSelector})`),
    ...tokenBlock(DESIGNS_CSS, `html[data-theme="pospay"].dark:has(${designSelector})`),
  }
}

interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

function parseColor(raw: string): Rgba {
  const value = raw.trim().toLowerCase()
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  if (value.startsWith('#')) {
    const hex = value.slice(1)
    const channels = hex.length <= 4
      ? hex.split('').map((char) => parseInt(char + char, 16))
      : (hex.match(/../g) ?? []).map((pair) => parseInt(pair, 16))
    return {
      r: channels[0],
      g: channels[1],
      b: channels[2],
      a: channels[3] === undefined ? 1 : channels[3] / 255,
    }
  }
  const functional = value.match(/^rgba?\((.*)\)$/)
  if (functional) {
    const parts = functional[1].replace(/\//g, ' ').split(/[\s,]+/).filter(Boolean)
    const channel = (part: string) => (part.endsWith('%') ? (parseFloat(part) * 255) / 100 : parseFloat(part))
    const alphaPart = parts[3]
    const alpha = alphaPart === undefined
      ? 1
      : alphaPart.endsWith('%') ? parseFloat(alphaPart) / 100 : parseFloat(alphaPart)
    return { r: channel(parts[0]), g: channel(parts[1]), b: channel(parts[2]), a: Math.min(1, Math.max(0, alpha)) }
  }
  throw new Error(`Unsupported CSS color: ${raw}`)
}

function composite(foreground: Rgba, background: Rgba): Rgba {
  const alpha = foreground.a + background.a * (1 - foreground.a)
  if (alpha <= 0) return { r: 0, g: 0, b: 0, a: 0 }
  const mix = (front: number, back: number) =>
    (front * foreground.a + back * background.a * (1 - foreground.a)) / alpha
  return { r: mix(foreground.r, background.r), g: mix(foreground.g, background.g), b: mix(foreground.b, background.b), a: alpha }
}

function luminance(color: Rgba): number {
  const linear = (channel: number) => {
    const srgb = channel / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b)
}

function contrastRatio(foreground: Rgba, background: Rgba): number {
  const first = luminance(foreground)
  const second = luminance(background)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

function readableContrast(tokens: Record<string, string>, textToken: string, background: Rgba): number {
  const text = composite(parseColor(tokens[textToken]), background)
  return contrastRatio(text, background)
}

describe.each(DESIGNS)('%s dark design contrast', (design) => {
  const tokens = darkTokens(design)
  const page = parseColor(tokens['--pp-bg'])
  const surface = composite(parseColor(tokens['--pp-surface']), page)
  const selectedCard = composite(parseColor(tokens['--pp-accent-soft']), surface)

  it.each(SELECTED_CARD_TOKENS)('keeps the %s readable on the selected card background', (_label, token) => {
    expect(readableContrast(tokens, token, selectedCard)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
  })

  it.each(STATUS_PAIRS)(
    'keeps %s status text readable on its soft background',
    (_name, foregroundToken, backgroundToken) => {
      const background = composite(parseColor(tokens[backgroundToken]), surface)
      expect(readableContrast(tokens, foregroundToken, background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
    },
  )
})
