'use client'

import { useTranslations } from 'next-intl'
import { dealershipVehicleLabel, bodyTypeKeys, drivetrainKeys, fuelTypeKeys, transmissionKeys, vehicleConditionKeys, enumLabel } from '../../_components/dealership-labels'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useCallback, use } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Home, ChevronRight, Pencil, Trash2, Car, DollarSign,
  Fuel, Settings2, ArrowLeft, Image as ImageIcon
} from 'lucide-react'
import { VehicleInventoryFormModal } from '@/components/modals/VehicleInventoryFormModal'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { PageLoading } from '@/components/ui/loading-spinner'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { vehicleTitle } from '@/lib/dealership/vehicle-names'

interface VehicleDetail {
  id: string
  stockNo: string
  vin: string | null
  make: string | null
  model: string | null
  makeName?: string | null
  modelName?: string | null
  year: number | null
  trim: string | null
  exteriorColor: string | null
  interiorColor: string | null
  mileage: number | null
  condition: string
  bodyType: string | null
  engine: string | null
  transmission: string | null
  fuelType: string | null
  drivetrain: string | null
  purchasePrice: string | null
  askingPrice: string | null
  minimumPrice: string | null
  status: string
  location: string | null
  description: string | null
  features: string[] | null
  photos: string[] | null
  createdAt: string
  updatedAt: string | null
}

const statusColors: Record<string, string> = {
  available: 'bg-pp-success-soft text-pp-success',
  reserved: 'bg-pp-warning-soft text-pp-warning',
  sold: 'bg-pp-info-soft text-pp-info',
  in_transit: 'bg-pp-surface text-pp-info border border-pp-info',
  in_preparation: 'bg-pp-surface text-pp-warning border border-pp-warning',
}

const statusLabels = {
  available: 'shared.available',
  reserved: 'inventoryDetail.reserved',
  sold: 'shared.sold',
  in_transit: 'shared.inTransit',
  in_preparation: 'shared.inPreparation',
} as const

export default function VehicleDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  const { id } = use(params)
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()

  const [vehicle, setVehicle] = useState<VehicleDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [showEditModal, setShowEditModal] = useState(false)

  const fetchVehicle = useCallback(async () => {
    try {
      const res = await fetch(`/api/vehicle-inventory/${id}`)
      if (res.ok) {
        const data = await res.json()
        setVehicle(data)
      } else {
        toast.error(t('inventoryDetail.vehicleNotFound'))
        router.push(`/c/${tenantSlug}/dealership/inventory`)
      }
    } catch (error) {
      console.error('Error fetching vehicle:', error)
      toast.error(t('inventoryDetail.errorLoadingVehicle'))
    } finally {
      setLoading(false)
    }
  }, [id, router, t, tenantSlug])

  useRealtimeData(fetchVehicle, { entityType: 'vehicle-inventory' })

  async function handleDelete() {
    const res = await fetch(`/api/vehicle-inventory/${id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success(t('inventoryDetail.vehicleDeletedSuccessfully'))
      router.push(`/c/${tenantSlug}/dealership/inventory`)
    } else {
      toast.error(t('inventoryDetail.failedToDeleteVehicle'))
    }
  }

  if (loading) {
    return <PageLoading text={t('inventoryDetail.loadingVehicleDetails')} />
  }

  if (!vehicle) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-pp-fg-muted">{t('inventoryDetail.vehicleNotFound')}</p>
      </div>
    )
  }

  const purchasePrice = vehicle.purchasePrice ? parseFloat(vehicle.purchasePrice) : 0
  const askingPrice = vehicle.askingPrice ? parseFloat(vehicle.askingPrice) : 0
  const minimumPrice = vehicle.minimumPrice ? parseFloat(vehicle.minimumPrice) : 0
  const margin = askingPrice > 0 && purchasePrice > 0 ? (askingPrice - purchasePrice) / purchasePrice * 100 : null

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-pp-fg-muted">
        <Link href={`/c/${tenantSlug}/dashboard`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-accent" aria-label={t('shared.dashboard')}>
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/dealership/inventory`} className="hover:text-pp-accent">
          {t('inventoryDetail.title')}
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium"><bdi dir="ltr">{vehicle.stockNo}</bdi></span>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button
            onClick={() => router.push(`/c/${tenantSlug}/dealership/inventory`)}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-fg-soft hover:bg-pp-surface-2 rounded"
          >
            <ArrowLeft size={20} className="rtl:-scale-x-100" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold text-pp-fg">
                {vehicle.year ? `${vehicle.year} ` : ''}
                {vehicleTitle(vehicle) || vehicle.stockNo}
              </h1>
              <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[vehicle.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                {enumLabel(t, statusLabels, vehicle.status)}
              </span>
            </div>
            <p className="text-sm text-pp-fg-muted mt-1">
              {t.rich('inventoryDetail.stockNumber', { stockNo: vehicle.stockNo, code: (value) => <bdi dir="ltr">{value}</bdi> })}
              {vehicle.trim ? ` | ${vehicle.trim}` : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Two Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left - Vehicle Info */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <Car size={18} className="text-pp-info" />
            <h2 className="text-base font-semibold text-pp-fg">{t('inventoryDetail.vehicleInformation')}</h2>
          </div>
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InfoField label={t('shared.make')} value={vehicle.make ?? vehicle.makeName ?? null} />
              <InfoField label={t('shared.model')} value={vehicle.model ?? vehicle.modelName ?? null} />
              <InfoField label={t('shared.year')} value={vehicle.year?.toString()} />
              <InfoField label={t('inventoryDetail.trim')} value={vehicle.trim} />
              <InfoField label={t('shared.vin')} value={vehicle.vin} mono />
              <InfoField label={t('shared.condition')} value={vehicle.condition ? enumLabel(t, vehicleConditionKeys, vehicle.condition) : null} capitalize />
              <InfoField label={t('inventoryDetail.exteriorColor')} value={vehicle.exteriorColor} />
              <InfoField label={t('inventoryDetail.interiorColor')} value={vehicle.interiorColor} />
              <InfoField label={t('inventoryDetail.bodyType')} value={vehicle.bodyType ? enumLabel(t, bodyTypeKeys, vehicle.bodyType) : null} capitalize />
              <InfoField label={t('shared.mileage')} value={vehicle.mileage != null ? t('inventoryDetail.mileageMiles', { value: formatting.formatCount(vehicle.mileage) }) : null} />
            </div>
            <hr className="border-pp-border" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InfoField label={t('inventoryDetail.engine')} value={vehicle.engine} icon={<Settings2 size={14} />} />
              <InfoField label={t('inventoryDetail.transmission')} value={vehicle.transmission ? enumLabel(t, transmissionKeys, vehicle.transmission) : null} />
              <InfoField label={t('inventoryDetail.fuelType')} value={vehicle.fuelType ? enumLabel(t, fuelTypeKeys, vehicle.fuelType) : null} icon={<Fuel size={14} />} capitalize />
              <InfoField label={t('inventoryDetail.drivetrain')} value={vehicle.drivetrain ? enumLabel(t, drivetrainKeys, vehicle.drivetrain) : null} capitalize />
            </div>
            {vehicle.location && (
              <>
                <hr className="border-pp-border" />
                <InfoField label={t('inventoryDetail.location')} value={vehicle.location} />
              </>
            )}
            {vehicle.description && (
              <>
                <hr className="border-pp-border" />
                <div>
                  <span className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.description')}</span>
                  <p className="mt-1 text-sm text-pp-fg-soft whitespace-pre-wrap">{vehicle.description}</p>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right - Pricing */}
        <div className="space-y-6">
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
              <DollarSign size={18} className="text-pp-success" />
              <h2 className="text-base font-semibold text-pp-fg">{t('inventoryDetail.pricing')}</h2>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-pp-surface-2 rounded p-3">
                  <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('inventoryDetail.purchasePrice')}</div>
                  <div className="text-lg font-bold text-pp-fg mt-1 tabular-nums">
                    {purchasePrice > 0 ? <bdi dir="ltr">{formatting.formatMoney(vehicle.purchasePrice, { currency, symbol: false })}</bdi> : '-'}
                  </div>
                </div>
                <div className="bg-pp-success-soft rounded p-3">
                  <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.askingPrice')}</div>
                  <div className="text-lg font-bold text-pp-success mt-1 tabular-nums">
                    {askingPrice > 0 ? <bdi dir="ltr">{formatting.formatMoney(vehicle.askingPrice, { currency, symbol: false })}</bdi> : '-'}
                  </div>
                </div>
                <div className="bg-pp-warning-soft rounded p-3">
                  <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('inventoryDetail.minimumPrice')}</div>
                  <div className="text-lg font-bold text-pp-warning mt-1 tabular-nums">
                    {minimumPrice > 0 ? <bdi dir="ltr">{formatting.formatMoney(vehicle.minimumPrice, { currency, symbol: false })}</bdi> : '-'}
                  </div>
                </div>
                <div className="bg-pp-info-soft rounded p-3">
                  <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('inventoryDetail.margin')}</div>
                  <div className={`text-lg font-bold mt-1 tabular-nums ${
                    margin !== null && margin > 0 ? 'text-pp-info' : 'text-pp-danger'
                  }`}>
                    {margin !== null ? formatting.formatPercent(margin, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '-'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Features */}
          {vehicle.features && vehicle.features.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="px-4 py-3 border-b border-pp-border">
                <h2 className="text-base font-semibold text-pp-fg">{t('inventoryDetail.features')}</h2>
              </div>
              <div className="p-4">
                <div className="flex flex-wrap gap-2">
                  {vehicle.features.map((feature, idx) => (
                    <span
                      key={idx}
                      className="px-2.5 py-1 bg-pp-surface-2 text-pp-fg-soft text-xs rounded-full"
                    >
                      {feature}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Activity & Comments */}
          <DocumentCommentsAndActivity
            documentType="vehicle_inventory"
            documentId={id}
            entityType="vehicle-inventory"
          />
        </div>
      </div>

      {/* Photos Section */}
      {vehicle.photos && vehicle.photos.length > 0 && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <ImageIcon size={18} className="text-pp-info" />
            <h2 className="text-base font-semibold text-pp-fg">{t('inventoryDetail.photos')}</h2>
          </div>
          <div className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {vehicle.photos.map((photo, idx) => (
                <div key={idx} className="relative aspect-video bg-pp-surface-2 rounded overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo}
                    alt={t('inventoryDetail.photoAlt', { name: vehicleTitle(vehicle) || vehicle.stockNo, number: idx + 1 })}
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      <VehicleInventoryFormModal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        onSuccess={() => {
          fetchVehicle()
          setShowEditModal(false)
        }}
        editItem={vehicle}
      />

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        a.push({
          key: 'edit',
          label: t('shared.edit'),
          icon: <Pencil size={14} />,
          variant: 'outline',
          onClick: () => setShowEditModal(true),
        })
        a.push({
          key: 'delete',
          label: t('shared.delete'),
          icon: <Trash2 size={14} />,
          variant: 'danger',
          position: 'left',
          onClick: handleDelete,
          confirmation: {
            title: t('inventoryDetail.deleteVehicle'),
            message: t('inventoryDetail.areYouSureYouWantToDelete', { name: [vehicle.year, dealershipVehicleLabel(vehicle, t('shared.vehicle'))].filter(Boolean).join(' '), stockNo: vehicle.stockNo }),
            variant: 'danger',
            confirmText: t('shared.delete'),
          },
        })
        return a
      })()} />
    </div>
  )
}

function InfoField({
  label,
  value,
  mono,
  capitalize,
  icon,
}: {
  label: string
  value: string | null | undefined
  mono?: boolean
  capitalize?: boolean
  icon?: React.ReactNode
}) {
  return (
    <div>
      <span className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider flex items-center gap-1">
        {icon}
        {label}
      </span>
      <p className={`mt-0.5 text-sm text-pp-fg ${mono ? 'font-mono' : ''} ${capitalize ? 'capitalize' : ''}`}>
        {value ? (mono ? <bdi dir="ltr">{value}</bdi> : value) : <span className="text-pp-fg-muted">-</span>}
      </p>
    </div>
  )
}
