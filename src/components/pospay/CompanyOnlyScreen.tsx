'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { ArrowLeft, ShieldAlert } from 'lucide-react'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/pospay/Card'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'

export interface CompanyOnlyScreenProps {
  /** Where the back link goes. Defaults to the dashboard of the company. */
  dashboardHref?: string
}

/**
 * The statement of the rule for a branch-limited person (station 1.9c, part
 * C, R-C4).
 *
 * A scoped person who opens a company-only screen — from a bookmark, a link or
 * the address bar — gets this screen instead of a page that looks broken: the
 * guard renders it before the page makes its first request, so the refused API
 * call is never made (R-C6).
 *
 * The markup is responsive (one column on the phone, a readable measure on the
 * desktop) and direction-safe: only logical properties and a mirrored arrow,
 * so it reads the same in Arabic and in English.
 */
export function CompanyOnlyScreen({ dashboardHref }: CompanyOnlyScreenProps) {
  const t = useTranslations('common.companyOnly')
  const company = useCompanyOptional()
  const href = dashboardHref ?? (company ? `/c/${company.tenantSlug}/dashboard` : '/')

  return (
    <div className="mx-auto w-full max-w-xl p-4 sm:p-6">
      <Card className="p-5 sm:p-6">
        <CardHeader className="mb-[12px] flex items-center justify-start gap-[12px]">
          <span
            aria-hidden="true"
            className="flex size-[40px] shrink-0 items-center justify-center rounded-pp-md bg-pp-warning-soft text-pp-warning"
          >
            <ShieldAlert className="size-[20px]" />
          </span>
          <CardTitle className="min-w-0 text-pp-lg font-semibold text-pp-fg">{t('title')}</CardTitle>
        </CardHeader>

        <CardBody className="text-pp-sm text-pp-fg-soft">
          <p>{t('body')}</p>
          <p className="mt-[8px] text-pp-fg-muted">{t('hint')}</p>
        </CardBody>

        <div className="mt-[20px]">
          <Button
            data-variant="primary"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-[8px] rounded-pp-md bg-pp-primary px-[16px] py-[10px] text-pp-sm font-medium text-pp-primary-fg transition-colors hover:bg-pp-primary-hover sm:w-auto"
            render={<Link href={href} />}
          >
            <ArrowLeft aria-hidden="true" className="size-[16px] rtl:-scale-x-100" />
            {t('back')}
          </Button>
        </div>
      </Card>
    </div>
  )
}
