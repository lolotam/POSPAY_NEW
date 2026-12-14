import { vehicleListLabel, vehicleTitle, type VehicleLabelSource } from '@/lib/dealership/vehicle-names'

export const vehicleConditionKeys = {
  new: 'vehicleConditions.new',
  used: 'vehicleConditions.used',
  certified_preowned: 'vehicleConditions.certified_preowned',
  demo: 'vehicleConditions.demo',
} as const

export const tradeInConditionKeys = {
  new: 'tradeInConditions.new',
  excellent: 'tradeInConditions.excellent',
  good: 'tradeInConditions.good',
  fair: 'tradeInConditions.fair',
  poor: 'tradeInConditions.poor',
  salvage: 'tradeInConditions.salvage',
  used: 'tradeInConditions.used',
} as const

export const bodyTypeKeys = {
  sedan: 'bodyTypes.sedan',
  suv: 'bodyTypes.suv',
  truck: 'bodyTypes.truck',
  coupe: 'bodyTypes.coupe',
  convertible: 'bodyTypes.convertible',
  hatchback: 'bodyTypes.hatchback',
  wagon: 'bodyTypes.wagon',
  van: 'bodyTypes.van',
  minivan: 'bodyTypes.minivan',
  crossover: 'bodyTypes.crossover',
  pickup: 'bodyTypes.pickup',
  other: 'bodyTypes.other',
} as const

export const transmissionKeys = {
  automatic: 'transmissions.automatic',
  manual: 'transmissions.manual',
  cvt: 'transmissions.cvt',
  dct: 'transmissions.dct',
  other: 'transmissions.other',
} as const

export const fuelTypeKeys = {
  gasoline: 'fuelTypes.gasoline',
  diesel: 'fuelTypes.diesel',
  hybrid: 'fuelTypes.hybrid',
  electric: 'fuelTypes.electric',
  plug_in_hybrid: 'fuelTypes.plug_in_hybrid',
  flex_fuel: 'fuelTypes.flex_fuel',
  petrol: 'fuelTypes.petrol',
  other: 'fuelTypes.other',
} as const

export const drivetrainKeys = {
  fwd: 'drivetrains.fwd',
  rwd: 'drivetrains.rwd',
  awd: 'drivetrains.awd',
  "4wd": 'drivetrains.4wd',
  FWD: 'drivetrains.FWD',
  RWD: 'drivetrains.RWD',
  AWD: 'drivetrains.AWD',
  "4WD": 'drivetrains.4WD',
} as const

export const documentTypeKeys = {
  bill_of_lading: 'documentTypes.bill_of_lading',
  letter_of_credit: 'documentTypes.letter_of_credit',
  customs_declaration: 'documentTypes.customs_declaration',
  insurance_certificate: 'documentTypes.insurance_certificate',
  registration_certificate: 'documentTypes.registration_certificate',
  revenue_license: 'documentTypes.revenue_license',
  emission_certificate: 'documentTypes.emission_certificate',
  purchase_invoice: 'documentTypes.purchase_invoice',
  tax_receipt: 'documentTypes.tax_receipt',
  inspection_report: 'documentTypes.inspection_report',
  dealer_contract: 'documentTypes.dealer_contract',
  dealer_license: 'documentTypes.dealer_license',
  warranty_certificate: 'documentTypes.warranty_certificate',
  other: 'documentTypes.other',
} as const

export const documentStatusKeys = {
  valid: 'documentStatuses.valid',
  expired: 'documentStatuses.expired',
  revoked: 'documentStatuses.revoked',
  pending: 'documentStatuses.pending',
} as const

export const paymentTypeKeys = {
  advance: 'paymentTypes.advance',
  settlement: 'paymentTypes.settlement',
  commission: 'paymentTypes.commission',
  refund: 'paymentTypes.refund',
  adjustment: 'paymentTypes.adjustment',
} as const

export const paymentDirectionKeys = {
  inbound: 'paymentDirections.inbound',
  outbound: 'paymentDirections.outbound',
} as const

export const paymentMethodKeys = {
  cash: 'paymentMethods.cash',
  bank_transfer: 'paymentMethods.bank_transfer',
  cheque: 'paymentMethods.cheque',
  offset: 'paymentMethods.offset',
} as const

export const currencyNameKeys = {
  USD: 'currencies.USD',
  EUR: 'currencies.EUR',
  GBP: 'currencies.GBP',
  JPY: 'currencies.JPY',
  KWD: 'currencies.KWD',
  SAR: 'currencies.SAR',
  AED: 'currencies.AED',
  BHD: 'currencies.BHD',
  OMR: 'currencies.OMR',
  QAR: 'currencies.QAR',
  JOD: 'currencies.JOD',
  CNY: 'currencies.CNY',
  AUD: 'currencies.AUD',
  CAD: 'currencies.CAD',
  CHF: 'currencies.CHF',
  SGD: 'currencies.SGD',
  THB: 'currencies.THB',
  KRW: 'currencies.KRW',
  INR: 'currencies.INR',
} as const

const apiErrorKeys = {
  'Unauthorized': 'apiErrors.unauthorized',
  'Not found': 'apiErrors.notFound',
  'A vehicle with this VIN already exists': 'apiErrors.duplicateVin',
  'A vehicle with this stock number already exists': 'apiErrors.duplicateStock',
  'Could not allocate an unused stock number': 'apiErrors.unavailableStock',
  'This vehicle was modified by another user. Please refresh and try again.': 'apiErrors.vehicleModified',
  'Salesperson must belong to this company': 'apiErrors.salespersonCompany',
  'Salesperson must match one staff member': 'apiErrors.salespersonMatch',
  'Customer not found': 'apiErrors.customerNotFound',
  'Vehicle not found': 'apiErrors.vehicleNotFound',
  'Vehicle is not active': 'apiErrors.inactiveVehicle',
  'Test drive not found': 'apiErrors.testDriveNotFound',
  'Dealer code already exists': 'apiErrors.duplicateDealerCode',
  'Cannot delete cleared or registered imports': 'apiErrors.cannotDeleteImport',
} as const

export function labelKey<Key extends string>(
  keys: Readonly<Record<string, Key>>,
  value: string | null | undefined,
): Key | 'shared.unknown' {
  return value && Object.hasOwn(keys, value) ? keys[value] : 'shared.unknown'
}

/**
 * The label of a stored enum value. A value the map does not know is shown as
 * it is stored, never hidden behind "unknown": the column of the record is free
 * text in places and other screens write their own values into it.
 */
export function enumLabel<Key extends string>(
  translate: (key: Key) => string,
  keys: Readonly<Record<string, Key>>,
  value: string | null | undefined,
): string {
  if (!value) return translate('shared.unknown' as Key)
  return Object.hasOwn(keys, value) ? translate(keys[value]) : value
}

type ApiErrorKey = (typeof apiErrorKeys)[keyof typeof apiErrorKeys]

export function localizeApiError(
  locale: string,
  message: unknown,
  translate: (key: ApiErrorKey) => string,
): string | undefined {
  if (typeof message !== 'string' || !message) return
  if (locale === 'en') return message
  const key = labelKey(apiErrorKeys, message)
  return key === 'shared.unknown' ? undefined : translate(key)
}

export function dealershipVehicleLabel(vehicle: VehicleLabelSource, fallback: string): string {
  return vehicleTitle(vehicle) || (vehicle.year ? String(vehicle.year) : fallback)
}

export function dealershipVehicleListLabel(vehicle: VehicleLabelSource, fallback: string): string {
  return (vehicleTitle(vehicle) || vehicle.year) ? vehicleListLabel(vehicle) : fallback
}
