'use client'

import { Button as OptionButton } from '@ui-sdk/react/button'

import { useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Check, ChevronDown, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { FormInput } from '@/components/ui/form-elements'
import { MAX_PERFORMERS_PER_LINE, PERFORMER_SHARE_TOTAL_BPS, sortPerformersForDisplay, splitPerformersEvenly } from '@/lib/sales/performers'
import type { PerformerShare, StaffOption } from './types'

/** The smallest share of a line: 0.01%. */
const MIN_SHARE_PERCENT = 0.01

/** The biggest share of a line: the whole line. */
const MAX_SHARE_PERCENT = 100

interface PerformerPickerProps {
  /** The people who may serve a line in the branch of the sale. */
  staff: StaffOption[]
  /** The performers of the line, with their share. */
  performers: PerformerShare[]
  /** The new performers of the line. */
  onChange: (performers: PerformerShare[]) => void
  /** A return line is read-only: its performers are copied from the original. */
  readOnly?: boolean
}

/**
 * The picker of the people who served a line (station 4.3).
 *
 * A line can be served by several people. Choosing a person adds them to the
 * line and splits the line evenly between the people who serve it; the share
 * of every person can be changed afterwards, as long as the shares of the line
 * add up to 100%.
 */
export function PerformerPicker({
  staff,
  performers,
  onChange,
  readOnly = false,
}: PerformerPickerProps) {
  const t = useTranslations('pos.cart')
  const [pending, setPending] = useState<string | null>(null)
  const [draftShares, setDraftShares] = useState<Record<string, string>>({})

  const total = performers.reduce((sum, performer) => {
    if (performer.userId in draftShares) {
      const raw = draftShares[performer.userId].trim()
      const pct = raw === '' ? NaN : parseFloat(raw)
      return sum + (Number.isFinite(pct) ? Math.round(pct * 100) : 0)
    }
    return sum + performer.shareBps
  }, 0)
  const hasInvalidDraft = performers.some((performer) => {
    if (!(performer.userId in draftShares)) return false
    const raw = draftShares[performer.userId].trim()
    const pct = raw === '' ? NaN : parseFloat(raw)
    return !Number.isFinite(pct) || pct < MIN_SHARE_PERCENT || pct > MAX_SHARE_PERCENT
  })
  const complete = !hasInvalidDraft && total === PERFORMER_SHARE_TOTAL_BPS
  const available = staff.filter((member) => !performers.some((p) => p.userId === member.id))

  // Station 4.3: the people of the line are shown with the biggest share
  // first, and two people with the same share by their name. The order of the
  // screen is only the order of the screen: the shares of the line and the
  // split of the amount are not touched.
  const displayed = sortPerformersForDisplay(
    performers.map((performer) => ({
      ...performer,
      fullName: staff.find((member) => member.id === performer.userId)?.fullName ?? performer.fullName,
    })),
  )

  function addPerformer(userId: string) {
    if (readOnly) return
    // Station 4.3: a line carries at most ten people.
    if (performers.length >= MAX_PERFORMERS_PER_LINE) return
    setDraftShares({})
    onChange(splitPerformersEvenly([...performers, { userId, shareBps: 0 }]))
  }

  function removePerformer(userId: string) {
    if (readOnly) return
    setDraftShares({})
    const next = performers.filter((performer) => performer.userId !== userId)
    // A line with one person left is served by that person alone.
    onChange(next.length === 1
      ? next.map((performer) => ({ ...performer, shareBps: PERFORMER_SHARE_TOTAL_BPS }))
      : next)
  }

  /**
   * The share of one person, in basis points.
   *
   * A share is never zero and never more than the whole line: the value of
   * the field is clamped, so a share of 0% or of 110% never reaches the
   * server and never opens the payment.
   */
  function setShare(userId: string, percent: number) {
    if (readOnly) return
    const clamped = Math.min(Math.max(percent, MIN_SHARE_PERCENT), MAX_SHARE_PERCENT)
    const shareBps = Math.min(Math.max(Math.round(clamped * 100), 1), PERFORMER_SHARE_TOTAL_BPS)
    onChange(performers.map((performer) =>
      performer.userId === userId ? { ...performer, shareBps } : performer,
    ))
  }

  return (
    <div className="mt-2 rounded border border-pp-border bg-pp-surface p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-pp-fg-soft">{t('servedBy')}</span>
        <span
          className={complete ? 'text-xs text-pp-success' : 'text-xs text-pp-danger'}
          data-testid="performer-share-total"
        >
          {t.rich('shareTotal', {
            percent: (total / 100).toFixed(2),
            // The number and its percent sign stay in one LTR block: in an
            // Arabic page the sign would otherwise land on the left of the
            // number.
            bdi: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
          })}
        </span>
      </div>

      {performers.length > 0 && (
        <ul className="mt-2 space-y-1">
          {displayed.map((performer) => {
            const member = staff.find((s) => s.id === performer.userId)
            return (
              <li key={performer.userId} className="flex items-center gap-2">
                <span className="flex-1 min-w-0 truncate text-xs text-pp-fg">
                  {member?.fullName ?? performer.fullName ?? performer.userId}
                </span>
                {/* The share and its percent sign stay together in one LTR
                    block: in an Arabic page the sign would otherwise land on
                    the left of the number. */}
                <span dir="ltr" className="inline-flex items-center gap-1">
                  <FormInput
                    type="number"
                    inputSize="sm"
                    step={0.01}
                    min={0.01}
                    max={100}
                    disabled={readOnly}
                    key={`share-${performer.userId}`}
                    value={draftShares[performer.userId] ?? String(performer.shareBps / 100)}
                    onChange={(e) => {
                      const val = e.currentTarget.value
                      setDraftShares((prev) => ({ ...prev, [performer.userId]: val }))
                    }}
                    onBlur={(e) => {
                      const raw = e.currentTarget.value.trim()
                      setDraftShares((prev) => {
                        if (!(performer.userId in prev)) return prev
                        const next = { ...prev }
                        delete next[performer.userId]
                        return next
                      })
                      const percent = raw === '' ? NaN : parseFloat(raw)
                      if (!Number.isFinite(percent)) return
                      setShare(performer.userId, percent)
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                    aria-label={t('shareLabel', { name: member?.fullName ?? performer.fullName ?? performer.userId })}
                    className="w-20 text-end !px-1 !py-0.5 !min-h-[44px] xl:!min-h-0 text-xs"
                  />
                  <span className="text-xs text-pp-fg-muted">%</span>
                </span>
                {!readOnly && (
                  <OptionButton
                    onClick={() => removePerformer(performer.userId)}
                    aria-label={t('removePerformer')}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                  >
                    <X size={14} aria-hidden="true" />
                  </OptionButton>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {!readOnly && available.length > 0 && performers.length < MAX_PERFORMERS_PER_LINE && (
        <div className="mt-2">
          <Select
            value={pending}
            onValueChange={(value) => {
              if (typeof value !== 'string' || !value) return
              addPerformer(value)
              setPending(null)
            }}
            placeholder={t('addPerformer')}
          >
            <SelectTrigger
              aria-label={t('addPerformer')}
              className="min-h-[44px] xl:min-h-0 w-full rounded border border-pp-border bg-pp-surface px-2 py-1 text-sm text-pp-fg"
            >
              <SelectValue placeholder={t('addPerformer')} />
              <ChevronDown size={14} aria-hidden="true" />
            </SelectTrigger>
            <SelectContent className="z-50 bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md text-pp-fg">
              {available.map((member) => (
                <SelectItem
                  key={member.id}
                  value={member.id}
                  label={member.fullName}
                  className="px-3 py-2 min-h-[44px] xl:min-h-0 cursor-pointer text-sm flex items-center gap-2 outline-none data-highlighted:bg-pp-surface-2"
                >
                  <span className="flex-1 truncate">{member.fullName}</span>
                  <SelectItemIndicator className="text-pp-accent">
                    <Check size={14} aria-hidden="true" />
                  </SelectItemIndicator>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {!readOnly && staff.length === 0 && (
        <p className="mt-2 text-xs text-pp-fg-muted">{t('noBranchStaff')}</p>
      )}
    </div>
  )
}
