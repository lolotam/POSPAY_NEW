import { buildPrintStyles, executePrint } from './print-executor'
import { PAPER_SIZES, type PrintSettings } from './types'
import type { AppLocale } from '@/i18n/config'

export async function printPrepared(title: string, html: string, locale: AppLocale, settings: PrintSettings, automatic = false) {
  if (!html.trim()) return false
  const { width, height } = PAPER_SIZES[settings.paperSize]
  const landscape = settings.orientation === 'landscape'
  const styles = buildPrintStyles(settings, landscape ? height : width, landscape ? width : height)
  const css = styles + `
    .browser-document { overflow-wrap: anywhere; white-space: pre-wrap; }
    .browser-document section { break-inside: avoid; border-top: 1px dashed; padding-block: 4px; }
    .browser-document strong { font-size: 1.2em; }
    .browser-document .void-heading { display: block; font-size: 2em; font-weight: bold; }
  `
  return automatic ? executePrint(title, css, html, locale, 'automatic') : executePrint(title, css, html, locale)
}
