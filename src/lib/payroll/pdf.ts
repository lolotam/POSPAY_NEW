import 'server-only'
import fs from 'node:fs'
import path from 'node:path'
import PDFDocument from 'pdfkit'
import bidiFactory from 'bidi-js'
import type {
  PayslipComponentProjection,
  PayslipLocale,
  PayslipProjection,
} from './payslip'
import { displayMoney } from '@/lib/utils/money-values'
import { toMinor } from '@/lib/money'

// The private bilingual payslip renderer (033 T065 / 032 T038).
//
// It embeds only the bundled static OFL Noto fonts under public/fonts: no
// Inter, no standard PDF Helvetica, no network. Arabic shaping, mirrored
// brackets, LTR-isolated values, punctuation font fallback and baseline
// alignment follow the recorded OQ-07 offline proof. Every failure rejects
// without exposing partial PDF bytes.

const bidi = bidiFactory()

const FONT_KEYS = ['arRegular', 'arBold', 'enRegular', 'enBold'] as const
type FontKey = (typeof FONT_KEYS)[number]

const FONT_FILES: Record<FontKey, readonly [string, string]> = {
  arRegular: ['noto-sans-arabic', 'NotoSansArabic-Regular.ttf'],
  arBold: ['noto-sans-arabic', 'NotoSansArabic-Bold.ttf'],
  enRegular: ['noto-sans', 'NotoSans-Regular.ttf'],
  enBold: ['noto-sans', 'NotoSans-Bold.ttf'],
}

const BIDI_CONTROL_CHARS = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/
const BIDI_CONTROLS_GLOBAL = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g
const LTR_TOKEN_PATTERN =
  /\d{4}-\d{2}-\d{2}\s*[-–—]\s*\d{4}-\d{2}-\d{2}|[A-Za-z][A-Za-z0-9.,:/+\-_]*(?: [A-Za-z0-9][A-Za-z0-9.,:/+\-_]*)*|[+-]?\d[A-Za-z0-9.,:/+\-_]*/g

const PAGE_MARGIN = 40

export class PayslipPdfError extends Error {
  readonly cause?: unknown

  constructor(message: string, cause?: unknown) {
    super(message)
    this.name = 'PayslipPdfError'
    this.cause = cause
  }
}

interface PdfkitInternalFont {
  ascender: number
  font: {
    hasGlyphForCodePoint(codePoint: number): boolean
  }
}

interface FontMetrics {
  ascender: number
  hasGlyph(codePoint: number): boolean
}

interface VisualRun {
  text: string
  fontKey: FontKey
  width: number
  isSpace: boolean
}

interface WordRun {
  text: string
  fontKey: FontKey
}

interface ParagraphOptions {
  fontSize: number
  bold?: boolean
  align?: 'left' | 'center' | 'right'
  color?: string
  lineHeight?: number
}

interface TableRow {
  name: string
  abbreviation: string
  amount: string
  bold?: boolean
  background?: string
  nameColor?: string
  amountColor?: string
}

interface TableColumn {
  kind: 'component' | 'abbreviation' | 'amount'
  x: number
  width: number
  align: 'left' | 'center' | 'right'
}

interface Labels {
  title: string
  company: string
  employee: string
  slipNo: string
  period: string
  currency: string
  workingDays: string
  paymentDays: string
  baseSalary: string
  adjustments: string
  absenceReduction: string
  unpaidReduction: string
  overtimePay: string
  earnings: string
  deductions: string
  employerContributions: string
  component: string
  abbreviation: string
  amount: string
  totalEarnings: string
  totalDeductions: string
  totalEmployerContributions: string
  commission: string
  advanceRecovery: string
  advanceRemaining: string
  netPay: string
  statutory: string
  page: string
}

const LABELS: Record<PayslipLocale, Labels> = {
  en: {
    title: 'Salary Slip',
    company: 'Company:',
    employee: 'Employee:',
    slipNo: 'Slip No:',
    period: 'Period:',
    currency: 'Currency:',
    workingDays: 'Working Days:',
    paymentDays: 'Payment Days:',
    baseSalary: 'Base Salary:',
    adjustments: 'Adjustments',
    absenceReduction: 'Confirmed absence reduction',
    unpaidReduction: 'Approved unpaid leave reduction',
    overtimePay: 'Approved overtime pay',
    earnings: 'Earnings',
    deductions: 'Deductions',
    employerContributions: 'Employer Contributions',
    component: 'Component',
    abbreviation: 'Abbreviation',
    amount: 'Amount',
    totalEarnings: 'Total Earnings (Gross Pay)',
    totalDeductions: 'Total Deductions',
    totalEmployerContributions: 'Total Employer Contributions',
    commission: 'Commission',
    advanceRecovery: 'Advance Recovery',
    advanceRemaining: 'Remaining advance balance',
    netPay: 'Net Pay',
    statutory: '(Statutory)',
    page: 'Page',
  },
  ar: {
    title: 'قسيمة الراتب',
    company: 'الشركة:',
    employee: 'الموظف:',
    slipNo: 'رقم القسيمة:',
    period: 'الفترة:',
    currency: 'العملة:',
    workingDays: 'أيام العمل:',
    paymentDays: 'أيام الدفع:',
    baseSalary: 'الراتب الأساسي:',
    adjustments: 'التعديلات',
    absenceReduction: 'خصم الغياب المؤكّد',
    unpaidReduction: 'خصم الإجازة غير المدفوعة المعتمدة',
    overtimePay: 'أجر العمل الإضافي المعتمد',
    earnings: 'المستحقات',
    deductions: 'الخصومات',
    employerContributions: 'مساهمات صاحب العمل',
    component: 'البند',
    abbreviation: 'الاختصار',
    amount: 'المبلغ',
    totalEarnings: 'إجمالي المستحقات (إجمالي الراتب)',
    totalDeductions: 'إجمالي الخصومات',
    totalEmployerContributions: 'إجمالي مساهمات صاحب العمل',
    commission: 'العمولة',
    advanceRecovery: 'استرداد السلفة',
    advanceRemaining: 'رصيد السلفة المتبقي',
    netPay: 'صافي الراتب',
    statutory: '(نظامي)',
    page: 'صفحة',
  },
}

// Turbopack's node file trace resolves the bundled fonts only when each path
// reaches fs.statSync / fs.readFileSync as a static literal. The four reads
// are spelled out for that reason: do not fold them into a loop or a helper
// that takes the path as a parameter, or the build reports a <dynamic> glob
// warning again.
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
    throw new PayslipPdfError('Missing payslip font: noto-sans-arabic/NotoSansArabic-Regular.ttf')
  }
  let arRegular: Buffer
  try {
    arRegular = fs.readFileSync(arRegularPath)
  } catch (error) {
    throw new PayslipPdfError('Failed to read payslip font: noto-sans-arabic/NotoSansArabic-Regular.ttf', error)
  }

  let arBoldIsFile = false
  try {
    arBoldIsFile = fs.statSync(arBoldPath).isFile()
  } catch {
    arBoldIsFile = false
  }
  if (!arBoldIsFile) {
    throw new PayslipPdfError('Missing payslip font: noto-sans-arabic/NotoSansArabic-Bold.ttf')
  }
  let arBold: Buffer
  try {
    arBold = fs.readFileSync(arBoldPath)
  } catch (error) {
    throw new PayslipPdfError('Failed to read payslip font: noto-sans-arabic/NotoSansArabic-Bold.ttf', error)
  }

  let enRegularIsFile = false
  try {
    enRegularIsFile = fs.statSync(enRegularPath).isFile()
  } catch {
    enRegularIsFile = false
  }
  if (!enRegularIsFile) {
    throw new PayslipPdfError('Missing payslip font: noto-sans/NotoSans-Regular.ttf')
  }
  let enRegular: Buffer
  try {
    enRegular = fs.readFileSync(enRegularPath)
  } catch (error) {
    throw new PayslipPdfError('Failed to read payslip font: noto-sans/NotoSans-Regular.ttf', error)
  }

  let enBoldIsFile = false
  try {
    enBoldIsFile = fs.statSync(enBoldPath).isFile()
  } catch {
    enBoldIsFile = false
  }
  if (!enBoldIsFile) {
    throw new PayslipPdfError('Missing payslip font: noto-sans/NotoSans-Bold.ttf')
  }
  let enBold: Buffer
  try {
    enBold = fs.readFileSync(enBoldPath)
  } catch (error) {
    throw new PayslipPdfError('Failed to read payslip font: noto-sans/NotoSans-Bold.ttf', error)
  }

  return { arRegular, arBold, enRegular, enBold }
}

// Every path here comes from an explicit caller-supplied `opts.fontsDir`
// override, so each dynamic path is marked turbopackIgnore. Turbopack's node
// file trace then skips it instead of emitting a whole-project <dynamic> glob
// warning; the bundled fonts go through loadBundledFontBuffers instead.
function loadCustomFontBuffers(fontsDir: string): Record<FontKey, Buffer> {
  const buffers = {} as Record<FontKey, Buffer>
  for (const key of FONT_KEYS) {
    const [folder, file] = FONT_FILES[key]
    const fullPath = path.join(/*turbopackIgnore: true*/ fontsDir, folder, file)
    let isFile = false
    try {
      isFile = fs.statSync(/*turbopackIgnore: true*/ fullPath).isFile()
    } catch {
      isFile = false
    }
    if (!isFile) {
      throw new PayslipPdfError(`Missing payslip font: ${folder}/${file}`)
    }
    try {
      buffers[key] = fs.readFileSync(/*turbopackIgnore: true*/ fullPath)
    } catch (error) {
      throw new PayslipPdfError(`Failed to read payslip font: ${folder}/${file}`, error)
    }
  }
  return buffers
}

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

function moneyText(value: string, currency: string): string {
  return displayMoney(value, currency, { locale: 'en-US' })
}

function isNonZeroMoney(value: string, currency: string): boolean {
  try {
    return toMinor(value, currency) !== BigInt(0)
  } catch {
    return false
  }
}

export function selectPayslipTableComponents(
  components: ReadonlyArray<PayslipComponentProjection>,
): {
  earnings: PayslipComponentProjection[]
  deductions: PayslipComponentProjection[]
  employerContributions: PayslipComponentProjection[]
} {
  return {
    earnings: components.filter(
      (component) =>
        component.componentType === 'earning' &&
        !component.isPayableByEmployer &&
        !component.doNotIncludeInTotal,
    ),
    deductions: components.filter(
      (component) =>
        component.componentType === 'deduction' &&
        !component.isPayableByEmployer &&
        !component.doNotIncludeInTotal,
    ),
    employerContributions: components.filter((component) => component.isPayableByEmployer),
  }
}

class PayslipRenderer {
  private readonly doc: PDFKit.PDFDocument
  private readonly projection: PayslipProjection
  private readonly locale: PayslipLocale
  private readonly isRtl: boolean
  private readonly labels: Labels
  private readonly pageWidth: number
  private readonly contentWidth: number
  private readonly contentLeft: number
  private readonly bottomLimit: number
  private readonly fontInfo: Record<FontKey, FontMetrics>
  private readonly widthCache = new Map<string, number>()
  private y: number

  constructor(
    doc: PDFKit.PDFDocument,
    projection: PayslipProjection,
    locale: PayslipLocale,
    fontBuffers: Record<FontKey, Buffer>,
  ) {
    this.doc = doc
    this.projection = projection
    this.locale = locale
    this.isRtl = locale === 'ar'
    this.labels = LABELS[locale]
    this.pageWidth = doc.page.width
    this.contentLeft = PAGE_MARGIN
    this.contentWidth = this.pageWidth - PAGE_MARGIN * 2
    this.bottomLimit = doc.page.height - PAGE_MARGIN - 26
    this.y = PAGE_MARGIN

    doc.registerFont('arRegular', fontBuffers.arRegular)
    doc.registerFont('arBold', fontBuffers.arBold)
    doc.registerFont('enRegular', fontBuffers.enRegular)
    doc.registerFont('enBold', fontBuffers.enBold)

    const fontInfo = {} as Record<FontKey, FontMetrics>
    for (const key of FONT_KEYS) {
      doc.font(key)
      const internal = (doc as unknown as { _font?: PdfkitInternalFont })._font
      if (
        !internal ||
        typeof internal.ascender !== 'number' ||
        !internal.font ||
        typeof internal.font.hasGlyphForCodePoint !== 'function'
      ) {
        throw new PayslipPdfError(`Font metadata unavailable: ${key}`)
      }
      const fontRef = internal.font
      fontInfo[key] = {
        ascender: internal.ascender,
        hasGlyph: (codePoint: number) => fontRef.hasGlyphForCodePoint(codePoint),
      }
    }
    this.fontInfo = fontInfo
  }

  render(): void {
    this.drawHeaderBanner()
    this.drawAdjustments()
    this.drawSummaryTables()
    this.drawNetPay()
    this.drawFooters()
    this.embedAllFontWeights()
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

  private fontSubruns(token: string, bold: boolean): WordRun[] {
    const subruns: WordRun[] = []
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

  private makeRun(text: string, fontKey: FontKey, fontSize: number, isSpace: boolean): VisualRun {
    return {
      text,
      fontKey,
      width: this.measureRun(fontKey, fontSize, text),
      isSpace,
    }
  }

  private spaceRun(fontSize: number): VisualRun {
    return this.makeRun(' ', 'enRegular', fontSize, true)
  }

  private visualRunsForLine(
    rawLine: string,
    fontSize: number,
    bold: boolean,
  ): VisualRun[] {
    const baseDir = this.isRtl ? 'rtl' : 'ltr'
    const prepared = isolateLtrTokens(stripBidiControls(rawLine))
    const levelsResult = bidi.getEmbeddingLevels(prepared, baseDir)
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
          runs.push(this.spaceRun(fontSize))
          continue
        }
        const subruns = this.fontSubruns(token, bold)
        const visualSubruns = rtl ? [...subruns].reverse() : subruns
        for (const subrun of visualSubruns) {
          runs.push(this.makeRun(subrun.text, subrun.fontKey, fontSize, false))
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
    return this.visualRunsForLine(word, fontSize, bold).reduce(
      (sum, run) => sum + run.width,
      0,
    )
  }

  private breakOversizeWord(
    word: string,
    maxWidth: number,
    fontSize: number,
    bold: boolean,
  ): string[] {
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

  private wrapParagraph(
    text: string,
    maxWidth: number,
    fontSize: number,
    bold: boolean,
  ): string[] {
    const normalized = text.replace(/\s+/g, ' ').trim()
    if (normalized === '') return ['']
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
    return lines.length > 0 ? lines : ['']
  }

  private drawVisualLine(
    line: string,
    x: number,
    y: number,
    maxWidth: number,
    align: 'left' | 'center' | 'right',
    fontSize: number,
    bold: boolean,
    color: string,
  ): void {
    const runs = this.visualRunsForLine(line, fontSize, bold)
    const totalWidth = runs.reduce((sum, run) => sum + run.width, 0)
    let cursor =
      align === 'center'
        ? x + Math.max(0, (maxWidth - totalWidth) / 2)
        : align === 'right'
          ? x + Math.max(0, maxWidth - totalWidth)
          : x
    const maxAscender = runs.length > 0
      ? Math.max(...runs.map((run) => this.fontInfo[run.fontKey].ascender))
      : this.fontInfo.enRegular.ascender

    for (const run of runs) {
      if (!run.isSpace) {
        const ascender = this.fontInfo[run.fontKey].ascender
        const drawY = y + ((maxAscender - ascender) / 1000) * fontSize
        this.doc
          .font(run.fontKey)
          .fontSize(fontSize)
          .fillColor(color)
        this.doc.text(run.text, cursor, drawY, { lineBreak: false })
      }
      cursor += run.width
    }
  }

  private drawParagraph(
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    options: ParagraphOptions,
  ): number {
    const {
      fontSize,
      bold = false,
      align = this.isRtl ? 'right' : 'left',
      color = '#111827',
      lineHeight = fontSize * 1.45,
    } = options
    const lines = this.wrapParagraph(text, maxWidth, fontSize, bold)
    for (let index = 0; index < lines.length; index += 1) {
      this.drawVisualLine(
        lines[index],
        x,
        y + index * lineHeight,
        maxWidth,
        align,
        fontSize,
        bold,
        color,
      )
    }
    return lines.length * lineHeight
  }

  private ensureSpace(height: number): void {
    if (this.y + height > this.bottomLimit) {
      this.doc.addPage()
      this.drawHeaderBanner()
    }
  }

  private drawHeaderBanner(): void {
    this.y = PAGE_MARGIN
    const align = this.isRtl ? 'right' : 'left'
    this.y += this.drawParagraph(
      this.projection.companyName,
      this.contentLeft,
      this.y,
      this.contentWidth,
      { fontSize: 14, bold: true, align, color: '#111827' },
    ) + 2
    this.y += this.drawParagraph(
      this.labels.title,
      this.contentLeft,
      this.y,
      this.contentWidth,
      { fontSize: 10.5, bold: true, align, color: '#374151' },
    ) + 5

    const metaLines = [
      `${this.labels.slipNo} ${this.projection.slipNo}`,
      `${this.labels.employee} ${this.projection.employeeName}`,
      `${this.labels.period} ${this.projection.startDate} - ${this.projection.endDate}`,
      `${this.labels.currency} ${this.projection.currency}   ${this.labels.workingDays} ${this.projection.totalWorkingDays}   ${this.labels.paymentDays} ${this.projection.paymentDays}`,
      `${this.labels.baseSalary} ${moneyText(this.projection.baseSalary, this.projection.currency)}`,
    ]
    for (const line of metaLines) {
      this.y += this.drawParagraph(
        line,
        this.contentLeft,
        this.y,
        this.contentWidth,
        { fontSize: 9.2, align, color: '#374151' },
      ) + 1
    }
    this.doc
      .moveTo(this.contentLeft, this.y + 3)
      .lineTo(this.contentLeft + this.contentWidth, this.y + 3)
      .lineWidth(0.8)
      .strokeColor('#d1d5db')
      .stroke()
    this.y += 10
  }

  private drawAdjustments(): void {
    const { adjustments, currency } = this.projection
    const entries = [
      { label: this.labels.absenceReduction, value: adjustments.absenceReduction },
      { label: this.labels.unpaidReduction, value: adjustments.unpaidReduction },
      { label: this.labels.overtimePay, value: adjustments.overtimePay },
    ].filter((entry) => isNonZeroMoney(entry.value, currency))
    if (entries.length === 0) return

    this.ensureSpace(20 + entries.length * 16)
    this.y += this.drawParagraph(
      this.labels.adjustments,
      this.contentLeft,
      this.y,
      this.contentWidth,
      { fontSize: 10.5, bold: true, align: this.isRtl ? 'right' : 'left', color: '#374151' },
    ) + 3
    for (const entry of entries) {
      this.ensureSpace(16)
      this.y += this.drawParagraph(
        `${entry.label} ${moneyText(entry.value, currency)}`,
        this.contentLeft + 8,
        this.y,
        this.contentWidth - 16,
        { fontSize: 9.2, align: this.isRtl ? 'right' : 'left', color: '#374151' },
      ) + 2
    }
    this.y += 4
  }

  private tableColumns(): TableColumn[] {
    const logical: Array<{ kind: TableColumn['kind']; fraction: number }> = [
      { kind: 'component', fraction: 0.46 },
      { kind: 'abbreviation', fraction: 0.2 },
      { kind: 'amount', fraction: 0.34 },
    ]
    const ordered = this.isRtl ? [...logical].reverse() : logical
    let x = this.contentLeft
    return ordered.map((column) => {
      const width = this.contentWidth * column.fraction
      const align: TableColumn['align'] =
        column.kind === 'amount'
          ? this.isRtl ? 'left' : 'right'
          : column.kind === 'component'
            ? this.isRtl ? 'right' : 'left'
            : 'center'
      const result: TableColumn = { kind: column.kind, x, width, align }
      x += width
      return result
    })
  }

  private cellText(row: TableRow, kind: TableColumn['kind']): string {
    if (kind === 'component') return row.name
    if (kind === 'abbreviation') return row.abbreviation
    return row.amount
  }

  private drawSectionBand(title: string, columns: TableColumn[]): void {
    const bandHeight = 22
    this.ensureSpace(bandHeight + 20)
    this.doc
      .save()
      .rect(this.contentLeft, this.y, this.contentWidth, bandHeight)
      .fill('#eef2ff')
      .restore()
    this.drawParagraph(title, this.contentLeft + 6, this.y + 5, this.contentWidth - 12, {
      fontSize: 10,
      bold: true,
      align: this.isRtl ? 'right' : 'left',
      color: '#1f2937',
    })
    this.y += bandHeight

    const headerHeight = 20
    this.doc
      .save()
      .rect(this.contentLeft, this.y, this.contentWidth, headerHeight)
      .fill('#f9fafb')
      .restore()
    for (const column of columns) {
      const heading =
        column.kind === 'component'
          ? this.labels.component
          : column.kind === 'abbreviation'
            ? this.labels.abbreviation
            : this.labels.amount
      this.drawParagraph(heading, column.x + 5, this.y + 4, column.width - 10, {
        fontSize: 8.3,
        bold: true,
        align: column.align,
        color: '#4b5563',
      })
    }
    this.y += headerHeight
  }

  private drawTableSection(title: string, rows: TableRow[], footer?: TableRow): void {
    if (rows.length === 0 && !footer) return
    const columns = this.tableColumns()
    const fontSize = 9.2
    const lineHeight = fontSize * 1.4
    const cellPadding = 5
    const rowVerticalPadding = 3.2

    this.ensureSpace(42 + 22)
    this.drawSectionBand(title, columns)

    const drawRow = (row: TableRow, isFooter: boolean): void => {
      const isBold = isFooter || (row.bold ?? false)
      const wrapped = new Map<TableColumn['kind'], string[]>()
      let maxLines = 1
      for (const column of columns) {
        const text = this.cellText(row, column.kind)
        const lines = this.wrapParagraph(
          text,
          Math.max(10, column.width - cellPadding * 2),
          fontSize,
          isBold,
        )
        wrapped.set(column.kind, lines)
        if (lines.length > maxLines) maxLines = lines.length
      }
      const rowHeight = maxLines * lineHeight + rowVerticalPadding * 2
      if (this.y + rowHeight > this.bottomLimit) {
        this.doc.addPage()
        this.drawHeaderBanner()
        this.drawSectionBand(title, columns)
      }

      const background = isFooter ? '#f3f4f6' : row.background
      if (background) {
        this.doc
          .save()
          .rect(this.contentLeft, this.y, this.contentWidth, rowHeight)
          .fill(background)
          .restore()
      }
      for (const column of columns) {
        const lines = wrapped.get(column.kind) ?? ['']
        const textColor =
          column.kind === 'component'
            ? row.nameColor ?? '#111827'
            : column.kind === 'amount'
              ? row.amountColor ?? '#111827'
              : '#4b5563'
        for (let index = 0; index < lines.length; index += 1) {
          this.drawVisualLine(
            lines[index],
            column.x + cellPadding,
            this.y + rowVerticalPadding + index * lineHeight,
            Math.max(10, column.width - cellPadding * 2),
            column.align,
            fontSize,
            isBold,
            textColor,
          )
        }
      }
      this.doc
        .moveTo(this.contentLeft, this.y + rowHeight)
        .lineTo(this.contentLeft + this.contentWidth, this.y + rowHeight)
        .lineWidth(0.4)
        .strokeColor('#e5e7eb')
        .stroke()
      this.y += rowHeight
    }

    for (const row of rows) drawRow(row, false)
    if (footer) drawRow(footer, true)
    this.y += 8
  }

  private componentName(component: PayslipComponentProjection): string {
    return component.isStatutory
      ? `${component.componentName} ${this.labels.statutory}`
      : component.componentName
  }

  private drawSummaryTables(): void {
    const { projection, labels } = this
    const currency = projection.currency

    const { earnings, deductions, employerContributions } = selectPayslipTableComponents(
      projection.components,
    )

    const earningsRows: TableRow[] = earnings
      .map((component) => ({
        name: this.componentName(component),
        abbreviation: component.abbreviation,
        amount: moneyText(component.amount, currency),
      }))
    if (isNonZeroMoney(projection.commissionAmount, currency)) {
      earningsRows.push({
        name: labels.commission,
        abbreviation: 'COMM',
        amount: moneyText(projection.commissionAmount, currency),
        background: '#eff6ff',
      })
    }
    this.drawTableSection(labels.earnings, earningsRows, {
      name: labels.totalEarnings,
      abbreviation: '',
      amount: moneyText(projection.grossPay, currency),
    })

    const deductionRows: TableRow[] = deductions
      .map((component) => ({
        name: this.componentName(component),
        abbreviation: component.abbreviation,
        amount: moneyText(component.amount, currency),
        amountColor: '#b91c1c',
      }))
    if (isNonZeroMoney(projection.advanceDeduction, currency)) {
      deductionRows.push({
        name: labels.advanceRecovery,
        abbreviation: 'ADV',
        amount: moneyText(projection.advanceDeduction, currency),
        amountColor: '#b91c1c',
        background: '#fffbeb',
      })
    }
    if (projection.advanceRemainingBalance !== null) {
      deductionRows.push({
        name: labels.advanceRemaining,
        abbreviation: 'ADV',
        amount: moneyText(projection.advanceRemainingBalance, currency),
      })
    }
    this.drawTableSection(labels.deductions, deductionRows, {
      name: labels.totalDeductions,
      abbreviation: '',
      amount: moneyText(projection.totalDeductions, currency),
      amountColor: '#b91c1c',
    })

    const employerRows: TableRow[] = employerContributions
      .map((component) => ({
        name: this.componentName(component),
        abbreviation: component.abbreviation,
        amount: moneyText(component.amount, currency),
      }))
    if (employerRows.length > 0) {
      this.drawTableSection(labels.employerContributions, employerRows, {
        name: labels.totalEmployerContributions,
        abbreviation: '',
        amount: moneyText(projection.totalEmployerContributions, currency),
      })
    }
  }

  private drawNetPay(): void {
    const align = this.isRtl ? 'right' : 'left'
    const netText = `${this.labels.netPay} ${moneyText(this.projection.netPay, this.projection.currency)}`
    this.ensureSpace(42)
    this.doc
      .save()
      .rect(this.contentLeft, this.y, this.contentWidth, 34)
      .fill('#eff6ff')
      .restore()
    this.drawParagraph(netText, this.contentLeft + 10, this.y + 9, this.contentWidth - 20, {
      fontSize: 12,
      bold: true,
      align,
      color: '#1e3a8a',
    })
    this.y += 34
  }

  private drawFooters(): void {
    const range = this.doc.bufferedPageRange()
    for (let offset = 0; offset < range.count; offset += 1) {
      const pageIndex = range.start + offset
      this.doc.switchToPage(pageIndex)
      const footerY = this.doc.page.height - PAGE_MARGIN - 14
      const text = `${this.labels.page} ${offset + 1} / ${range.count}`
      this.drawParagraph(text, this.contentLeft, footerY, this.contentWidth, {
        fontSize: 8,
        align: 'center',
        color: '#6b7280',
      })
    }
  }

  private embedAllFontWeights(): void {
    // The offline proof requires every embedded family and weight to be part of
    // the generated document. Draw a sub-point white marker outside the content
    // margin so both families are always embedded without visible content.
    const markerY = this.doc.page.height - PAGE_MARGIN - 18
    const markers: Array<{ key: FontKey; char: string }> = [
      { key: 'arRegular', char: 'ا' },
      { key: 'arBold', char: 'ا' },
      { key: 'enRegular', char: 'A' },
      { key: 'enBold', char: 'A' },
    ]
    this.doc.save()
    this.doc.fillColor('#ffffff')
    markers.forEach((marker, index) => {
      this.doc
        .font(marker.key)
        .fontSize(0.5)
        .text(marker.char, 6 + index * 4, markerY, { lineBreak: false })
    })
    this.doc.restore()
  }
}

/**
 * Renders the frozen sanitized projection as an embedded-font PDF.
 *
 * Throws {@link PayslipPdfError} before resolving when any font is missing or
 * when the renderer or PDF stream fails, so no partial bytes are ever served.
 */
export async function renderPayslipPdf(
  projection: PayslipProjection,
  locale: PayslipLocale,
  opts: { fontsDir?: string } = {},
): Promise<Buffer> {
  const fontBuffers =
    opts.fontsDir !== undefined
      ? loadCustomFontBuffers(opts.fontsDir)
      : loadBundledFontBuffers()

  return await new Promise<Buffer>((resolve, reject) => {
    let settled = false
    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      reject(
        error instanceof PayslipPdfError
          ? error
          : new PayslipPdfError('Failed to generate salary slip PDF', error),
      )
    }

    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: PAGE_MARGIN,
        bufferPages: true,
        font: '',
        info: {
          Title: locale === 'ar'
            ? `قسيمة الراتب ${projection.slipNo}`
            : `Salary Slip ${projection.slipNo}`,
          Author: 'POSPAY',
        },
      })

      const chunks: Buffer[] = []
      doc.on('data', (chunk: Buffer | Uint8Array) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      })
      doc.on('error', fail)
      doc.on('end', () => {
        if (settled) return
        try {
          const pdf = Buffer.concat(chunks)
          if (
            pdf.length < 8 ||
            pdf.subarray(0, 7).toString('latin1') !== '%PDF-1.'
          ) {
            fail(new PayslipPdfError('Invalid PDF output'))
            return
          }
          settled = true
          resolve(pdf)
        } catch (error) {
          fail(error)
        }
      })

      const renderer = new PayslipRenderer(doc, projection, locale, fontBuffers)
      renderer.render()
      doc.end()
    } catch (error) {
      fail(error)
    }
  })
}
