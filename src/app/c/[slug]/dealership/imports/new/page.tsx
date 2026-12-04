'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Home, ChevronRight, Save, Calculator, Ship,
  FileText, DollarSign, Car, Loader2
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { SRI_LANKA_PORTS, IMPORT_CURRENCIES } from '@/lib/dealership/tax-rates'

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
  cifValueLkr: number
  customsImportDuty: number
  customsImportDutyRate: number
  surcharge: number
  surchargeRate: number
  exciseDuty: number
  exciseDutyRate: number
  luxuryTax: number
  luxuryTaxRate: number
  palCharge: number
  palRate: number
  cessFee: number
  cessRate: number
  vatAmount: number
  vatRate: number
  totalTaxes: number
  totalLandedCost: number
}

const FUEL_TYPES = ['petrol', 'diesel', 'hybrid', 'electric'] as const
const VEHICLE_TYPES = ['car', 'suv', 'van', 'truck', 'bus', 'motorcycle'] as const
const CONDITIONS = ['new', 'used'] as const

export default function NewImportPage() {
  const router = useRouter()
  const { tenantSlug } = useCompany()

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
  const [fuelType, setFuelType] = useState<string>('petrol')
  const [vehicleType, setVehicleType] = useState<string>('car')
  const [condition, setCondition] = useState<string>('new')

  // Form state - Supplier & References
  const [supplierId, setSupplierId] = useState('')
  const [billOfLadingNo, setBillOfLadingNo] = useState('')
  const [lcNo, setLcNo] = useState('')
  const [customsDeclarationNo, setCustomsDeclarationNo] = useState('')
  const [portOfEntry, setPortOfEntry] = useState('')
  const [importCountry, setImportCountry] = useState('')

  // Form state - CIF Components
  const [fobValue, setFobValue] = useState<number>(0)
  const [freightCost, setFreightCost] = useState<number>(0)
  const [insuranceCost, setInsuranceCost] = useState<number>(0)
  const [cifCurrency, setCifCurrency] = useState('USD')
  const [exchangeRate, setExchangeRate] = useState<number>(0)

  // Tax calculation
  const [taxBreakdown, setTaxBreakdown] = useState<TaxBreakdown | null>(null)
  const [calculating, setCalculating] = useState(false)

  // UI state
  const [saving, setSaving] = useState(false)
  const [createdImportId, setCreatedImportId] = useState<string | null>(null)
  const inFlightRef = useRef(false)

  // Auto-calculate CIF value
  const cifValue = useMemo(() => fobValue + freightCost + insuranceCost, [fobValue, freightCost, insuranceCost])
  const cifValueLkr = useMemo(() => cifValue * exchangeRate, [cifValue, exchangeRate])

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
    if (!fobValue || !exchangeRate) {
      toast.error('FOB Value and Exchange Rate are required')
      return
    }

    const isUpdate = Boolean(createdImportId)
    inFlightRef.current = true
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        fobValue,
        freightCost,
        insuranceCost,
        cifValue,
        cifCurrency,
        exchangeRate,
        cifValueLkr,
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
        payload.customsImportDuty = taxBreakdown.customsImportDuty
        payload.customsImportDutyRate = taxBreakdown.customsImportDutyRate
        payload.surcharge = taxBreakdown.surcharge
        payload.surchargeRate = taxBreakdown.surchargeRate
        payload.exciseDuty = taxBreakdown.exciseDuty
        payload.exciseDutyRate = taxBreakdown.exciseDutyRate
        payload.luxuryTax = taxBreakdown.luxuryTax
        payload.luxuryTaxRate = taxBreakdown.luxuryTaxRate
        payload.vatAmount = taxBreakdown.vatAmount
        payload.vatRate = taxBreakdown.vatRate
        payload.palCharge = taxBreakdown.palCharge
        payload.cessFee = taxBreakdown.cessFee
        payload.totalTaxes = taxBreakdown.totalTaxes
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

  // Calculate taxes (requires saved record)
  async function handleCalculateTaxes() {
    if (inFlightRef.current) return
    if (!fobValue || !exchangeRate) {
      toast.error('FOB Value and Exchange Rate are required to calculate taxes')
      return
    }

    inFlightRef.current = true
    setCalculating(true)
    try {
      // If we already have a created import, use the calculate-tax endpoint
      if (createdImportId) {
        const res = await fetch(`/api/vehicle-imports/${createdImportId}/calculate-tax`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fobValue,
            freightCost,
            insuranceCost,
            exchangeRate,
            engineCapacityCc: engineCc,
            enginePowerKw: enginePowerKw || undefined,
            fuelType,
            vehicleType,
            condition,
            yearOfManufacture: year,
          }),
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
        // First create the import, then calculate taxes
        const createPayload = {
          fobValue,
          freightCost,
          insuranceCost,
          cifValue,
          cifCurrency,
          exchangeRate,
          cifValueLkr,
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

        // Now calculate taxes
        const taxRes = await fetch(`/api/vehicle-imports/${newImport.id}/calculate-tax`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fobValue,
            freightCost,
            insuranceCost,
            exchangeRate,
            engineCapacityCc: engineCc,
            enginePowerKw: enginePowerKw || undefined,
            fuelType,
            vehicleType,
            condition,
            yearOfManufacture: year,
          }),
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
              Create a new import record with CIF and tax calculations
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleCalculateTaxes}
            disabled={calculating || saving || !fobValue || !exchangeRate}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm text-pp-warning bg-pp-warning-soft border border-pp-warning rounded hover:bg-pp-warning-soft/80 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {calculating ? <Loader2 size={16} className="animate-spin" /> : <Calculator size={16} />}
            Calculate Taxes
          </button>
          <button
            onClick={handleSave}
            disabled={saving || calculating || !fobValue || !exchangeRate}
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
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Fuel Type</label>
                  <select
                    value={fuelType}
                    onChange={(e) => setFuelType(e.target.value)}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    {FUEL_TYPES.map((ft) => (
                      <option key={ft} value={ft}>{ft.charAt(0).toUpperCase() + ft.slice(1)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Vehicle Type</label>
                  <select
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    {VEHICLE_TYPES.map((vt) => (
                      <option key={vt} value={vt}>{vt.toUpperCase()}</option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Condition</label>
                  <div className="flex gap-4">
                    {CONDITIONS.map((c) => (
                      <label key={c} className="min-h-[44px] xl:min-h-0 flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="condition"
                          value={c}
                          checked={condition === c}
                          onChange={(e) => setCondition(e.target.value)}
                          className="text-pp-accent focus:ring-pp-ring"
                        />
                        <span className="text-sm text-pp-fg-soft capitalize">{c}</span>
                      </label>
                    ))}
                  </div>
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
                    placeholder="CUSDEC number"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Port of Entry</label>
                  <select
                    value={portOfEntry}
                    onChange={(e) => setPortOfEntry(e.target.value)}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    <option value="">Select port...</option>
                    {SRI_LANKA_PORTS.map((port) => (
                      <option key={port} value={port}>{port}</option>
                    ))}
                  </select>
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
          {/* CIF Components */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
              <DollarSign size={18} className="text-pp-success" />
              <h2 className="text-base font-semibold text-pp-fg">CIF Components</h2>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">FOB Value *</label>
                  <input
                    type="number"
                    step="0.01"
                    value={fobValue || ''}
                    onChange={(e) => setFobValue(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Freight Cost</label>
                  <input
                    type="number"
                    step="0.01"
                    value={freightCost || ''}
                    onChange={(e) => setFreightCost(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Insurance Cost</label>
                  <input
                    type="number"
                    step="0.01"
                    value={insuranceCost || ''}
                    onChange={(e) => setInsuranceCost(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">CIF Currency</label>
                  <select
                    value={cifCurrency}
                    onChange={(e) => setCifCurrency(e.target.value)}
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  >
                    {IMPORT_CURRENCIES.map((cur) => (
                      <option key={cur.code} value={cur.code}>{cur.code} - {cur.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase tracking-wider mb-1">Exchange Rate (to LKR) *</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={exchangeRate || ''}
                    onChange={(e) => setExchangeRate(parseFloat(e.target.value) || 0)}
                    placeholder="0.000000"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
                  />
                </div>
              </div>

              {/* CIF Summary */}
              <div className="mt-4 p-3 bg-pp-info-soft rounded border border-pp-info/30">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-pp-fg-soft">CIF Value ({cifCurrency})</span>
                  <span className="font-semibold text-pp-fg tabular-nums">
                    <bdi dir="ltr">{cifValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</bdi>
                  </span>
                </div>
                {exchangeRate > 0 && (
                  <div className="flex justify-between items-center text-sm mt-1">
                    <span className="text-pp-fg-soft">CIF Value (LKR)</span>
                    <span className="font-bold text-pp-info tabular-nums">
                      LKR <bdi dir="ltr">{cifValueLkr.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</bdi>
                    </span>
                  </div>
                )}
                <div className="mt-2 text-xs text-pp-fg-muted">
                  FOB ({fobValue.toLocaleString()}) + Freight ({freightCost.toLocaleString()}) + Insurance ({insuranceCost.toLocaleString()}) = CIF ({cifValue.toLocaleString()})
                </div>
              </div>
            </div>
          </div>

          {/* Tax Breakdown */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
              <FileText size={18} className="text-pp-warning" />
              <h2 className="text-base font-semibold text-pp-fg">Tax Calculation</h2>
            </div>
            <div className="p-4">
              {!taxBreakdown ? (
                <div className="text-center py-8">
                  <Calculator size={36} className="mx-auto text-pp-fg-muted mb-3" />
                  <p className="text-sm text-pp-fg-muted">
                    Fill in the CIF components and vehicle details, then click &quot;Calculate Taxes&quot; to see the full breakdown.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <TaxRow label="Customs Import Duty (CID)" rate={taxBreakdown.customsImportDutyRate} amount={taxBreakdown.customsImportDuty} />
                  <TaxRow label="Surcharge" rate={taxBreakdown.surchargeRate} amount={taxBreakdown.surcharge} rateNote="of CID" />
                  <TaxRow label="Excise Duty" rate={taxBreakdown.exciseDutyRate} amount={taxBreakdown.exciseDuty} />
                  <TaxRow label="Luxury Tax" rate={taxBreakdown.luxuryTaxRate} amount={taxBreakdown.luxuryTax} />
                  <TaxRow label="PAL (Port Authority Levy)" rate={taxBreakdown.palRate} amount={taxBreakdown.palCharge} />
                  <TaxRow label="CESS" rate={taxBreakdown.cessRate} amount={taxBreakdown.cessFee} rateNote="of CID+Sur" />
                  <TaxRow label="VAT" rate={taxBreakdown.vatRate} amount={taxBreakdown.vatAmount} />

                  <hr className="border-pp-border" />
                  <div className="flex justify-between items-center text-sm font-semibold">
                    <span className="text-pp-fg-soft">Total Taxes</span>
                    <span className="text-pp-danger tabular-nums">
                      LKR <bdi dir="ltr">{taxBreakdown.totalTaxes.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</bdi>
                    </span>
                  </div>

                  <div className="p-3 bg-pp-success-soft rounded border border-pp-success/30">
                    <div className="flex justify-between items-center">
                      <span className="text-sm font-bold text-pp-fg">Total Landed Cost</span>
                      <span className="text-lg font-bold text-pp-success tabular-nums">
                        LKR <bdi dir="ltr">{taxBreakdown.totalLandedCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</bdi>
                      </span>
                    </div>
                    <p className="text-xs text-pp-fg-muted mt-1">
                      CIF (LKR <bdi dir="ltr">{taxBreakdown.cifValueLkr?.toLocaleString()}</bdi>) + Taxes (LKR <bdi dir="ltr">{taxBreakdown.totalTaxes.toLocaleString()}</bdi>)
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

function TaxRow({ label, rate, amount, rateNote }: { label: string; rate: number; amount: number; rateNote?: string }) {
  return (
    <div className="flex justify-between items-center text-sm">
      <span className="text-pp-fg-soft">
        {label}
        <span className="ms-1 text-xs text-pp-fg-muted">
          ({rate}%{rateNote ? ` ${rateNote}` : ''})
        </span>
      </span>
      <span className="text-pp-fg font-medium tabular-nums">
        LKR <bdi dir="ltr">{amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</bdi>
      </span>
    </div>
  )
}
