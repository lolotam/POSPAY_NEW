'use client'

import { useState, useEffect } from 'react'
import { moneyInputStep } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { toast } from '@/components/ui/toast'
import { Loader2, DollarSign, CreditCard, Banknote, Landmark, Settings } from 'lucide-react'

interface POSProfile {
  id: string
  name: string
  code: string | null
  warehouse?: {
    id: string
    name: string
  } | null
  paymentMethods?: {
    id: string
    paymentMethod: string
    isDefault: boolean
  }[]
}

interface OpeningBalance {
  paymentMethod: string
  amount: number
}

interface ShiftOpenModalProps {
  isOpen: boolean
  onClose: () => void
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onShiftOpened: (shift: any) => void
}

const SHIFT_PAYMENT_METHODS = [
  'cash',
  'card',
  'bank_transfer',
  'credit',
  'gift_card',
  'mobile_payment',
  'knet',
] as const

const PAYMENT_METHOD_ICONS: Record<string, React.ReactNode> = {
  cash: <Banknote size={18} />,
  card: <CreditCard size={18} />,
  bank_transfer: <DollarSign size={18} />,
  credit: <DollarSign size={18} />,
  gift_card: <CreditCard size={18} />,
  mobile_payment: <CreditCard size={18} />,
  knet: <Landmark size={18} />,
}

export function ShiftOpenModal({ isOpen, onClose, onShiftOpened }: ShiftOpenModalProps) {
  const { currency } = useCurrency()
  const t = useTranslations('posCheckout')

  // A tender the POS profile does not know keeps its raw code as its caption.
  const methodLabel = (method: string) =>
    (SHIFT_PAYMENT_METHODS as readonly string[]).includes(method)
      ? t(`paymentMethods.shift.${method}` as Parameters<typeof t>[0])
      : method
  const { data: session } = useSession()
  const params = useParams()
  const basePath = params.slug ? `/c/${params.slug}` : ''
  const isAdmin = ['owner', 'manager'].includes(session?.user?.role || '')
  const [loading, setLoading] = useState(false)
  const [loadingProfiles, setLoadingProfiles] = useState(true)
  const [profiles, setProfiles] = useState<POSProfile[]>([])
  // QA-029: the register of the cashier. When it is missing, the screen says
  // who has to give it: the manager of the cashier, or the cashier's
  // manager themselves.
  const [needsSetup, setNeedsSetup] = useState(false)
  const [selectedProfileId, setSelectedProfileId] = useState<string>('')
  const [openingBalances, setOpeningBalances] = useState<OpeningBalance[]>([])
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')

  // Fetch available profiles
  useEffect(() => {
    if (isOpen) {
      setLoadingProfiles(true)
      fetch('/api/pos-profiles')
        .then(res => res.json())
        .then(data => {
          // API returns { profile, profiles, needsSetup } object, not an array
          const profileList: POSProfile[] = Array.isArray(data) ? data : (data?.profiles || [])
          // QA-029: the flag of the API is the truth about the register of
          // the cashier, not the length of the list.
          setNeedsSetup(!Array.isArray(data) && data?.needsSetup === true)
          // Filter to only active profiles
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const activeProfiles = profileList.filter((p: any) => p.status !== 'inactive')
          setProfiles(activeProfiles)
          // Auto-select if only one profile or select default
          if (activeProfiles.length === 1) {
            setSelectedProfileId(activeProfiles[0].id)
          } else {
            // Prefer user's default, then profile marked as default, then first
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const userDefault = activeProfiles.find((p: any) => p.isUserDefault)
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const defaultProfile = userDefault || activeProfiles.find((p: any) => p.isDefault) || activeProfiles[0]
            if (defaultProfile) {
              setSelectedProfileId(defaultProfile.id)
            }
          }
        })
        .catch(err => {
          console.error('Failed to load profiles:', err)
          toast.error(t('shiftOpen.failedToLoadProfiles'))
        })
        .finally(() => setLoadingProfiles(false))
    }
  }, [isOpen, t])

  // Update balances when profile changes
  useEffect(() => {
    if (selectedProfileId) {
      const profile = profiles.find(p => p.id === selectedProfileId)
      if (profile?.paymentMethods) {
        setOpeningBalances(
          profile.paymentMethods.map(pm => ({
            paymentMethod: pm.paymentMethod,
            amount: 0,
          }))
        )
      } else {
        // Default to cash only if no payment methods configured
        setOpeningBalances([{ paymentMethod: 'cash', amount: 0 }])
      }
    }
  }, [selectedProfileId, profiles])

  function handleClose() {
    setSelectedProfileId('')
    setOpeningBalances([])
    setNotes('')
    setError('')
    setNeedsSetup(false)
    onClose()
  }

  function updateBalance(index: number, amount: number) {
    const newBalances = [...openingBalances]
    newBalances[index] = { ...newBalances[index], amount: Math.max(0, amount) }
    setOpeningBalances(newBalances)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!selectedProfileId) {
      setError(t('shiftOpen.selectProfileError'))
      return
    }

    setLoading(true)
    setError('')

    try {
      const res = await fetch('/api/pos-opening-entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          posProfileId: selectedProfileId,
          openingBalances: openingBalances.filter(b => b.amount > 0),
          notes: notes || null,
        }),
      })

      if (res.ok) {
        const shift = await res.json()
        toast.success(t('shiftOpen.opened'))
        onShiftOpened(shift)
        handleClose()
      } else {
        const data = await res.json()
        if (data.existingShiftId) {
          setError(t('shiftOpen.alreadyOpen'))
        } else {
          setError(data.error || t('shiftOpen.failedToOpen'))
        }
      }
    } catch {
      setError(t('shiftOpen.failedToOpen'))
    } finally {
      setLoading(false)
    }
  }

  const selectedProfile = profiles.find(p => p.id === selectedProfileId)

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t('shiftOpen.title')}
      size="lg"
    >
      {loadingProfiles ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
        </div>
      ) : profiles.length === 0 ? (
        <div className="text-center py-8">
          {/* QA-029: the cashier is told who gives them a register, and the
              manager is given the place where the register is assigned. */}
          <p className="text-pp-fg-muted mb-2">
            {needsSetup
              ? (isAdmin ? t('shiftOpen.notAssigned') : t('shiftOpen.askManager'))
              : (isAdmin ? t('shiftOpen.noProfiles') : t('shiftOpen.notAssigned'))}
          </p>
          {isAdmin ? (
            <div>
              <p className="text-sm text-pp-fg-muted mb-4">
                {needsSetup ? t('shiftOpen.assignProfileHint') : t('shiftOpen.needProfileFirst')}
              </p>
              <Link
                href={`${basePath}/settings/pos-profiles`}
                className="inline-flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors text-sm font-medium min-h-[44px]"
              >
                <Settings size={16} />
                {needsSetup ? t('shiftOpen.assignProfile') : t('shiftOpen.setUpProfile')}
              </Link>
            </div>
          ) : (
            // QA-029: the cashier without a register is told who gives it to
            // him, once. The line above already says it.
            !needsSetup && (
              <p className="text-sm text-pp-fg-muted">{t('shiftOpen.askAdmin')}</p>
            )
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
              {error}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium mb-1">{t('shiftOpen.profileLabel')}</label>
            <select
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className="w-full px-3 py-2 border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
              required
            >
              <option value="">{t('shiftOpen.selectProfile')}</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name} {profile.warehouse ? `(${profile.warehouse.name})` : ''}
                </option>
              ))}
            </select>
          </div>

          {selectedProfile && (
            <>
              <div>
                <label className="block text-sm font-medium mb-2">{t('shiftOpen.openingBalances')}</label>
                <p className="text-sm text-pp-fg-muted mb-3">
                  {t('shiftOpen.openingBalancesHint')}
                </p>
                <div className="space-y-2">
                  {openingBalances.map((balance, index) => (
                    <div
                      key={balance.paymentMethod}
                      className="flex items-center gap-3 p-3 bg-pp-surface-2 rounded"
                    >
                      <div className="flex items-center gap-2 w-40">
                        <span className="text-pp-fg-muted">
                          {PAYMENT_METHOD_ICONS[balance.paymentMethod] || <DollarSign size={18} />}
                        </span>
                        <span className="text-sm font-medium">
                          {methodLabel(balance.paymentMethod)}
                        </span>
                      </div>
                      <div className="flex-1 flex items-center border rounded focus-within:ring-2 focus-within:ring-pp-ring">
                        {/* The prefix of the opening balance is the currency of the company, not a dollar sign (QA-016).
                            It stands in the flow of the field, beside the digits, so a code of three letters
                            never covers what the cashier types. */}
                        <span className="ps-3 pe-1.5 text-pp-fg-muted select-none shrink-0">{currency}</span>
                        <input
                          type="number"
                          value={balance.amount || ''}
                          onChange={(e) => updateBalance(index, parseFloat(e.target.value) || 0)}
                          className="min-w-0 flex-1 py-2 pe-3 border-0 bg-transparent focus:outline-none focus:ring-0"
                          placeholder={moneyText(0, currency)}
                          min="0"
                          step={moneyInputStep(currency)}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">{t('shiftOpen.notesLabel')}</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
                  rows={2}
                  placeholder={t('shiftOpen.notesPlaceholder')}
                />
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 pt-4 border-t">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 border rounded hover:bg-pp-surface-2"
            >
              {t('shiftOpen.cancel')}
            </button>
            <button
              type="submit"
              disabled={loading || !selectedProfileId}
              className="px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {loading && <Loader2 size={16} className="animate-spin" />}
              {t('shiftOpen.submit')}
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}
