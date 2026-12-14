/**
 * @jest-environment jsdom
 */

import {
  buildPrintStyles,
  buildStandaloneDocument,
  executePrint,
  resolvePrintLocale,
} from '@/lib/print/print-executor'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'

describe('the standalone document of a print', () => {
  it('writes an Arabic document from right to left', () => {
    const html = buildStandaloneDocument('فاتورة', 'body { color: #000; }', '<p>المحتوى</p>', 'ar')

    expect(html).toContain('<html lang="ar" dir="rtl">')
    expect(html).toContain('<meta charset="utf-8">')
    expect(html).toContain('<title>فاتورة</title>')
    expect(html).toContain('<p>المحتوى</p>')
  })

  it('writes an English document from left to right', () => {
    const html = buildStandaloneDocument('Invoice', 'body { color: #000; }', '<p>Content</p>', 'en')

    expect(html).toContain('<html lang="en" dir="ltr">')
    expect(html).toContain('<meta charset="utf-8">')
    expect(html).toContain('<title>Invoice</title>')
  })

  it('keeps a fragment that says its own direction', () => {
    const html = buildStandaloneDocument(
      'Labels',
      '',
      '<div class="labels-grid" dir="ltr"><div>1</div></div>',
      'ar'
    )

    expect(html).toContain('<html lang="ar" dir="rtl">')
    expect(html).toContain('<div class="labels-grid" dir="ltr">')
  })
})

describe('the styles of a print', () => {
  const styles = buildPrintStyles(DEFAULT_PRINT_SETTINGS.receipt, 80, 297)

  it('aligns the headings and the cells at the start of the writing direction', () => {
    expect(styles).toContain('th, td {')
    expect(styles).toMatch(/th, td {[^}]*text-align: start;/)
    expect(styles).toContain('.text-start { text-align: start; }')
    expect(styles).toContain('.text-end { text-align: end; }')
    expect(styles).toContain('.text-center { text-align: center; }')
  })

  it('does not align the cells physically', () => {
    expect(styles).not.toContain('.text-right')
    expect(styles).not.toContain('.text-left')
    expect(styles).not.toMatch(/th, td {[^}]*text-align: left;/)
  })

  it('puts the totals at the end of the writing direction', () => {
    expect(styles).toContain('.justify-end { justify-content: end; }')
  })

  it('keeps the margins of the paper physical', () => {
    expect(styles).toContain('margin: 5mm 5mm 5mm 5mm;')
    expect(styles).toContain('size: 80mm 297mm;')
  })
})

describe('the language of a print', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('lang')
  })

  it('takes the language the caller names', () => {
    document.documentElement.setAttribute('lang', 'en')
    expect(resolvePrintLocale('ar')).toBe('ar')
  })

  it('takes the language of the page when the caller names none', () => {
    document.documentElement.setAttribute('lang', 'ar')
    expect(resolvePrintLocale()).toBe('ar')
  })

  it('falls back to Arabic when the page names no language it knows', () => {
    document.documentElement.setAttribute('lang', 'fr')
    expect(resolvePrintLocale()).toBe('ar')
  })

  it('falls back to Arabic when there is no page at all', () => {
    expect(resolvePrintLocale('de')).toBe('ar')
  })
})

describe('the execution of a print (station 2.7h)', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('does not replay a manual invocation with an uncertain outcome', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null)
    const pending = executePrint('Kitchen', '', 'Batch', 'en')
    const frame = document.body.lastElementChild as HTMLIFrameElement
    frame.contentWindow!.focus = jest.fn()
    frame.contentWindow!.print = () => { throw new Error('uncertain') }
    expect(await pending).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('writes the composed content and the captured language into the printed frame', async () => {
    const printed = await executePrint(
      'فاتورة',
      'body { color: #000; }',
      '<p>المحتوى</p>',
      'ar'
    )

    expect(printed).toBe(true)

    const frame = document.body.querySelector('iframe')
    expect(frame).not.toBeNull()

    const html = frame?.contentDocument?.documentElement.outerHTML ?? ''
    expect(html).toContain('lang="ar"')
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('<p>المحتوى</p>')
    expect(html).toContain('<title>فاتورة</title>')
  })

  it('writes the same document into the popup when the frame is not available', async () => {
    const written: string[] = []
    const fakeWindow = {
      document: {
        write: (html: string) => {
          written.push(html)
        },
        close: jest.fn(),
      },
    }

    jest.spyOn(window, 'open').mockImplementation(
      () => fakeWindow as unknown as Window
    )

    const createElement = document.createElement.bind(document)
    jest.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'iframe') {
        return {
          style: { cssText: '' },
          setAttribute: jest.fn(),
          contentDocument: null,
          contentWindow: null,
          parentNode: null,
        } as unknown as HTMLElement
      }
      return createElement(tag)
    })

    const printed = await executePrint(
      'فاتورة',
      'body { color: #000; }',
      '<p>المحتوى</p>',
      'ar'
    )

    expect(printed).toBe(true)
    expect(written).toHaveLength(1)
    expect(written[0]).toContain('lang="ar"')
    expect(written[0]).toContain('dir="rtl"')
    expect(written[0]).toContain('<p>المحتوى</p>')
    expect(written[0]).toContain('<title>فاتورة</title>')
  })
})

