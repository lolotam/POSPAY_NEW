'use client'

import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { currencyNameKeys, enumLabel, localizeApiError } from '../../_components/dealership-labels'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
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
  IMPORT_PURCHASE_CURRENCIES,
  formatImportMoney,
  getImportCurrencyDecimals,
  importMoneyInputStep,
  sumImportMoney,
} from '@/lib/dealership/import-currencies'
import {
  tryValidateImportMoney,
  validateImportDutyRate,
  validateImportExchangeRate,
} from '@/lib/dealership/import-tax-calculator'
import {
  currencyDecimals,
  moneyInputStep,
  mulMoney,
  roundDecimal,
  roundMoney,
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

function validateExchangeRateOrNull(
  raw: string,
  cifCurrency: string,
  companyCurrency: string,
): string | null {
  if (!raw.trim()) return null
  try {
    return validateImportExchangeRate(raw, { cifCurrency, companyCurrency })
  } catch {
    return null
  }
}

function validateDutyRateOrNull(raw: string): string | null {
  try {
    return validateImportDutyRate(raw)
  } catch {
    return null
  }
}

function NewImportPageInner() {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  const router = useRouter()
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()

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

  const sourceAmountStep = importMoneyInputStep(cifCurrency)
  const localAmountStep = moneyInputStep(currency)
  const sourceDecimals = getImportCurrencyDecimals(cifCurrency)
  const sourcePlaceholder = sourceDecimals === 0 ? '0' : sourceDecimals === 3 ? '0.000' : '0.00'
  const sourceErrorText =
    sourceDecimals === 0
      ? t('importsNew.sourceAmountWhole', { currency: cifCurrency })
      : t('importsNew.sourceAmountDecimals', { currency: cifCurrency, decimals: sourceDecimals })
  const isSameCurrency = cifCurrency === currency

  const fobResult = useMemo(
    () =>
      fobValue.trim() === ''
        ? null
        : tryValidateImportMoney(fobValue, cifCurrency, 'FOB value', false),
    [fobValue, cifCurrency],
  )
  const freightResult = useMemo(
    () => tryValidateImportMoney(freightCost, cifCurrency, 'Freight cost', true),
    [freightCost, cifCurrency],
  )
  const insuranceResult = useMemo(
    () => tryValidateImportMoney(insuranceCost, cifCurrency, 'Insurance cost', true),
    [insuranceCost, cifCurrency],
  )
  const additionalResult = useMemo(
    () => tryValidateImportMoney(additionalCosts, currency, 'Additional costs', true),
    [additionalCosts, currency],
  )
  const normalizedDutyRate = useMemo(
    () => validateDutyRateOrNull(customsDutyRate),
    [customsDutyRate],
  )
  const normalizedExchangeRate = useMemo(
    () =>
      isSameCurrency
        ? validateImportExchangeRate('1', { cifCurrency, companyCurrency: currency })
        : validateExchangeRateOrNull(exchangeRate, cifCurrency, currency),
    [isSameCurrency, exchangeRate, cifCurrency, currency],
  )

  const hasValidFob = fobResult?.ok === true
  const hasValidFreight = freightResult.ok
  const hasValidInsurance = insuranceResult.ok
  const hasValidAdditional = additionalResult.ok
  const hasValidDutyRate = normalizedDutyRate !== null
  const hasValidExchangeRate = normalizedExchangeRate !== null

  const hasValidYear = year === 0 || (Number.isInteger(year) && year >= 1900 && year <= 2100)
  const hasValidEngineCc =
    engineCc === 0 || (Number.isInteger(engineCc) && engineCc >= 0 && engineCc <= 2147483647)
  const hasValidEnginePowerKw =
    enginePowerKw === 0 ||
    (Number.isFinite(enginePowerKw) &&
      enginePowerKw >= 0 &&
      enginePowerKw <= 999999.99 &&
      /^\d+(?:\.\d{1,2})?$/.test(String(enginePowerKw)))

  const hasValidSourceInputs = hasValidFob && hasValidFreight && hasValidInsurance
  const canCalculateOrSave =
    hasValidSourceInputs &&
    hasValidAdditional &&
    hasValidDutyRate &&
    hasValidExchangeRate &&
    hasValidYear &&
    hasValidEngineCc &&
    hasValidEnginePowerKw

  const normalizedFob = fobResult?.ok ? fobResult.value : roundDecimal('0', sourceDecimals)
  const normalizedFreight = freightResult.ok ? freightResult.value : roundDecimal('0', sourceDecimals)
  const normalizedInsurance = insuranceResult.ok
    ? insuranceResult.value
    : roundDecimal('0', sourceDecimals)

  // Auto-calculate CIF value using exact money arithmetic in cifCurrency
  const cifValue = useMemo(
    () => sumImportMoney([normalizedFob, normalizedFreight, normalizedInsurance], cifCurrency),
    [normalizedFob, normalizedFreight, normalizedInsurance, cifCurrency],
  )

  const cifValueLocal = useMemo(() => {
    if (!normalizedExchangeRate) return roundMoney('0', currency)
    return mulMoney(cifValue, normalizedExchangeRate, currency)
  }, [cifValue, normalizedExchangeRate, currency])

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
    if (
      !canCalculateOrSave ||
      !fobResult?.ok ||
      !freightResult.ok ||
      !insuranceResult.ok ||
      !additionalResult.ok ||
      !normalizedExchangeRate ||
      !normalizedDutyRate
    ) {
      toast.error(t('importsNew.pleaseEnterValidFobExchangeRateAnd'))
      return
    }

    const isUpdate = Boolean(createdImportId)
    inFlightRef.current = true
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        fobValue: fobResult.value,
        freightCost: freightResult.value,
        insuranceCost: insuranceResult.value,
        cifValue,
        cifCurrency,
        exchangeRate: normalizedExchangeRate,
        cifValueLocal,
        customsImportDutyRate: normalizedDutyRate,
        additionalCosts: additionalResult.value,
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

      // Include fresh tax breakdown only if inputs have not been edited since Calculate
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
        toast.error(localizeApiError(formatting.context.locale, err.error, t) || (isUpdate ? t('importsNew.failedToSaveImport') : t('importsNew.failedToCreateImport')))
        return
      }

      const savedImport = await res.json()
      const targetId = isUpdate ? createdImportId : savedImport.id
      if (!isUpdate) {
        setCreatedImportId(savedImport.id)
      }
      toast.success(
        isUpdate
          ? t('importsNew.importSavedSuccessfully', { importNo: savedImport.importNo })
          : t('importsNew.importCreatedSuccessfully', { importNo: savedImport.importNo }),
      )
      router.push(`/c/${tenantSlug}/dealership/imports/${targetId}`)
    } catch (error) {
      console.error('Failed to create import:', error)
      toast.error(isUpdate ? t('importsNew.failedToSaveImport') : t('importsNew.failedToCreateImport'))
    } finally {
      inFlightRef.current = false
      setSaving(false)
    }
  }

  // Calculate customs duty (requires saved record)
  async function handleCalculateTaxes() {
    if (inFlightRef.current) return
    if (
      !canCalculateOrSave ||
      !fobResult?.ok ||
      !freightResult.ok ||
      !insuranceResult.ok ||
      !additionalResult.ok ||
      !normalizedExchangeRate ||
      !normalizedDutyRate
    ) {
      toast.error(t('importsNew.pleaseEnterValidFobExchangeRateAnd'))
      return
    }

    inFlightRef.current = true
    setCalculating(true)
    try {
      const calcBody = {
        fobValue: fobResult.value,
        freightCost: freightResult.value,
        insuranceCost: insuranceResult.value,
        cifCurrency,
        exchangeRate: normalizedExchangeRate,
        customsDutyRate: normalizedDutyRate,
        additionalCosts: additionalResult.value,
      }

      if (createdImportId) {
        const res = await fetch(`/api/vehicle-imports/${createdImportId}/calculate-tax`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(calcBody),
        })

        if (!res.ok) {
          const err = await res.json()
          toast.error(localizeApiError(formatting.context.locale, err.error, t) || t('importsNew.failedToCalculateTaxes'))
          return
        }

        const result = await res.json()
        setTaxBreakdown(result.breakdown)
        toast.success(t('importsNew.taxesCalculatedSuccessfully'))
      } else {
        const createPayload = {
          fobValue: fobResult.value,
          freightCost: freightResult.value,
          insuranceCost: insuranceResult.value,
          cifValue,
          cifCurrency,
          exchangeRate: normalizedExchangeRate,
          cifValueLocal,
          customsImportDutyRate: normalizedDutyRate,
          additionalCosts: additionalResult.value,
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
          toast.error(localizeApiError(formatting.context.locale, err.error, t) || t('importsNew.failedToCreateImport'))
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
          toast.error(localizeApiError(formatting.context.locale, err.error, t) || t('importsNew.failedToCalculateTaxes'))
          return
        }

        const result = await taxRes.json()
        setTaxBreakdown(result.breakdown)
        toast.success(t('importsNew.importCreatedAndTaxesCalculated', { importNo: newImport.importNo }))
      }
    } catch (error) {
      console.error('Failed to calculate taxes:', error)
      toast.error(t('importsNew.failedToCalculateTaxes'))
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
        <Link href={`/c/${tenantSlug}/dashboard`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-accent" aria-label={t('shared.dashboard')}>
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/dealership/imports`} className="hover:text-pp-accent">
          {t('importsNew.title')}
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">{t('importsNew.newImport')}</span>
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
            <h1 className="text-2xl font-bold text-pp-fg">{t('importsNew.newVehicleImportText')}</h1>
            <p className="text-sm text-pp-fg-muted mt-1">
              {t('importsNew.createANewImportRecordWithCif')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleCalculateTaxes}
            disabled={calculating || saving || !canCalculateOrSave}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm text-pp-warning bg-pp-warning-soft border border-pp-warning rounded hover:bg-pp-warning-soft/80 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {calculating ? <Loader2 size={16} className="animate-spin" /> : <Calculator size={16} />}
            {t('importsNew.calculateTaxes')}
          </button>
          <button
            onClick={handleSave}
            disabled={saving || calculating || !canCalculateOrSave}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {t('importsNew.saveImport')}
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
              <h2 className="text-base font-semibold text-pp-fg">{t('importsNew.vehicleInformation')}</h2>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('shared.make')}</label>
                  <select
                    value={makeId}
                    onChange={(e) => setMakeId(e.target.value)}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    <option value="">{t('importsNew.selectMakePrompt')}</option>
                    {makes.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('shared.model')}</label>
                  <select
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    disabled={!makeId}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent disabled:opacity-50"
                  >
                    <option value="">{t('importsNew.selectModelPrompt')}</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('shared.year')}</label>
                  <input
                    type="number"
                    min={1900}
                    max={2100}
                    step={1}
                    value={year || ''}
                    onChange={(e) => setYear(parseInt(e.target.value) || 0)}
                    placeholder={t('importsNew.yearExample')}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                  {!hasValidYear && (
                    <p className="mt-1 text-xs text-pp-danger">{t('importsNew.enterAYearBetween1900And2100')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('shared.vin')}</label>
                  <input
                    type="text"
                    value={vin}
                    onChange={(e) => setVin(e.target.value)}
                    placeholder={t('importsNew.vehicleIdentificationNumber')}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm font-mono border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.engineCc')}</label>
                  <input
                    type="number"
                    min={0}
                    max={2147483647}
                    step={1}
                    value={engineCc || ''}
                    onChange={(e) => setEngineCc(parseInt(e.target.value) || 0)}
                    placeholder={t('importsNew.eG1500')}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                  {!hasValidEngineCc && (
                    <p className="mt-1 text-xs text-pp-danger">{t('importsNew.enterAnIntegerBetween0And2147483647')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.enginePowerKw')}</label>
                  <input
                    type="number"
                    min={0}
                    max={999999.99}
                    step="0.01"
                    value={enginePowerKw || ''}
                    onChange={(e) => setEnginePowerKw(parseFloat(e.target.value) || 0)}
                    placeholder={t('importsNew.forElectricVehicles')}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                  {!hasValidEnginePowerKw && (
                    <p className="mt-1 text-xs text-pp-danger">{t('importsNew.enterAValueUpTo99999999')}</p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Supplier & References */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
              <Ship size={18} className="text-pp-info" />
              <h2 className="text-base font-semibold text-pp-fg">{t('importsNew.supplierReferences')}</h2>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('shared.supplier')}</label>
                  <select
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    <option value="">{t('importsNew.selectSupplier')}</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.billOfLadingNo')}</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={billOfLadingNo}
                    onChange={(e) => setBillOfLadingNo(e.target.value)}
                    placeholder={t('importsNew.eGMsku1234567')}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.lcNo')}</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={lcNo}
                    onChange={(e) => setLcNo(e.target.value)}
                    placeholder={t('importsNew.letterOfCreditNo')}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.customsDeclarationNo')}</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={customsDeclarationNo}
                    onChange={(e) => setCustomsDeclarationNo(e.target.value)}
                    placeholder={t('importsNew.customsDeclarationNumber')}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.portOfEntry')}</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={portOfEntry}
                    onChange={(e) => setPortOfEntry(e.target.value)}
                    placeholder={t('importsNew.eGShuwaikhPortJebelAli')}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.importCountry')}</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={importCountry}
                    onChange={(e) => setImportCountry(e.target.value)}
                    placeholder={t('importsNew.eGJapanUnitedKingdom')}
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
              <h2 className="text-base font-semibold text-pp-fg">{t('importsNew.cifCustomsComponents')}</h2>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.fobValueRequiredLabel')}</label>
                  <input
                    type="number"
                    step={sourceAmountStep}
                    min="0"
                    value={fobValue}
                    onChange={(e) => {
                      setFobValue(e.target.value)
                      setTaxBreakdown(null)
                    }}
                    placeholder={sourcePlaceholder}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                  {fobValue.trim() !== '' && !hasValidFob && (
                    <p className="mt-1 text-xs text-pp-danger">{sourceErrorText}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.freightCost')}</label>
                  <input
                    type="number"
                    step={sourceAmountStep}
                    min="0"
                    value={freightCost}
                    onChange={(e) => {
                      setFreightCost(e.target.value)
                      setTaxBreakdown(null)
                    }}
                    placeholder={sourcePlaceholder}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                  {!hasValidFreight && (
                    <p className="mt-1 text-xs text-pp-danger">{sourceErrorText}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.insuranceCost')}</label>
                  <input
                    type="number"
                    step={sourceAmountStep}
                    min="0"
                    value={insuranceCost}
                    onChange={(e) => {
                      setInsuranceCost(e.target.value)
                      setTaxBreakdown(null)
                    }}
                    placeholder={sourcePlaceholder}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                  {!hasValidInsurance && (
                    <p className="mt-1 text-xs text-pp-danger">{sourceErrorText}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.cifCurrency')}</label>
                  <select
                    value={cifCurrency}
                    onChange={(e) => {
                      const next = e.target.value
                      setCifCurrency(next)
                      setTaxBreakdown(null)
                    }}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    {IMPORT_PURCHASE_CURRENCIES.map((cur) => (
                      <option key={cur.code} value={cur.code}>{t('importsNew.currencyOption', { code: cur.code, name: enumLabel(t, currencyNameKeys, cur.code) })}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.exchangeRateRequired', { currency })}</label>
                  <input
                    type="number"
                    step="0.000001"
                    min="0"
                    value={isSameCurrency ? '1' : exchangeRate}
                    disabled={isSameCurrency}
                    readOnly={isSameCurrency}
                    onChange={(e) => {
                      setExchangeRate(e.target.value)
                      setTaxBreakdown(null)
                    }}
                    placeholder="0.000000"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent disabled:opacity-60"
                  />
                  {!isSameCurrency && exchangeRate.trim() !== '' && !hasValidExchangeRate && (
                    <p className="mt-1 text-xs text-pp-danger">
                      {t('importsNew.enterAPositiveRateWithUpTo')}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.customsDutyRate')}</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={customsDutyRate}
                    onChange={(e) => {
                      setCustomsDutyRate(e.target.value)
                      setTaxBreakdown(null)
                    }}
                    placeholder="5.00"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                  {!hasValidDutyRate && (
                    <p className="mt-1 text-xs text-pp-danger">
                      {t('importsNew.enterAPercentageFrom0To100')}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">{t('importsNew.additionalCostsCurrency', { currency })}</label>
                  <input
                    type="number"
                    step={localAmountStep}
                    min="0"
                    value={additionalCosts}
                    onChange={(e) => {
                      setAdditionalCosts(e.target.value)
                      setTaxBreakdown(null)
                    }}
                    placeholder={localAmountStep === '0.001' ? '0.000' : '0.00'}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                  {!hasValidAdditional && (
                    <p className="mt-1 text-xs text-pp-danger">
                      {t('importsNew.sourceAmountDecimals', { currency, decimals: currencyDecimals(currency) })}
                    </p>
                  )}
                </div>
              </div>

              {/* CIF Summary */}
              <div className="mt-4 p-3 bg-pp-info-soft rounded border border-pp-info/30">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-pp-fg-soft">{t('shared.cifValueCurrency', { currency: cifCurrency })}</span>
                  <span className="font-semibold text-pp-fg tabular-nums">
                    <bdi dir="ltr">{formatImportMoney(cifValue, cifCurrency)}</bdi>
                  </span>
                </div>
                {hasValidExchangeRate && (
                  <div className="flex justify-between items-center text-sm mt-1">
                    <span className="text-pp-fg-soft">{t('shared.cifValueCurrency', { currency: currency })}</span>
                    <span className="font-bold text-pp-info tabular-nums">
                      <bdi dir="ltr">{formatting.formatMoney(cifValueLocal, { currency })}</bdi>
                    </span>
                  </div>
                )}
                <div className="mt-2 text-xs text-pp-fg-muted">
                  {t('importsNew.cifFormula', {
                    fob: formatImportMoney(normalizedFob, cifCurrency, { symbol: false }),
                    freight: formatImportMoney(normalizedFreight, cifCurrency, { symbol: false }),
                    insurance: formatImportMoney(normalizedInsurance, cifCurrency, { symbol: false }),
                    cif: formatImportMoney(cifValue, cifCurrency, { symbol: false }),
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Customs Calculation */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
              <FileText size={18} className="text-pp-warning" />
              <h2 className="text-base font-semibold text-pp-fg">{t('importsNew.customsCalculation')}</h2>
            </div>
            <div className="p-4">
              {!taxBreakdown ? (
                <div className="text-center py-8">
                  <Calculator size={36} className="mx-auto text-pp-fg-muted mb-3" />
                  <p className="text-sm text-pp-fg-muted">
                    {t('importsNew.fillInTheCifComponentsAndDuty')}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-pp-fg-soft">{t('shared.cifCurrency', { currency: currency })}</span>
                    <span className="text-pp-fg font-medium tabular-nums">
                      <bdi dir="ltr">{formatting.formatMoney(taxBreakdown.cifValueLocal, { currency })}</bdi>
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-pp-fg-soft">
                      {t('importsNew.customsDuty')}
                      <span className="ms-1 text-xs text-pp-fg-muted">{t('shared.rateInParentheses', { rate: formatting.context.locale === 'en' ? `${taxBreakdown.customsDutyRate}%` : formatting.formatPercent(taxBreakdown.customsDutyRate) })}</span>
                    </span>
                    <span className="text-pp-fg font-medium tabular-nums">
                      <bdi dir="ltr">{formatting.formatMoney(taxBreakdown.customsDuty, { currency })}</bdi>
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-pp-fg-soft">{t('importsNew.additionalCosts')}</span>
                    <span className="text-pp-fg font-medium tabular-nums">
                      <bdi dir="ltr">{formatting.formatMoney(taxBreakdown.additionalCosts, { currency })}</bdi>
                    </span>
                  </div>

                  <hr className="border-pp-border" />
                  <div className="flex justify-between items-center text-sm font-semibold">
                    <span className="text-pp-fg-soft">{t('importsNew.totalTaxes')}</span>
                    <span className="text-pp-danger tabular-nums">
                      <bdi dir="ltr">{formatting.formatMoney(taxBreakdown.totalTaxes, { currency })}</bdi>
                    </span>
                  </div>

                  <div className="p-3 bg-pp-success-soft rounded border border-pp-success/30">
                    <div className="flex justify-between items-center">
                      <span className="text-sm font-bold text-pp-fg">{t('importsNew.totalLandedCost')}</span>
                      <span className="text-lg font-bold text-pp-success tabular-nums">
                        <bdi dir="ltr">{formatting.formatMoney(taxBreakdown.totalLandedCost, { currency })}</bdi>
                      </span>
                    </div>
                    <p className="text-xs text-pp-fg-muted mt-1">
                      {t.rich('importsNew.landedCostFormula', {
                        cif: formatting.formatMoney(taxBreakdown.cifValueLocal, { currency }),
                        duty: formatting.formatMoney(taxBreakdown.customsDuty, { currency }),
                        additional: formatting.formatMoney(taxBreakdown.additionalCosts, { currency }),
                        amount: (value) => <bdi dir="ltr">{value}</bdi>,
                      })}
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

export default function NewImportPage() {
  return (
    <CompanyScopeGuard>
      <NewImportPageInner />
    </CompanyScopeGuard>
  )
}
