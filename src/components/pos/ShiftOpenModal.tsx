'use client'

import { useState, useEffect } from 'react'
import { formatMoneyPlain, parseMoneyInput } from '@/lib/money'
import { useCurrency } from '@/hooks/useCurrency'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Input, InputGroup } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'
import { Loader2, CreditCard, Banknote, Landmark, Building2, Wallet, Gift, Smartphone, Settings, ChevronDown, Check } from 'lucide-react'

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
  /**
   * The opening balance as the cashier typed it: an exact decimal text, so a
   * third decimal of a Kuwaiti dinar is never rounded on the way to the
   * drawer.
   */
  amount: string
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

// The icons of the methods are currency neutral (station QA): a dollar sign
// stands for no currency of this product, and the company may bill in any of
// the six currencies of the Gulf.
const PAYMENT_METHOD_ICONS: Record<string, React.ReactNode> = {
  cash: <Banknote size={18} />,
  card: <CreditCard size={18} />,
  bank_transfer: <Building2 size={18} />,
  credit: <Wallet size={18} />,
  gift_card: <Gift size={18} />,
  mobile_payment: <Smartphone size={18} />,
  knet: <Landmark size={18} />,
}

/** The icon of a method the screen does not know: a neutral wallet. */
const FALLBACK_METHOD_ICON = <Wallet size={18} />

export function ShiftOpenModal({ isOpen, onClose, onShiftOpened }: ShiftOpenModalProps) {
  const { currency, currencySymbol, fCurrency } = useCurrency()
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
            amount: '',
          }))
        )
      } else {
        // Default to cash only if no payment methods configured
        setOpeningBalances([{ paymentMethod: 'cash', amount: '' }])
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

  function updateBalance(index: number, amount: string) {
    const newBalances = [...openingBalances]
    newBalances[index] = { ...newBalances[index], amount }
    setOpeningBalances(newBalances)
  }

  /** The amount of a balance read as money, or null when it is not one yet. */
  function readBalance(amount: string): string | null {
    const parsed = parseMoneyInput(amount, currency)
    return parsed.ok ? parsed.value : null
  }

  /** Whether the cashier typed a text the money module refuses. An empty field is not invalid. */
  function amountIsInvalid(amount: string): boolean {
    return amount.trim() !== '' && readBalance(amount) === null
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!selectedProfileId) {
      setError(t('shiftOpen.selectProfileError'))
      return
    }

    // An amount the money module refuses is never dropped in silence: the
    // submit is blocked and the cashier reads the same error the field already
    // shows (fix round 2, P1-5).
    if (openingBalances.some((balance) => amountIsInvalid(balance.amount))) {
      setError(t('shiftOpen.invalidAmount'))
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
          // The amounts travel as exact decimal text; a balance that carries
          // no money is left out, like it was before.
          openingBalances: openingBalances
            .map((balance) => ({ paymentMethod: balance.paymentMethod, amount: readBalance(balance.amount) }))
            .filter((balance): balance is { paymentMethod: string; amount: string } =>
              balance.amount !== null && Number(balance.amount) > 0,
            ),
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

  /**
   * The caption of a register: its name and the warehouse it belongs to. Two
   * registers of the same name in two warehouses are told apart by the
   * warehouse, and the closed trigger says which one is chosen.
   */
  function profileLabel(profile: POSProfile): string {
    return profile.warehouse
      ? `${profile.name} - ${profile.warehouse.name}`
      : profile.name
  }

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
            <Select
              value={selectedProfileId || null}
              onValueChange={(value) => {
                if (typeof value === 'string' && value) setSelectedProfileId(value)
              }}
            >
              <SelectTrigger
                aria-label={t('shiftOpen.profileLabel')}
                className="w-full min-h-[44px] min-w-[44px] rounded border border-pp-border bg-pp-surface px-3 py-2 text-sm text-pp-fg outline-none focus-visible:ring-2 focus-visible:ring-pp-ring"
              >
                <SelectValue placeholder={t('shiftOpen.selectProfile')} />
                <ChevronDown size={15} className="shrink-0 text-pp-fg-muted" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className="z-50 bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md text-pp-fg">
                {profiles.map((profile) => (
                  <SelectItem
                    key={profile.id}
                    value={profile.id}
                    label={profileLabel(profile)}
                    className="px-3 py-2 min-h-[44px] cursor-pointer text-sm flex items-center gap-2 outline-none data-highlighted:bg-pp-surface-2"
                  >
                    <span className="flex-1 truncate">
                      {profileLabel(profile)}
                    </span>
                    <SelectItemIndicator className="text-pp-accent">
                      <Check size={14} aria-hidden="true" />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
                          {PAYMENT_METHOD_ICONS[balance.paymentMethod] || FALLBACK_METHOD_ICON}
                        </span>
                        <span className="text-sm font-medium">
                          {methodLabel(balance.paymentMethod)}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        {/* The prefix of the opening balance is the symbol of the currency of the company, not a
                            dollar sign (QA-016). It stands in the flow of the field, beside the digits, so it
                            never covers what the cashier types. The amount itself stays the exact decimal text
                            the cashier typed: a third decimal of a Kuwaiti dinar is not rounded on the way in. */}
                        <InputGroup className="flex items-center border rounded focus-within:ring-2 focus-within:ring-pp-ring">
                          <span className="ps-3 pe-1.5 text-pp-fg-muted select-none shrink-0">{currencySymbol}</span>
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={balance.amount}
                            onChange={(event) => updateBalance(index, event.target.value)}
                            aria-label={methodLabel(balance.paymentMethod)}
                            className="min-w-0 flex-1 min-h-[44px] py-2 pe-3 border-0 bg-transparent focus:outline-none focus:ring-0"
                            placeholder={formatMoneyPlain(0, currency)}
                          />
                        </InputGroup>
                        {/* What the typed text means as money, in the words of the company currency. A text the
                            money module refuses is named instead of being silently read as zero. */}
                        <p className={`mt-1 text-xs ${amountIsInvalid(balance.amount) ? 'text-pp-danger' : 'text-pp-fg-muted'}`}>
                          {amountIsInvalid(balance.amount)
                            ? t('shiftOpen.invalidAmount')
                            : fCurrency(readBalance(balance.amount) ?? '0')}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">{t('shiftOpen.notesLabel')}</label>
                <Textarea
                  value={notes}
                  onChange={(event) => setNotes(event.currentTarget.value)}
                  className="w-full px-3 py-2 border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring min-h-[44px]"
                  rows={2}
                  placeholder={t('shiftOpen.notesPlaceholder')}
                />
              </div>
            </>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-4 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              className="h-auto min-h-[44px] min-w-[44px] px-4 py-2 border rounded hover:bg-pp-surface-2"
            >
              {t('shiftOpen.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={loading || !selectedProfileId}
              className="h-auto min-h-[44px] min-w-[44px] px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {loading && <Loader2 size={16} className="animate-spin" />}
              {t('shiftOpen.submit')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
