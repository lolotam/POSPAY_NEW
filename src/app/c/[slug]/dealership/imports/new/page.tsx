'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Home, ChevronRight, Save, Calculator, Ship,
  FileText, DollarSign, Car, Loader2
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '@/hooks/useCurrency'
import { toast } from '@/components/ui/toast'
import { DEFAULT_CUSTOMS_DUTY_RATE } from '@/lib/dealership/tax-rates'
import {
  formatMoney,
  moneyInputStep,
  mulMoney,
  parseMoneyInput,
  roundMoney,
  sumMoney,
} from '@/lib/money'

interface VehicleMake {
  id: string
  name: string
}

interface VehicleModel {
  id: string
  name: string
  makeId: string
}

interface Supplier {
  id: string
  name: string
}

interface TaxBreakdown {
  currency: string
  cifValueOriginal: string
  cifValueLocal: string
  customsDutyRate: string
  customsDuty: string
  totalTaxes: string
  additionalCosts: string
  totalLandedCost: string
}

const IMPORT_PURCHASE_CURRENCIES = [
  { code: 'USD', name: 'US Dollar' },
  { code: 'EUR', name: 'Euro' },
  { code: 'GBP', name: 'British Pound' },
  { code: 'JPY', name: 'Japanese Yen' },
  { code: 'KWD', name: 'Kuwaiti Dinar' },
  { code: 'SAR', name: 'Saudi Riyal' },
  { code: 'AED', name: 'UAE Dirham' },
  { code: 'BHD', name: 'Bahraini Dinar' },
  { code: 'OMR', name: 'Omani Rial' },
  { code: 'QAR', name: 'Qatari Riyal' },
  { code: 'CNY', name: 'Chinese Yuan' },
  { code: 'AUD', name: 'Australian Dollar' },
  { code: 'INR', name: 'Indian Rupee' },
] as const

const POSITIVE_DECIMAL_PATTERN = /^(?:\d+(?:\.\d*)?|\.\d+)$/

function parseOptionalMoneyText(raw: string, currency: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return roundMoney('0', currency)
  const parsed = parseMoneyInput(trimmed, currency)
  return parsed.ok ? parsed.value : roundMoney('0', currency)
}

function isPositiveDecimalText(raw: string): boolean {
  const trimmed = raw.trim()
  if (!POSITIVE_DECIMAL_PATTERN.test(trimmed)) return false
  return Number(trimmed) > 0
}

export default function NewImportPage() {
  const router = useRouter()
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const amountStep = moneyInputStep(currency)

  // Reference data
  const [makes, setMakes] = useState<VehicleMake[]>([])
  const [models, setModels] = useState<VehicleModel[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])

  // Form state - Vehicle Info
  const [makeId, setMakeId] = useState('')
  const [modelId, setModelId] = useState('')
  const [year, setYear] = useState<number>(new Date().getFullYear())
  const [vin, setVin] = useState('')
  const [engineCc, setEngineCc] = useState<number>(0)
  const [enginePowerKw, setEnginePowerKw] = useState<number>(0)

  // Form state - Supplier & References
  const [supplierId, setSupplierId] = useState('')
  const [billOfLadingNo, setBillOfLadingNo] = useState('')
  const [lcNo, setLcNo] = useState('')
  const [customsDeclarationNo, setCustomsDeclarationNo] = useState('')
  const [portOfEntry, setPortOfEntry] = useState('')
  const [importCountry, setImportCountry] = useState('')

  // Form state - CIF & Customs Components (decimal text)
  const [fobValue, setFobValue] = useState('')
  const [freightCost, setFreightCost] = useState('')
  const [insuranceCost, setInsuranceCost] = useState('')
  const [cifCurrency, setCifCurrency] = useState('USD')
  const [exchangeRate, setExchangeRate] = useState('')
  const [customsDutyRate, setCustomsDutyRate] = useState(DEFAULT_CUSTOMS_DUTY_RATE)
  const [additionalCosts, setAdditionalCosts] = useState('')

  // Tax calculation
  const [taxBreakdown, setTaxBreakdown] = useState<TaxBreakdown | null>(null)
  const [calculating, setCalculating] = useState(false)

  // UI state
  const [saving, setSaving] = useState(false)
  const [createdImportId, setCreatedImportId] = useState<string | null>(null)
  const inFlightRef = useRef(false)

  const hasValidFob = useMemo(() => {
    const parsed = parseMoneyInput(fobValue.trim(), currency)
    return parsed.ok && Number(parsed.value) >= 0 && fobValue.trim() !== ''
  }, [fobValue, currency])

  const hasValidExchangeRate = useMemo(() => isPositiveDecimalText(exchangeRate), [exchangeRate])

  // Auto-calculate CIF value using exact money arithmetic
  const cifValue = useMemo(() => {
    return sumMoney(
      [
        parseOptionalMoneyText(fobValue, currency),
        parseOptionalMoneyText(freightCost, currency),
        parseOptionalMoneyText(insuranceCost, currency),
      ],
      currency,
    )
  }, [fobValue, freightCost, insuranceCost, currency])

  const cifValueLocal = useMemo(() => {
    if (!hasValidExchangeRate) return roundMoney('0', currency)
    return mulMoney(cifValue, exchangeRate.trim(), currency)
  }, [cifValue, exchangeRate, hasValidExchangeRate, currency])

  // Fetch reference data
  const fetchMakes = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-makes')
      if (res.ok) {
        const data = await res.json()
        setMakes(data)
      }
    } catch (error) {
      console.error('Failed to fetch makes:', error)
    }
  }, [])

  const fetchModels = useCallback(async (selectedMakeId: string) => {
    if (!selectedMakeId) {
      setModels([])
      return
    }
    try {
      const res = await fetch(`/api/vehicle-models?makeId=${selectedMakeId}`)
      if (res.ok) {
        const data = await res.json()
        setModels(data)
      }
    } catch (error) {
      console.error('Failed to fetch models:', error)
    }
  }, [])

  const fetchSuppliers = useCallback(async () => {
    try {
      const res = await fetch('/api/suppliers?all=true')
      if (res.ok) {
        const data = await res.json()
        setSuppliers(Array.isArray(data) ? data : data.data || [])
      }
    } catch (error) {
      console.error('Failed to fetch suppliers:', error)
    }
  }, [])

  useEffect(() => {
    fetchMakes()
    fetchSuppliers()
  }, [fetchMakes, fetchSuppliers])

  useEffect(() => {
    if (makeId) {
      fetchModels(makeId)
      setModelId('')
    }
  }, [makeId, fetchModels])

  // Save import record
  async function handleSave() {
    if (inFlightRef.current) return
    if (!hasValidFob || !hasValidExchangeRate) {
      toast.error('FOB Value and Exchange Rate are required')
      return
    }

    const isUpdate = Boolean(createdImportId)
    inFlightRef.current = true
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        fobValue: fobValue.trim(),
        freightCost: freightCost.trim() || '0',
        insuranceCost: insuranceCost.trim() || '0',
        cifValue,
        cifCurrency,
        exchangeRate: exchangeRate.trim(),
        cifValueLocal,
        customsImportDutyRate: customsDutyRate.trim() || DEFAULT_CUSTOMS_DUTY_RATE,
        additionalCosts: additionalCosts.trim() || '0',
        engineCapacityCc: engineCc || null,
        enginePowerKw: enginePowerKw || null,
        yearOfManufacture: year || null,
        importCountry: importCountry || null,
        billOfLadingNo: billOfLadingNo || null,
        lcNo: lcNo || null,
        customsDeclarationNo: customsDeclarationNo || null,
        portOfEntry: portOfEntry || null,
        supplierId: supplierId || null,
      }
      // An existing record keeps its status; only a new one starts as pending.
      if (!isUpdate) payload.status = 'pending'

      // Include tax data if calculated
      if (taxBreakdown) {
        payload.cifValueLocal = taxBreakdown.cifValueLocal
        payload.customsImportDuty = taxBreakdown.customsDuty
        payload.customsImportDutyRate = taxBreakdown.customsDutyRate
        payload.totalTaxes = taxBreakdown.totalTaxes
        payload.additionalCosts = taxBreakdown.additionalCosts
        payload.totalLandedCost = taxBreakdown.totalLandedCost
      }

      const res = await fetch(
        isUpdate ? `/api/vehicle-imports/${createdImportId}` : '/api/vehicle-imports',
        {
          method: isUpdate ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )

      if (!res.ok) {
        const err = await res.json()
        toast.error(err.error || (isUpdate ? 'Failed to save import' : 'Failed to create import'))
        return
      }

      const savedImport = await res.json()
      const targetId = isUpdate ? createdImportId : savedImport.id
      if (!isUpdate) {
        setCreatedImportId(savedImport.id)
      }
      toast.success(
        isUpdate
          ? `Import ${savedImport.importNo} saved successfully`
          : `Import ${savedImport.importNo} created successfully`,
      )
      router.push(`/c/${tenantSlug}/dealership/imports/${targetId}`)
    } catch (error) {
      console.error('Failed to create import:', error)
      toast.error(isUpdate ? 'Failed to save import' : 'Failed to create import')
    } finally {
      inFlightRef.current = false
      setSaving(false)
    }
  }

  // Calculate customs duty (requires saved record)
  async function handleCalculateTaxes() {
    if (inFlightRef.current) return
    if (!hasValidFob || !hasValidExchangeRate) {
      toast.error('FOB Value and Exchange Rate are required to calculate taxes')
      return
    }

    inFlightRef.current = true
    setCalculating(true)
    try {
      const calcBody = {
        fobValue: fobValue.trim(),
        freightCost: freightCost.trim() || '0',
        insuranceCost: insuranceCost.trim() || '0',
        exchangeRate: exchangeRate.trim(),
        customsDutyRate: customsDutyRate.trim() || DEFAULT_CUSTOMS_DUTY_RATE,
        additionalCosts: additionalCosts.trim() || '0',
      }

      if (createdImportId) {
        const res = await fetch(`/api/vehicle-imports/${createdImportId}/calculate-tax`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(calcBody),
        })

        if (!res.ok) {
          const err = await res.json()
          toast.error(err.error || 'Failed to calculate taxes')
          return
        }

        const result = await res.json()
        setTaxBreakdown(result.breakdown)
        toast.success('Taxes calculated successfully')
      } else {
        const createPayload = {
          fobValue: fobValue.trim(),
          freightCost: freightCost.trim() || '0',
          insuranceCost: insuranceCost.trim() || '0',
          cifValue,
          cifCurrency,
          exchangeRate: exchangeRate.trim(),
          cifValueLocal,
          customsImportDutyRate: customsDutyRate.trim() || DEFAULT_CUSTOMS_DUTY_RATE,
          additionalCosts: additionalCosts.trim() || '0',
          engineCapacityCc: engineCc || null,
          enginePowerKw: enginePowerKw || null,
          yearOfManufacture: year || null,
          importCountry: importCountry || null,
          billOfLadingNo: billOfLadingNo || null,
          lcNo: lcNo || null,
          customsDeclarationNo: customsDeclarationNo || null,
          portOfEntry: portOfEntry || null,
          supplierId: supplierId || null,
          status: 'pending',
        }

        const createRes = await fetch('/api/vehicle-imports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(createPayload),
        })

        if (!createRes.ok) {
          const err = await createRes.json()
          toast.error(err.error || 'Failed to create import')
          return
        }

        const newImport = await createRes.json()
        setCreatedImportId(newImport.id)

        const taxRes = await fetch(`/api/vehicle-imports/${newImport.id}/calculate-tax`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(calcBody),
        })

        if (!taxRes.ok) {
          const err = await taxRes.json()
          toast.error(err.error || 'Failed to calculate taxes')
          return
        }

        const result = await taxRes.json()
        setTaxBreakdown(result.breakdown)
        toast.success(`Import ${newImport.importNo} created and taxes calculated`)
      }
    } catch (error) {
      console.error('Failed to calculate taxes:', error)
      toast.error('Failed to calculate taxes')
    } finally {
      inFlightRef.current = false
      setCalculating(false)
    }
  }

  const _selectedMakeName = makes.find(m => m.id === makeId)?.name || ''
  const _selectedModelName = models.find(m => m.id === modelId)?.name || ''

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-pp-fg-muted flex-wrap">
        <Link href={`/c/${tenantSlug}/dashboard`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-accent" aria-label="Dashboard">
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/dealership/imports`} className="hover:text-pp-accent">
          Vehicle Imports
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">New Import</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            onClick={() => router.push(`/c/${tenantSlug}/dealership/imports`)}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 rounded"
          >
            <ArrowLeft size={20} className="rtl:-scale-x-100" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-pp-fg">New Vehicle Import</h1>
            <p className="text-sm text-pp-fg-muted mt-1">
              Create a new import record with CIF and GCC customs calculations
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleCalculateTaxes}
            disabled={calculating || saving || !hasValidFob || !hasValidExchangeRate}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm text-pp-warning bg-pp-warning-soft border border-pp-warning rounded hover:bg-pp-warning-soft/80 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {calculating ? <Loader2 size={16} className="animate-spin" /> : <Calculator size={16} />}
            Calculate Taxes
          </button>
          <button
            onClick={handleSave}
            disabled={saving || calculating || !hasValidFob || !hasValidExchangeRate}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            Save Import
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column */}
        <div className="space-y-6">
          {/* Vehicle Info */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
              <Car size={18} className="text-pp-accent" />
              <h2 className="text-base font-semibold text-pp-fg">Vehicle Information</h2>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Make</label>
                  <select
                    value={makeId}
                    onChange={(e) => setMakeId(e.target.value)}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    <option value="">Select make...</option>
                    {makes.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Model</label>
                  <select
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    disabled={!makeId}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent disabled:opacity-50"
                  >
                    <option value="">Select model...</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Year</label>
                  <input
                    type="number"
                    value={year || ''}
                    onChange={(e) => setYear(parseInt(e.target.value) || 0)}
                    placeholder="e.g. 2024"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">VIN</label>
                  <input
                    type="text"
                    value={vin}
                    onChange={(e) => setVin(e.target.value)}
                    placeholder="Vehicle Identification Number"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm font-mono border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Engine CC</label>
                  <input
                    type="number"
                    value={engineCc || ''}
                    onChange={(e) => setEngineCc(parseInt(e.target.value) || 0)}
                    placeholder="e.g. 1500"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Engine Power (kW)</label>
                  <input
                    type="number"
                    value={enginePowerKw || ''}
                    onChange={(e) => setEnginePowerKw(parseFloat(e.target.value) || 0)}
                    placeholder="For electric vehicles"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Supplier & References */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
              <Ship size={18} className="text-pp-info" />
              <h2 className="text-base font-semibold text-pp-fg">Supplier & References</h2>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Supplier</label>
                  <select
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    <option value="">Select supplier...</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Bill of Lading No</label>
                  <input
                    type="text"
                    value={billOfLadingNo}
                    onChange={(e) => setBillOfLadingNo(e.target.value)}
                    placeholder="e.g. MSKU1234567"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">LC No</label>
                  <input
                    type="text"
                    value={lcNo}
                    onChange={(e) => setLcNo(e.target.value)}
                    placeholder="Letter of Credit No"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Customs Declaration No</label>
                  <input
                    type="text"
                    value={customsDeclarationNo}
                    onChange={(e) => setCustomsDeclarationNo(e.target.value)}
                    placeholder="Customs declaration number"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Port of Entry</label>
                  <input
                    type="text"
                    value={portOfEntry}
                    onChange={(e) => setPortOfEntry(e.target.value)}
                    placeholder="e.g. Shuwaikh Port, Jebel Ali"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Import Country</label>
                  <input
                    type="text"
                    value={importCountry}
                    onChange={(e) => setImportCountry(e.target.value)}
                    placeholder="e.g. Japan, United Kingdom"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column */}
        <div className="space-y-6">
          {/* CIF & Customs Components */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
              <DollarSign size={18} className="text-pp-success" />
              <h2 className="text-base font-semibold text-pp-fg">CIF & Customs Components</h2>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">FOB Value *</label>
                  <input
                    type="number"
                    step={amountStep}
                    min="0"
                    value={fobValue}
                    onChange={(e) => setFobValue(e.target.value)}
                    placeholder={amountStep === '0.001' ? '0.000' : '0.00'}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Freight Cost</label>
                  <input
                    type="number"
                    step={amountStep}
                    min="0"
                    value={freightCost}
                    onChange={(e) => setFreightCost(e.target.value)}
                    placeholder={amountStep === '0.001' ? '0.000' : '0.00'}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Insurance Cost</label>
                  <input
                    type="number"
                    step={amountStep}
                    min="0"
                    value={insuranceCost}
                    onChange={(e) => setInsuranceCost(e.target.value)}
                    placeholder={amountStep === '0.001' ? '0.000' : '0.00'}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">CIF Currency</label>
                  <select
                    value={cifCurrency}
                    onChange={(e) => {
                      const next = e.target.value
                      setCifCurrency(next)
                      if (next === currency && !exchangeRate) {
                        setExchangeRate('1')
                      }
                    }}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    {IMPORT_PURCHASE_CURRENCIES.map((cur) => (
                      <option key={cur.code} value={cur.code}>{cur.code} - {cur.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Exchange rate (to {currency}) *</label>
                  <input
                    type="number"
                    step="0.000001"
                    min="0"
                    value={exchangeRate}
                    onChange={(e) => setExchangeRate(e.target.value)}
                    placeholder="0.000000"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Customs Duty Rate (%)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={customsDutyRate}
                    onChange={(e) => setCustomsDutyRate(e.target.value)}
                    placeholder="5.00"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Additional Costs ({currency})</label>
                  <input
                    type="number"
                    step={amountStep}
                    min="0"
                    value={additionalCosts}
                    onChange={(e) => setAdditionalCosts(e.target.value)}
                    placeholder={amountStep === '0.001' ? '0.000' : '0.00'}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
              </div>

              {/* CIF Summary */}
              <div className="mt-4 p-3 bg-pp-info-soft rounded border border-pp-info/30">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-pp-fg-soft">CIF Value ({cifCurrency})</span>
                  <span className="font-semibold text-pp-fg tabular-nums">
                    <bdi dir="ltr">{formatMoney(cifValue, cifCurrency)}</bdi>
                  </span>
                </div>
                {hasValidExchangeRate && (
                  <div className="flex justify-between items-center text-sm mt-1">
                    <span className="text-pp-fg-soft">CIF Value ({currency})</span>
                    <span className="font-bold text-pp-info tabular-nums">
                      <bdi dir="ltr">{formatMoney(cifValueLocal, currency)}</bdi>
                    </span>
                  </div>
                )}
                <div className="mt-2 text-xs text-pp-fg-muted">
                  FOB ({formatMoney(parseOptionalMoneyText(fobValue, currency), cifCurrency, { symbol: false })}) + Freight ({formatMoney(parseOptionalMoneyText(freightCost, currency), cifCurrency, { symbol: false })}) + Insurance ({formatMoney(parseOptionalMoneyText(insuranceCost, currency), cifCurrency, { symbol: false })}) = CIF ({formatMoney(cifValue, cifCurrency, { symbol: false })})
                </div>
              </div>
            </div>
          </div>

          {/* Customs Calculation */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
              <FileText size={18} className="text-pp-warning" />
              <h2 className="text-base font-semibold text-pp-fg">Customs Calculation</h2>
            </div>
            <div className="p-4">
              {!taxBreakdown ? (
                <div className="text-center py-8">
                  <Calculator size={36} className="mx-auto text-pp-fg-muted mb-3" />
                  <p className="text-sm text-pp-fg-muted">
                    Fill in the CIF components and duty rate, then click &quot;Calculate Taxes&quot; to see the GCC customs breakdown.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-pp-fg-soft">CIF ({currency})</span>
                    <span className="text-pp-fg font-medium tabular-nums">
                      <bdi dir="ltr">{formatMoney(taxBreakdown.cifValueLocal, currency)}</bdi>
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-pp-fg-soft">
                      Customs Duty
                      <span className="ms-1 text-xs text-pp-fg-muted">({taxBreakdown.customsDutyRate}%)</span>
                    </span>
                    <span className="text-pp-fg font-medium tabular-nums">
                      <bdi dir="ltr">{formatMoney(taxBreakdown.customsDuty, currency)}</bdi>
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-pp-fg-soft">Additional Costs</span>
                    <span className="text-pp-fg font-medium tabular-nums">
                      <bdi dir="ltr">{formatMoney(taxBreakdown.additionalCosts, currency)}</bdi>
                    </span>
                  </div>

                  <hr className="border-pp-border" />
                  <div className="flex justify-between items-center text-sm font-semibold">
                    <span className="text-pp-fg-soft">Total Taxes</span>
                    <span className="text-pp-danger tabular-nums">
                      <bdi dir="ltr">{formatMoney(taxBreakdown.totalTaxes, currency)}</bdi>
                    </span>
                  </div>

                  <div className="p-3 bg-pp-success-soft rounded border border-pp-success/30">
                    <div className="flex justify-between items-center">
                      <span className="text-sm font-bold text-pp-fg">Total Landed Cost</span>
                      <span className="text-lg font-bold text-pp-success tabular-nums">
                        <bdi dir="ltr">{formatMoney(taxBreakdown.totalLandedCost, currency)}</bdi>
                      </span>
                    </div>
                    <p className="text-xs text-pp-fg-muted mt-1">
                      CIF (<bdi dir="ltr">{formatMoney(taxBreakdown.cifValueLocal, currency)}</bdi>) + Customs Duty (<bdi dir="ltr">{formatMoney(taxBreakdown.customsDuty, currency)}</bdi>) + Additional Costs (<bdi dir="ltr">{formatMoney(taxBreakdown.additionalCosts, currency)}</bdi>)
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
