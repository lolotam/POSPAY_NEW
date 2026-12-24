'use client'

import { useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Download, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { touchTarget } from '@/components/attendance/presentation'
import { cn } from '@/lib/utils'

export type PayslipPdfErrorMessageKey =
  | 'payslipPdf.errors.generic'
  | 'payslipPdf.errors.forbidden'
  | 'payslipPdf.errors.notFound'
  | 'payslipPdf.errors.notSubmitted'
  | 'payslipPdf.errors.network'

export function payslipPdfErrorKeyForStatus(status: number): PayslipPdfErrorMessageKey {
  if (status === 403) return 'payslipPdf.errors.forbidden'
  if (status === 404) return 'payslipPdf.errors.notFound'
  if (status === 409) return 'payslipPdf.errors.notSubmitted'
  return 'payslipPdf.errors.generic'
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null
  const match = /filename\*?=(?:UTF-8''|")?([^";]+)"?/i.exec(header)
  const raw = match?.[1]?.trim()
  if (!raw) return null
  let decoded = raw
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    decoded = raw
  }
  const safe = decoded.replace(/[\r\n"\\/]/g, '-').trim()
  return safe.length > 0 ? safe : null
}

/**
 * Fetches one private payslip PDF and saves it through an object URL.
 * Returns the localized error key, or null when the file was saved.
 */
export async function downloadPayslipPdf(options: {
  url: string
  locale: 'ar' | 'en'
  fallbackFilename: string
}): Promise<PayslipPdfErrorMessageKey | null> {
  const fullUrl = `${options.url}${options.url.includes('?') ? '&' : '?'}locale=${options.locale}`
  let response: Response
  try {
    response = await fetch(fullUrl, { method: 'GET', cache: 'no-store' })
  } catch {
    return 'payslipPdf.errors.network'
  }

  if (!response.ok) {
    return payslipPdfErrorKeyForStatus(response.status)
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.includes('application/pdf')) {
    return 'payslipPdf.errors.generic'
  }

  try {
    const blob = await response.blob()
    const filename =
      filenameFromDisposition(response.headers.get('content-disposition')) ??
      options.fallbackFilename
    const objectUrl = URL.createObjectURL(blob)
    try {
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      anchor.rel = 'noopener'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
    } finally {
      URL.revokeObjectURL(objectUrl)
    }
    return null
  } catch {
    return 'payslipPdf.errors.generic'
  }
}

export interface PayslipDownloadButtonProps {
  url: string
  fallbackFilename: string
  label?: string
  className?: string
  variant?: 'outline' | 'secondary'
}

export function PayslipDownloadButton({
  url,
  fallbackFilename,
  label,
  className,
  variant = 'outline',
}: PayslipDownloadButtonProps) {
  const t = useTranslations('staff')
  const locale = useLocale() === 'ar' ? 'ar' : 'en'
  const [downloading, setDownloading] = useState(false)
  const [errorKey, setErrorKey] = useState<PayslipPdfErrorMessageKey | null>(null)

  const handleDownload = useCallback(async () => {
    if (downloading) return
    setDownloading(true)
    setErrorKey(null)
    try {
      const result = await downloadPayslipPdf({ url, locale, fallbackFilename })
      setErrorKey(result)
    } finally {
      setDownloading(false)
    }
  }, [downloading, fallbackFilename, locale, url])

  return (
    <div className={cn('flex min-w-0 flex-col items-start gap-2', className)}>
      <Button
        type="button"
        variant={variant}
        onClick={handleDownload}
        disabled={downloading}
        className={cn(touchTarget, 'gap-2')}
      >
        {downloading ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Download className="h-4 w-4" aria-hidden="true" />
        )}
        {downloading
          ? t('payslipPdf.downloadingPdf')
          : label ?? t('payslipPdf.downloadPdf')}
      </Button>
      {errorKey && (
        <div
          role="alert"
          className="grid max-w-full gap-2 break-words rounded border border-pp-danger bg-pp-danger-soft p-3 text-sm text-pp-danger"
        >
          <p>{t(errorKey)}</p>
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className={cn(
              touchTarget,
              'inline-flex w-fit items-center justify-center rounded border border-pp-danger px-3 font-medium disabled:opacity-60',
            )}
          >
            {t('payslipPdf.retryDownload')}
          </button>
        </div>
      )}
    </div>
  )
}
