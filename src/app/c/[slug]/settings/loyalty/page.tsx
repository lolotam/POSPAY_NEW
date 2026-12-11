'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect, useCallback } from 'react'
import { Star, Save, Loader2, ChevronLeft } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import Link from 'next/link'

interface LoyaltyTier {
  name: string
  tier: string
  minPoints: number
  earnRate: number
  redeemRate: number
  isActive: boolean
}

const DEFAULT_TIERS: LoyaltyTier[] = [
  { name: 'Bronze', tier: 'bronze', minPoints: 0, earnRate: 1, redeemRate: 1, isActive: true },
  { name: 'Silver', tier: 'silver', minPoints: 500, earnRate: 1.25, redeemRate: 1.1, isActive: true },
  { name: 'Gold', tier: 'gold', minPoints: 2000, earnRate: 1.5, redeemRate: 1.25, isActive: true },
  { name: 'Platinum', tier: 'platinum', minPoints: 5000, earnRate: 2, redeemRate: 1.5, isActive: true },
]

function LoyaltySettingsPageInner() {
  const { tenantSlug } = useCompany()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [, setProgramId] = useState<string | null>(null)

  // Program settings
  const [name, setName] = useState('Loyalty Rewards')
  const [collectionFactor, setCollectionFactor] = useState('1')
  const [conversionFactor, setConversionFactor] = useState('0.01')
  const [minRedemptionPoints, setMinRedemptionPoints] = useState('100')
  const [pointsExpire, setPointsExpire] = useState(false)
  const [expiryDays, setExpiryDays] = useState('365')

  // Tiers
  const [tiers, setTiers] = useState<LoyaltyTier[]>(DEFAULT_TIERS)

  const fetchProgram = useCallback(async () => {
    try {
      const res = await fetch('/api/loyalty-programs')
      if (res.ok) {
        const data = await res.json()
        if (data && data.id) {
          setProgramId(data.id)
          setName(data.name || 'Loyalty Rewards')
          setCollectionFactor(data.collectionFactor || '1')
          setConversionFactor(data.conversionFactor || '0.01')
          setMinRedemptionPoints(String(data.minRedemptionPoints || 100))
          setPointsExpire(data.pointsExpire || false)
          setExpiryDays(String(data.expiryDays || 365))
          if (data.tiers && data.tiers.length > 0) {
            setTiers(data.tiers.map((t: LoyaltyTier & { id?: string }) => ({
              name: t.name,
              tier: t.tier,
              minPoints: t.minPoints,
              earnRate: parseFloat(String(t.earnRate)),
              redeemRate: parseFloat(String(t.redeemRate)),
              isActive: t.isActive,
            })))
          }
        }
      }
    } catch (error) {
      console.error('Error fetching loyalty program:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchProgram()
  }, [fetchProgram])

  useRealtimeData(fetchProgram, { entityType: 'loyalty-program', refreshOnMount: false })

  async function handleSave() {
    if (!name.trim()) {
      toast.error('Program name is required')
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/loyalty-programs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          collectionFactor: parseFloat(collectionFactor) || 1,
          conversionFactor: parseFloat(conversionFactor) || 0.01,
          minRedemptionPoints: parseInt(minRedemptionPoints) || 100,
          pointsExpire,
          expiryDays: parseInt(expiryDays) || 365,
          tiers,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        setProgramId(data.id)
        toast.success('Loyalty program saved')
      } else {
        const error = await res.json()
        toast.error(error.error || 'Failed to save')
      }
    } catch (error) {
      console.error('Error saving loyalty program:', error)
      toast.error('Failed to save loyalty program')
    } finally {
      setSaving(false)
    }
  }

  function updateTier(index: number, field: keyof LoyaltyTier, value: string | number | boolean) {
    setTiers(tiers.map((t, i) => i === index ? { ...t, [field]: value } : t))
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="animate-spin text-pp-accent" size={32} />
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href={`/c/${tenantSlug}/selling`}
            aria-label="Back to Selling"
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 hover:bg-pp-surface-2 rounded text-pp-fg-soft"
          >
            <ChevronLeft size={20} className="rtl:-scale-x-100" />
          </Link>
          <div className="w-10 h-10 shrink-0 bg-pp-accent-soft rounded-md flex items-center justify-center">
            <Star className="text-pp-accent" size={20} />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-pp-fg">Loyalty Program</h1>
            <p className="text-pp-fg-muted text-sm">Configure customer loyalty rewards</p>
          </div>
        </div>
        <Button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-2 px-6 py-2.5 bg-pp-primary text-pp-primary-fg rounded font-medium hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 self-end sm:self-auto"
        >
          {saving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
          Save
        </Button>
      </div>

      {/* Program Settings */}
      <div className="bg-pp-surface rounded border border-pp-border p-4 sm:p-6 space-y-4">
        <h2 className="text-lg font-semibold text-pp-fg">Program Settings</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Program Name</label>
            <Input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Collection Factor
              <span className="text-xs text-pp-fg-muted ms-1">(points per currency unit spent)</span>
            </label>
            <Input
              type="number"
              step="0.01"
              min="0"
              value={collectionFactor}
              onChange={(e) => setCollectionFactor(e.target.value)}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Conversion Factor
              <span className="text-xs text-pp-fg-muted ms-1">(currency value per point)</span>
            </label>
            <Input
              type="number"
              step="0.001"
              min="0"
              value={conversionFactor}
              onChange={(e) => setConversionFactor(e.target.value)}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Min Redemption Points
            </label>
            <Input
              type="number"
              min="1"
              value={minRedemptionPoints}
              onChange={(e) => setMinRedemptionPoints(e.target.value)}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 sm:gap-6 pt-2">
          <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={pointsExpire}
              onChange={(e) => setPointsExpire(e.target.checked)}
              className="w-4 h-4 rounded border-pp-border-strong accent-pp-accent"
            />
            <span className="text-sm text-pp-fg-soft">Points expire</span>
          </label>
          {pointsExpire && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-pp-fg-soft">after</span>
              <Input
                type="number"
                min="1"
                value={expiryDays}
                onChange={(e) => setExpiryDays(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-20 px-2 py-1 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded text-sm focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              />
              <span className="text-sm text-pp-fg-soft">days</span>
            </div>
          )}
        </div>
      </div>

      {/* Tiers */}
      <div className="bg-pp-surface rounded border border-pp-border p-4 sm:p-6">
        <h2 className="text-lg font-semibold text-pp-fg mb-4">Loyalty Tiers</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-pp-surface-2 border-b border-pp-border">
                <th className="text-start py-3 px-4 font-medium text-pp-fg-soft">Tier</th>
                <th className="text-start py-3 px-4 font-medium text-pp-fg-soft">Min Points</th>
                <th className="text-start py-3 px-4 font-medium text-pp-fg-soft">
                  Earn Rate
                  <span className="text-xs text-pp-fg-muted block">multiplier</span>
                </th>
                <th className="text-start py-3 px-4 font-medium text-pp-fg-soft">
                  Redeem Rate
                  <span className="text-xs text-pp-fg-muted block">multiplier</span>
                </th>
                <th className="text-center py-3 px-4 font-medium text-pp-fg-soft">Active</th>
              </tr>
            </thead>
            <tbody>
              {tiers.map((tier, index) => (
                <tr key={tier.tier} className="border-b border-pp-border last:border-b-0 hover:bg-pp-surface-2">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2">
                      <Star
                        size={16}
                        className={
                          tier.tier === 'platinum' ? 'text-pp-fg-soft' :
                          tier.tier === 'gold' ? 'text-pp-warning' :
                          tier.tier === 'silver' ? 'text-pp-fg-muted' :
                          'text-pp-accent'
                        }
                      />
                      <span className="font-medium capitalize text-pp-fg">{tier.name}</span>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <Input
                      type="number"
                      min="0"
                      value={tier.minPoints}
                      onChange={(e) => updateTier(index, 'minPoints', parseInt(e.target.value) || 0)}
                      className="h-auto min-h-[44px] xl:min-h-0 w-24 px-2 py-1.5 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                    />
                  </td>
                  <td className="py-3 px-4">
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={tier.earnRate}
                      onChange={(e) => updateTier(index, 'earnRate', parseFloat(e.target.value) || 0)}
                      className="h-auto min-h-[44px] xl:min-h-0 w-20 px-2 py-1.5 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                    />
                  </td>
                  <td className="py-3 px-4">
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={tier.redeemRate}
                      onChange={(e) => updateTier(index, 'redeemRate', parseFloat(e.target.value) || 0)}
                      className="h-auto min-h-[44px] xl:min-h-0 w-20 px-2 py-1.5 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                    />
                  </td>
                  <td className="py-3 px-4 text-center">
                    <input
                      type="checkbox"
                      checked={tier.isActive}
                      onChange={(e) => updateTier(index, 'isActive', e.target.checked)}
                      className="w-4 h-4 rounded border-pp-border-strong accent-pp-accent"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 p-4 bg-pp-info-soft rounded text-sm text-pp-info space-y-1">
          <p><strong>How it works:</strong></p>
          <p>Points earned = Sale amount x Collection Factor x Earn Rate</p>
          <p>Redemption value = Points x Conversion Factor x Redeem Rate</p>
          <p>Example: A {tiers[0].earnRate}x earn rate Silver customer spending 1000 earns {Math.floor(1000 * (parseFloat(collectionFactor) || 1) * tiers[0].earnRate)} points</p>
        </div>
      </div>
    </div>
  )
}

export default function LoyaltySettingsPage() {
  return (
    <CompanyScopeGuard>
      <LoyaltySettingsPageInner />
    </CompanyScopeGuard>
  )
}