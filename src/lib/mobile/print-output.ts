import fs from 'node:fs'
import path from 'node:path'
import PDFDocument from 'pdfkit'
import bidiFactory from 'bidi-js'
import sharp from 'sharp'
import { MOBILE_PRINT_MAX_DECODED_BYTES, MOBILE_PRINT_MAX_HEIGHT_DOTS } from './print-schemas'

// The server-prepared output of a claimed mobile print job (037-G T044/T045,
// FR-020). The page never sends printer commands, bytes or endpoints: the
// server renders the claimed document itself and hands the approved adapter a
// bounded, shaped result:
//
// - `renderTicketPdf`  — a one-page PDF over the bundled static OFL Noto
//   fonts (no Helvetica, no network), for the system print path and the PDF
//   sharing path. The shaping follows the recorded bilingual payslip proof of
//   src/lib/payroll/pdf.ts: bidi.js embedding levels, mirrored brackets,
//   LTR-isolated numbers and per-character font fallback.
// - `renderTicketRaster` — the same laid-out ticket as a monochrome 1-bit
//   bitmap at the certified profile width (384 dots for 58 mm, 576 for 80 mm),
//   black = 1, MSB first, packed rows, height 1..8192 dots, decoded payload
//   capped at 2 MiB. The raster is drawn from the font outlines the PDFKit
//   internal fontkit engine produces for the same visual runs, so both paths
//   print identical shaped Arabic with Latin digits.

const bidi = bidiFactory()

const FONT_KEYS = ['arRegular', 'arBold', 'enRegular', 'enBold'] as const
type FontKey = (typeof FONT_KEYS)[number]

// Turbopack's node file trace resolves the bundled fonts only when each path
// reaches fs.statSync / fs.readFileSync as a static literal. The four reads
// are spelled out for that reason: do not fold them into a loop or a helper
// that takes the path as a parameter.
function loadBundledFontBuffers(): Record<FontKey, Buffer> {
  const arRegularPath = path.join(process.cwd(), 'public', 'fonts', 'noto-sans-arabic', 'NotoSansArabic-Regular.ttf')
  const arBoldPath = path.join(process.cwd(), 'public', 'fonts', 'noto-sans-arabic', 'NotoSansArabic-Bold.ttf')
  const enRegularPath = path.join(process.cwd(), 'public', 'fonts', 'noto-sans', 'NotoSans-Regular.ttf')
  const enBoldPath = path.join(process.cwd(), 'public', 'fonts', 'noto-sans', 'NotoSans-Bold.ttf')

  let arRegularIsFile = false
  try {
    arRegularIsFile = fs.statSync(arRegularPath).isFile()
  } catch {
    arRegularIsFile = false
  }
  if (!arRegularIsFile) {
    throw new MobilePrintOutputError('Missing print font: noto-sans-arabic/NotoSansArabic-Regular.ttf')
  }
  let arRegular: Buffer
  try {
    arRegular = fs.readFileSync(arRegularPath)
  } catch (error) {
    throw new MobilePrintOutputError('Failed to read print font: noto-sans-arabic/NotoSansArabic-Regular.ttf', error)
  }

  let arBoldIsFile = false
  try {
    arBoldIsFile = fs.statSync(arBoldPath).isFile()
  } catch {
    arBoldIsFile = false
  }
  if (!arBoldIsFile) {
    throw new MobilePrintOutputError('Missing print font: noto-sans-arabic/NotoSansArabic-Bold.ttf')
  }
  let arBold: Buffer
  try {
    arBold = fs.readFileSync(arBoldPath)
  } catch (error) {
    throw new MobilePrintOutputError('Failed to read print font: noto-sans-arabic/NotoSansArabic-Bold.ttf', error)
  }

  let enRegularIsFile = false
  try {
    enRegularIsFile = fs.statSync(enRegularPath).isFile()
  } catch {
    enRegularIsFile = false
  }
  if (!enRegularIsFile) {
    throw new MobilePrintOutputError('Missing print font: noto-sans/NotoSans-Regular.ttf')
  }
  let enRegular: Buffer
  try {
    enRegular = fs.readFileSync(enRegularPath)
  } catch (error) {
    throw new MobilePrintOutputError('Failed to read print font: noto-sans/NotoSans-Regular.ttf', error)
  }

  let enBoldIsFile = false
  try {
    enBoldIsFile = fs.statSync(enBoldPath).isFile()
  } catch {
    enBoldIsFile = false
  }
  if (!enBoldIsFile) {
    throw new MobilePrintOutputError('Missing print font: noto-sans/NotoSans-Bold.ttf')
  }
  let enBold: Buffer
  try {
    enBold = fs.readFileSync(enBoldPath)
  } catch (error) {
    throw new MobilePrintOutputError('Failed to read print font: noto-sans/NotoSans-Bold.ttf', error)
  }

  return { arRegular, arBold, enRegular, enBold }
}

export class MobilePrintOutputError extends Error {
  readonly cause?: unknown

  constructor(message: string, cause?: unknown) {
    super(message)
    this.name = 'MobilePrintOutputError'
    this.cause = cause
  }
}

interface PdfkitInternalFont {
  ascender: number
  font: {
    hasGlyphForCodePoint(codePoint: number): boolean
    unitsPerEm: number
    layout(text: string): {
      glyphs: Array<{ path: { toSVG(): string } | null }>
      positions: Array<{ xAdvance: number; xOffset: number; yOffset: number }>
    }
  }
}

interface FontMetrics {
  ascender: number
  hasGlyph(codePoint: number): boolean
}

/** One row of the ticket content the document readers build. */
export type TicketRow =
  | { kind: 'text'; text: string; size: number; bold?: boolean; align: 'left' | 'center' | 'right' }
  | { kind: 'columns'; left: string; right: string; size: number; bold?: boolean }
  | { kind: 'rule' }
  | { kind: 'gap'; height: number }

interface VisualRun {
  text: string
  fontKey: FontKey
  width: number
  isSpace: boolean
}

/** One placed visual line: its runs, the left edge and the shared baseline. */
interface PlacedLine {
  runs: Array<{ text: string; fontKey: FontKey; x: number }>
  topY: number
  fontSize: number
  maxAscender: number
}

interface TicketLayout {
  width: number
  height: number
  lines: PlacedLine[]
  rules: number[]
}

const BIDI_CONTROL_CHARS = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/
const BIDI_CONTROLS_GLOBAL = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g
const LTR_TOKEN_PATTERN =
  /[A-Za-z][A-Za-z0-9.,:/+\-_]*(?: [A-Za-z0-9][A-Za-z0-9.,:/+\-_]*)*|[+-]?\d[A-Za-z0-9.,:/+\-_]*/g

const TICKET_MARGIN = 12
const TICKET_GUTTER = 8

function isArabicCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x0600 && codePoint <= 0x06ff) ||
    (codePoint >= 0x0750 && codePoint <= 0x077f) ||
    (codePoint >= 0x08a0 && codePoint <= 0x08ff) ||
    (codePoint >= 0xfb50 && codePoint <= 0xfdff) ||
    (codePoint >= 0xfe70 && codePoint <= 0xfeff)
  )
}

function isolateLtrTokens(text: string): string {
  return text.replace(LTR_TOKEN_PATTERN, (match) => `\u2066${match}\u2069`)
}

function stripBidiControls(text: string): string {
  return text.replace(BIDI_CONTROLS_GLOBAL, '')
}

let cachedFontBuffers: Record<FontKey, Buffer> | null = null

function fontBuffers(): Record<FontKey, Buffer> {
  cachedFontBuffers ??= loadBundledFontBuffers()
  return cachedFontBuffers
}

/**
 * The composer holds the shared measurement context: the registered fonts,
 * their metrics and the bidi.js visual run builder. Layout happens once per
 * claim and feeds both renderers, so the PDF and the raster of one document
 * carry the same shaped content.
 */
class TicketComposer {
  private readonly doc: PDFKit.PDFDocument
  private readonly fontInfo: Record<FontKey, FontMetrics>
  private readonly internalFonts = new Map<FontKey, PdfkitInternalFont['font']>()
  private readonly widthCache = new Map<string, number>()

  constructor() {
    const buffers = fontBuffers()
    const doc = new PDFDocument({ size: [100, 100], margin: 0, autoFirstPage: false })
    doc.registerFont('arRegular', buffers.arRegular)
    doc.registerFont('arBold', buffers.arBold)
    doc.registerFont('enRegular', buffers.enRegular)
    doc.registerFont('enBold', buffers.enBold)
    this.doc = doc

    const fontInfo = {} as Record<FontKey, FontMetrics>
    for (const key of FONT_KEYS) {
      doc.font(key)
      const internal = (doc as unknown as { _font?: PdfkitInternalFont })._font
      if (
        !internal ||
        typeof internal.ascender !== 'number' ||
        !internal.font ||
        typeof internal.font.hasGlyphForCodePoint !== 'function' ||
        typeof internal.font.layout !== 'function'
      ) {
        throw new MobilePrintOutputError(`Print font metadata unavailable: ${key}`)
      }
      this.internalFonts.set(key, internal.font)
      fontInfo[key] = {
        ascender: internal.ascender,
        hasGlyph: (codePoint: number) => internal.font.hasGlyphForCodePoint(codePoint),
      }
    }
    this.fontInfo = fontInfo
  }

  private measureRun(fontKey: FontKey, fontSize: number, text: string): number {
    const cacheKey = `${fontKey}|${fontSize}|${text}`
    const cached = this.widthCache.get(cacheKey)
    if (cached !== undefined) return cached
    this.doc.font(fontKey).fontSize(fontSize)
    const width = this.doc.widthOfString(text)
    this.widthCache.set(cacheKey, width)
    return width
  }

  private fontForChar(char: string, bold: boolean): FontKey {
    const codePoint = char.codePointAt(0) ?? 0
    const arKey: FontKey = bold ? 'arBold' : 'arRegular'
    const enKey: FontKey = bold ? 'enBold' : 'enRegular'
    if (isArabicCodePoint(codePoint) && this.fontInfo[arKey].hasGlyph(codePoint)) {
      return arKey
    }
    if (this.fontInfo[enKey].hasGlyph(codePoint)) return enKey
    if (this.fontInfo[arKey].hasGlyph(codePoint)) return arKey
    return enKey
  }

  private fontSubruns(token: string, bold: boolean): Array<{ text: string; fontKey: FontKey }> {
    const subruns: Array<{ text: string; fontKey: FontKey }> = []
    for (const char of token) {
      const fontKey = this.fontForChar(char, bold)
      const last = subruns[subruns.length - 1]
      if (last && last.fontKey === fontKey) {
        last.text += char
      } else {
        subruns.push({ text: char, fontKey })
      }
    }
    return subruns
  }

  /**
   * The visual runs of one raw line (the recorded bilingual proof): bidi.js
   * embedding levels and reordering decide the display order of the tokens,
   * every token keeps its logical text so the shaper joins it correctly, and
   * the characters of a token pick their font per script.
   */
  private visualRunsForLine(rawLine: string, fontSize: number, bold: boolean): VisualRun[] {
    const prepared = isolateLtrTokens(stripBidiControls(rawLine))
    const levelsResult = bidi.getEmbeddingLevels(prepared, 'ltr')
    const mirrored = bidi.getMirroredCharactersMap(prepared, levelsResult.levels)
    const flips = bidi.getReorderSegments(prepared, levelsResult)

    const chars = prepared.split('').map((char, index) => ({
      char: mirrored.get(index) ?? char,
      index,
    }))
    for (const range of flips) {
      const start = range[0]
      const end = range[1]
      if (
        start === undefined ||
        end === undefined ||
        start < 0 ||
        end >= chars.length ||
        start >= end
      ) {
        continue
      }
      let left = start
      let right = end
      while (left < right) {
        const temp = chars[left]
        chars[left] = chars[right]
        chars[right] = temp
        left += 1
        right -= 1
      }
    }

    const visible = chars.filter((entry) => !BIDI_CONTROL_CHARS.test(entry.char))
    const runs: VisualRun[] = []
    let group: Array<{ char: string; index: number; rtl: boolean }> = []

    const flushGroup = (): void => {
      if (group.length === 0) return
      const rtl = group[0].rtl
      const logicalChars = rtl ? [...group].reverse() : group
      const logicalText = logicalChars.map((entry) => entry.char).join('')
      const tokens = logicalText.match(/\s+|[^\s]+/g) ?? []
      const ordered = rtl ? [...tokens].reverse() : tokens
      for (const token of ordered) {
        if (/^\s+$/.test(token)) {
          runs.push({ text: ' ', fontKey: 'enRegular', width: this.measureRun('enRegular', fontSize, ' '), isSpace: true })
          continue
        }
        const subruns = this.fontSubruns(token, bold)
        const visualSubruns = rtl ? [...subruns].reverse() : subruns
        for (const subrun of visualSubruns) {
          runs.push({
            text: subrun.text,
            fontKey: subrun.fontKey,
            width: this.measureRun(subrun.fontKey, fontSize, subrun.text),
            isSpace: false,
          })
        }
      }
      group = []
    }

    for (const entry of visible) {
      const rtl = (levelsResult.levels[entry.index] % 2) === 1
      if (group.length > 0 && group[0].rtl !== rtl) flushGroup()
      group.push({ ...entry, rtl })
    }
    flushGroup()

    while (runs.length > 0 && runs[0].isSpace) runs.shift()
    while (runs.length > 0 && runs[runs.length - 1].isSpace) runs.pop()
    return runs
  }

  private measureWord(word: string, fontSize: number, bold: boolean): number {
    return this.visualRunsForLine(word, fontSize, bold).reduce((sum, run) => sum + run.width, 0)
  }

  private breakOversizeWord(word: string, maxWidth: number, fontSize: number, bold: boolean): string[] {
    const chunks: string[] = []
    let current = ''
    let currentWidth = 0
    for (const char of word) {
      const fontKey = this.fontForChar(char, bold)
      const charWidth = this.measureRun(fontKey, fontSize, char)
      if (current !== '' && currentWidth + charWidth > maxWidth) {
        chunks.push(current)
        current = char
        currentWidth = charWidth
      } else {
        current += char
        currentWidth += charWidth
      }
    }
    if (current !== '') chunks.push(current)
    return chunks
  }

  private wrapParagraph(text: string, maxWidth: number, fontSize: number, bold: boolean): string[] {
    const normalized = text.replace(/\s+/g, ' ').trim()
    if (normalized === '') return []
    const spaceWidth = this.measureRun('enRegular', fontSize, ' ')
    const pieces: string[] = []
    for (const word of normalized.split(' ')) {
      const width = this.measureWord(word, fontSize, bold)
      if (width <= maxWidth) {
        pieces.push(word)
      } else {
        pieces.push(...this.breakOversizeWord(word, maxWidth, fontSize, bold))
      }
    }

    const lines: string[] = []
    let current = ''
    let currentWidth = 0
    for (const piece of pieces) {
      const pieceWidth = this.measureWord(piece, fontSize, bold)
      const nextWidth = current === '' ? pieceWidth : currentWidth + spaceWidth + pieceWidth
      if (current !== '' && nextWidth > maxWidth) {
        lines.push(current)
        current = piece
        currentWidth = pieceWidth
      } else {
        current = current === '' ? piece : `${current} ${piece}`
        currentWidth = nextWidth
      }
    }
    if (current !== '') lines.push(current)
    return lines
  }

  /** Lays one raw line out at a fixed left edge and width with the given alignment. */
  private placeLine(
    text: string,
    x: number,
    topY: number,
    maxWidth: number,
    fontSize: number,
    bold: boolean,
    align: 'left' | 'center' | 'right',
    lines: PlacedLine[],
  ): number {
    const runs = this.visualRunsForLine(text, fontSize, bold)
    if (runs.length === 0) return 0
    const totalWidth = runs.reduce((sum, run) => sum + run.width, 0)
    let cursor =
      align === 'center'
        ? x + Math.max(0, (maxWidth - totalWidth) / 2)
        : align === 'right'
          ? x + Math.max(0, maxWidth - totalWidth)
          : x
    const maxAscender = Math.max(...runs.map((run) => this.fontInfo[run.fontKey].ascender))
    const placed: PlacedLine = {
      runs: [],
      topY,
      fontSize,
      maxAscender,
    }
    for (const run of runs) {
      if (!run.isSpace) {
        placed.runs.push({ text: run.text, fontKey: run.fontKey, x: cursor })
      }
      cursor += run.width
    }
    lines.push(placed)
    return maxAscender / 1000 * fontSize
  }

  /** Lays every row of the ticket into the certified width. */
  layout(rows: readonly TicketRow[], width: number): TicketLayout {
    const lines: PlacedLine[] = []
    const rules: number[] = []
    const leftX = TICKET_MARGIN
    const leftWidth = width - TICKET_MARGIN * 2
    const columnWidth = (leftWidth - TICKET_GUTTER) / 2
    const rightX = leftX + columnWidth + TICKET_GUTTER
    let y = 0
    for (const row of rows) {
      switch (row.kind) {
        case 'gap': {
          y += row.height
          break
        }
        case 'rule': {
          y += 2
          rules.push(y)
          y += 4
          break
        }
        case 'text': {
          const wrapped = this.wrapParagraph(row.text, leftWidth, row.size, row.bold === true)
          if (wrapped.length === 0) y += row.size * 0.6
          for (const line of wrapped) {
            const ascenderPx = this.placeLine(line, leftX, y, leftWidth, row.size, row.bold === true, row.align, lines)
            y += Math.max(ascenderPx, row.size * 0.6) + row.size * 0.35
          }
          break
        }
        case 'columns': {
          const leftLines = this.wrapParagraph(row.left, columnWidth, row.size, row.bold === true)
          const rightLines = this.wrapParagraph(row.right, columnWidth, row.size, row.bold === true)
          const lineCount = Math.max(leftLines.length, rightLines.length, 1)
          for (let index = 0; index < lineCount; index += 1) {
            const lineTop = y
            const leftLine = leftLines[index]
            const rightLine = rightLines[index]
            const ascenders: number[] = []
            if (leftLine !== undefined) {
              ascenders.push(this.placeLine(leftLine, leftX, lineTop, columnWidth, row.size, row.bold === true, 'left', lines))
            }
            if (rightLine !== undefined) {
              ascenders.push(this.placeLine(rightLine, rightX, lineTop, columnWidth, row.size, row.bold === true, 'right', lines))
            }
            const lineHeight = Math.max(row.size * 0.6, ...ascenders) + row.size * 0.35
            y += lineHeight
          }
          break
        }
      }
    }
    return { width, height: Math.ceil(y) + TICKET_MARGIN, lines, rules }
  }

  /** The PDF of one laid-out ticket: one page, shaped text, no metadata. */
  renderPdf(layout: TicketLayout): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      try {
        const doc = new PDFDocument({
          size: [layout.width, layout.height],
          margin: 0,
          autoFirstPage: true,
          compress: true,
          font: '',
          info: {},
        })
        const buffers = fontBuffers()
        doc.registerFont('arRegular', buffers.arRegular)
        doc.registerFont('arBold', buffers.arBold)
        doc.registerFont('enRegular', buffers.enRegular)
        doc.registerFont('enBold', buffers.enBold)
        const chunks: Buffer[] = []
        doc.on('data', (chunk: Buffer) => chunks.push(chunk))
        doc.on('end', () => resolve(Buffer.concat(chunks)))
        doc.on('error', (error: unknown) => reject(new MobilePrintOutputError('PDF rendering failed', error)))
        for (const line of layout.lines) {
          for (const run of line.runs) {
            const ascender = this.fontInfo[run.fontKey].ascender
            const drawY = line.topY + ((line.maxAscender - ascender) / 1000) * line.fontSize
            doc.font(run.fontKey).fontSize(line.fontSize).fillColor('#000000')
            doc.text(run.text, run.x, drawY, { lineBreak: false })
          }
        }
        for (const ruleY of layout.rules) {
          doc.moveTo(TICKET_MARGIN, ruleY)
            .lineTo(layout.width - TICKET_MARGIN, ruleY)
            .lineWidth(1)
            .strokeColor('#000000')
            .stroke()
        }
        doc.end()
      } catch (error) {
        reject(new MobilePrintOutputError('PDF rendering failed', error))
      }
    })
  }

  /** The glyph outlines of one visual run, placed on the shared baseline of its line. */
  private runPaths(run: { text: string; fontKey: FontKey; x: number }, baselineY: number, fontSize: number): string[] {
    const font = this.internalFonts.get(run.fontKey)
    if (!font) throw new MobilePrintOutputError(`Print font unavailable: ${run.fontKey}`)
    const scale = fontSize / font.unitsPerEm
    const laid = font.layout(run.text)
    const parts: string[] = []
    let cursor = run.x
    for (let index = 0; index < laid.glyphs.length; index += 1) {
      const glyph = laid.glyphs[index]
      const position = laid.positions[index]
      const path = glyph?.path?.toSVG()
      if (path) {
        const tx = cursor + position.xOffset * scale
        const ty = baselineY - position.yOffset * scale
        parts.push(
          `<path transform="translate(${tx.toFixed(2)},${ty.toFixed(2)}) scale(${scale.toFixed(6)},${(-scale).toFixed(6)})" d="${path}"/>`,
        )
      }
      cursor += position.xAdvance * scale
    }
    return parts
  }

  /**
   * The monochrome 1-bit raster of one laid-out ticket at the certified dot
   * width: black = 1, MSB first, packed rows. The decoded bitmap is bounded
   * by the profile height and the 2 MiB budget of the contract.
   */
  async renderRaster(layout: TicketLayout, dots: number): Promise<{ data: string; width: number; height: number }> {
    if (layout.height > MOBILE_PRINT_MAX_HEIGHT_DOTS) {
      throw new MobilePrintOutputError(`Ticket height ${layout.height} exceeds the ${MOBILE_PRINT_MAX_HEIGHT_DOTS} dot bound`)
    }
    const groups: string[] = []
    for (const line of layout.lines) {
      const baselineY = line.topY + line.maxAscender / 1000 * line.fontSize
      for (const run of line.runs) {
        groups.push(...this.runPaths(run, baselineY, line.fontSize))
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}">` +
      `<rect width="${layout.width}" height="${layout.height}" fill="#ffffff"/>` +
      `<g fill="#000000">${groups.join('')}</g>` +
      (layout.rules.length
        ? `<g stroke="#000000" stroke-width="1">${layout.rules
            .map((ruleY) => `<line x1="${TICKET_MARGIN}" y1="${ruleY}" x2="${layout.width - TICKET_MARGIN}" y2="${ruleY}"/>`)
            .join('')}</g>`
        : '') +
      '</svg>'
    const image = await sharp(Buffer.from(svg))
      .resize(dots, layout.height, { fit: 'fill' })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const height = image.info.height
    const bytesPerRow = Math.ceil(dots / 8)
    const packed = Buffer.alloc(bytesPerRow * height)
    for (let row = 0; row < height; row += 1) {
      const rowBase = row * dots
      const rowOffset = row * bytesPerRow
      for (let dot = 0; dot < dots; dot += 1) {
        if (image.data[rowBase + dot] < 128) {
          packed[rowOffset + (dot >> 3)] |= 0x80 >> (dot & 7)
        }
      }
    }
    if (packed.length > MOBILE_PRINT_MAX_DECODED_BYTES) {
      throw new MobilePrintOutputError(`Raster payload ${packed.length} bytes exceeds the 2 MiB bound`)
    }
    return { data: packed.toString('base64'), width: dots, height }
  }
}

let composer: TicketComposer | null = null

function sharedComposer(): TicketComposer {
  composer ??= new TicketComposer()
  return composer
}

export interface PreparedTicketOutput {
  format: 'raster' | 'pdf'
  data: string
  width: number
  height: number
}

/** The prepared output of one claimed document for one destination profile. */
export async function prepareTicketOutput(
  rows: readonly TicketRow[],
  transport: 'lan' | 'bluetooth' | 'system' | 'pdf',
  printableDots: number | null,
): Promise<PreparedTicketOutput> {
  const composer = sharedComposer()
  try {
    if (transport === 'lan' || transport === 'bluetooth') {
      if (!printableDots) throw new MobilePrintOutputError('Thermal destination without a printable dot width')
      const layout = composer.layout(rows, printableDots)
      const raster = await composer.renderRaster(layout, printableDots)
      return { format: 'raster', ...raster }
    }
    const layout = composer.layout(rows, printableDots ?? 384)
    const pdf = await composer.renderPdf(layout)
    if (pdf.length > MOBILE_PRINT_MAX_DECODED_BYTES) {
      throw new MobilePrintOutputError(`PDF payload ${pdf.length} bytes exceeds the 2 MiB bound`)
    }
    // The system and PDF transports carry the real document; the device
    // renders it at its own size, so the contract fixes the fields at 0.
    return { format: 'pdf', data: pdf.toString('base64'), width: 0, height: 0 }
  } catch (error) {
    if (error instanceof MobilePrintOutputError) throw error
    throw new MobilePrintOutputError('Ticket output rendering failed', error)
  }
}
