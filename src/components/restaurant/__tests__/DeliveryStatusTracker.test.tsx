import type { ComponentType } from 'react'
import { screen } from '@testing-library/react'
import { createFormatting, resolveDateFormat, resolveTimeFormat, resolveTimeZone } from '@/i18n/formatting'
import type { DeliveryTermsProjection } from '@/lib/pos/delivery/acceptance'
import { renderWithIntl } from '@/test-utils/intl'
import { DeliveryStatusTracker } from '../DeliveryStatusTracker'

// Expected T084 dispatch projection contract aligned with deliveryTermsProjection().
// Kept local until DeliveryStatusTracker exports and accepts these optional props
// so tsc and ts-jest avoid missing-export/type-only red before implementation.
interface DispatchDetails {
  deliveryTerms: DeliveryTermsProjection | null
  deliveryAddress: string | null
  deliveryPhone: string | null
  deliveryNotes: string | null
  deliveryFee: string | null
  driverName: string | null
  driverPhone: string | null
}

interface DeliveryStatusTrackerTestProps {
  status: string
  estimatedTime?: string | null
  actualTime?: string | null
  delivery?: DispatchDetails
  currency?: string
}

// Sound contravariant assignment: runs the real component with no mock.
const Tracker: ComponentType<DeliveryStatusTrackerTestProps> = DeliveryStatusTracker

// 2026-12-20T19:29:00Z = 22:29 Asia/Kuwait (accepted before the 22:30 cutoff, AC-076).
// 2026-12-20T20:30:00Z = 23:30 Asia/Kuwait (post-closing ETA, AC-076).
// 2026-12-20T20:55:00Z = 23:55 Asia/Kuwait.
const ACCEPTED_AT = '2026-12-20T19:29:00.000Z'
const ESTIMATED_TIME = '2026-12-20T20:30:00.000Z'
const ACTUAL_TIME = '2026-12-20T20:55:00.000Z'

const ACCEPTED_TERMS: DeliveryTermsProjection = {
  state: 'accepted',
  policyMode: 'governed',
  acceptedAt: ACCEPTED_AT,
  timeZone: 'Asia/Kuwait',
  areaId: '11111111-1111-4111-8111-111111111111',
  areaNameAr: 'السالمية',
  areaNameEn: 'Salmiya',
  uncoveredDestination: null,
  address: 'Block 2',
  phone: '00123456',
  notes: 'Side door',
  policyRevision: 3,
  interval: {
    localDate: '2026-12-20',
    openLocal: '10:00',
    closeLocal: '23:00',
    cutoffLocal: '22:30',
  },
  eligibleAmount: '6.000',
  minimumOrder: '3.000',
  shortfall: null,
  baseFee: '0.750',
  freeDeliveryFrom: '10.000',
  ordinaryFee: '0.750',
  deliveryFee: '0.750',
  amountDue: '6.750',
  currency: 'KWD',
  decisionRevision: 1,
  quoteFingerprint: 'a'.repeat(64),
  exceptions: [],
}

const MANUAL_TERMS: DeliveryTermsProjection = {
  state: 'manual',
  policyMode: 'manual',
  acceptedAt: ACCEPTED_AT,
  timeZone: null,
  areaId: null,
  areaNameAr: null,
  areaNameEn: null,
  uncoveredDestination: null,
  address: 'Manual street',
  phone: null,
  notes: null,
  policyRevision: null,
  interval: null,
  eligibleAmount: null,
  minimumOrder: null,
  shortfall: null,
  baseFee: null,
  freeDeliveryFrom: null,
  ordinaryFee: null,
  deliveryFee: '0.000',
  amountDue: null,
  currency: 'KWD',
  decisionRevision: 1,
  quoteFingerprint: null,
  exceptions: [],
}

function makeDispatch(overrides: Partial<DispatchDetails> = {}): DispatchDetails {
  return {
    deliveryTerms: ACCEPTED_TERMS,
    deliveryAddress: 'Old address',
    deliveryPhone: '99999999',
    deliveryNotes: 'Old note',
    deliveryFee: '2.000',
    driverName: null,
    driverPhone: null,
    ...overrides,
  }
}

function expectedWallTime(value: string, locale: 'en' | 'ar'): string {
  return createFormatting({
    locale,
    channel: 'screen',
    dateFormat: resolveDateFormat(null, locale),
    timeFormat: resolveTimeFormat(null),
    timeZone: resolveTimeZone({ tenantTimeZone: 'Asia/Kuwait' }),
    currency: 'KWD',
    referenceTime: new Date('2026-12-20T20:00:00.000Z'),
  }).formatWallTime(value)
}

function renderTracker(
  overrides: Partial<DispatchDetails> = {},
  options: {
    locale?: 'en' | 'ar'
    status?: string
    estimatedTime?: string | null
    actualTime?: string | null
  } = {},
) {
  const locale = options.locale ?? 'en'
  const status = options.status ?? 'dispatched'
  const estimatedTime = options.estimatedTime === undefined ? ESTIMATED_TIME : options.estimatedTime
  const actualTime = options.actualTime ?? null
  return renderWithIntl(
    <Tracker
      status={status}
      delivery={makeDispatch(overrides)}
      currency="KWD"
      estimatedTime={estimatedTime}
      actualTime={actualTime}
    />,
    { locale },
  )
}

describe('DeliveryStatusTracker', () => {
  it('shows the agreed English area, destination, fee, driver and ETA separately from kitchen state', () => {
    renderTracker({ driverName: 'Ali', driverPhone: '55550000' })
    for (const value of ['Salmiya', 'Block 2', '00123456', 'Side door', 'Ali', '55550000', 'Dispatched']) {
      expect(screen.getByText(value)).toBeInTheDocument()
    }
    expect(screen.getByText(/0\.750/)).toBeInTheDocument()
    expect(screen.getByText(`ETA: ${expectedWallTime(ESTIMATED_TIME, 'en')}`)).toBeInTheDocument()
    expect(screen.queryByText(/Old address|Old note|99999999|2\.000|kitchen/i)).toBeNull()
  })

  it('shows the agreed Arabic area, destination and positive fee using Latin digits', () => {
    const { container } = renderTracker(
      {
        deliveryTerms: {
          ...ACCEPTED_TERMS,
          address: 'قطعة 2',
          notes: 'الباب الجانبي',
        },
        deliveryAddress: 'عنوان قديم',
        deliveryNotes: 'ملاحظة قديمة',
      },
      { locale: 'ar' },
    )
    for (const value of ['السالمية', 'قطعة 2', '00123456', 'الباب الجانبي', 'تم الإرسال']) {
      expect(screen.getByText(value)).toBeInTheDocument()
    }
    expect(screen.getByText(/0\.750/)).toBeInTheDocument()
    expect(screen.getByText(`الوقت المتوقع: ${expectedWallTime(ESTIMATED_TIME, 'ar')}`)).toBeInTheDocument()
    expect(screen.queryByText(/Salmiya|عنوان قديم|ملاحظة قديمة|99999999|2\.000/)).toBeNull()
    expect(container.textContent).not.toMatch(/[٠-٩]/)
  })

  it('labels confirmed zero as free in Arabic using the saved Arabic area', () => {
    const { container } = renderTracker(
      {
        deliveryTerms: {
          ...ACCEPTED_TERMS,
          eligibleAmount: '10.000',
          ordinaryFee: '0.000',
          deliveryFee: '0.000',
          amountDue: '10.000',
        },
      },
      { locale: 'ar' },
    )
    expect(screen.getByText('السالمية')).toBeInTheDocument()
    expect(screen.getByText('توصيل مجاني')).toBeInTheDocument()
    expect(screen.queryByText(/Salmiya|2\.000/)).toBeNull()
    expect(container.textContent).not.toMatch(/[٠-٩]/)
  })

  it('shows a manual destination with confirmed zero fee without inventing an area or contact', () => {
    renderTracker({ deliveryTerms: MANUAL_TERMS })
    expect(screen.getByText('Manual street')).toBeInTheDocument()
    expect(screen.getByText('Free delivery')).toBeInTheDocument()
    expect(screen.queryByText(/Delivery area|Outside delivery area|Old address|Old note|99999999|2\.000/)).toBeNull()
  })

  it('identifies an uncovered destination and its final exception fee without leaking an area', () => {
    renderTracker({
      deliveryTerms: {
        ...ACCEPTED_TERMS,
        areaId: null,
        areaNameAr: null,
        areaNameEn: null,
        uncoveredDestination: 'Beyond gate 4',
        minimumOrder: null,
        baseFee: null,
        freeDeliveryFrom: null,
        ordinaryFee: null,
        deliveryFee: '0.250',
        amountDue: '6.250',
        exceptions: [{ types: ['OUT_OF_ZONE'], previousFee: null, newFee: '0.250' }],
      },
    })
    expect(screen.getByText('Outside delivery area')).toBeInTheDocument()
    expect(screen.getByText('Beyond gate 4')).toBeInTheDocument()
    expect(screen.getByText(/0\.250/)).toBeInTheDocument()
    expect(screen.queryByText(/Salmiya|السالمية|Old address|Old note|99999999|2\.000/)).toBeNull()
  })

  it('preserves the historical destination and contact without calling an unknown legacy charge free', () => {
    renderTracker({
      deliveryTerms: null,
      deliveryNotes: 'Legacy gate note',
      deliveryFee: null,
    })
    expect(screen.getByText('Old address')).toBeInTheDocument()
    expect(screen.getByText('99999999')).toBeInTheDocument()
    expect(screen.getByText('Legacy gate note')).toBeInTheDocument()
    expect(screen.queryByText(/Delivery area|Outside delivery area|Free delivery|توصيل مجاني|0\.000/)).toBeNull()
  })

  it('preserves a known historical delivery fee and driver without inventing an area or free label', () => {
    renderTracker({
      deliveryTerms: null,
      deliveryNotes: 'Leave at reception',
      deliveryFee: '0.500',
      driverName: 'Sami',
      driverPhone: '55551111',
    })
    for (const value of ['Old address', '99999999', 'Leave at reception', 'Sami', '55551111']) {
      expect(screen.getByText(value)).toBeInTheDocument()
    }
    expect(screen.getByText(/0\.500/)).toBeInTheDocument()
    expect(screen.queryByText(/Delivery area|Outside delivery area|Free delivery|توصيل مجاني|0\.000/)).toBeNull()
  })

  it('keeps ETA and delivered time distinct when delivery terms are missing', () => {
    renderTracker(
      {
        deliveryTerms: null,
        deliveryAddress: null,
        deliveryPhone: null,
        deliveryNotes: null,
        deliveryFee: null,
      },
      { actualTime: ACTUAL_TIME },
    )
    expect(screen.getByText('Dispatched')).toBeInTheDocument()
    expect(screen.getByText(`ETA: ${expectedWallTime(ESTIMATED_TIME, 'en')}`)).toBeInTheDocument()
    expect(screen.getByText(`Delivered: ${expectedWallTime(ACTUAL_TIME, 'en')}`)).toBeInTheDocument()
    expect(screen.queryByText(/Delivery area|Outside delivery area|Free delivery|توصيل مجاني|0\.000/)).toBeNull()
  })

  it('keeps the accepted area and fee unchanged as driver and status move to delivered or failed', () => {
    const view = renderTracker({}, { status: 'pending', estimatedTime: null })
    expect(screen.getByText('Pending')).toBeInTheDocument()
    expect(screen.getByText('Salmiya')).toBeInTheDocument()
    expect(screen.getByText(/0\.750/)).toBeInTheDocument()
    expect(screen.queryByText(/2\.000|Ali|ETA:/)).toBeNull()

    const assigned = makeDispatch({ driverName: 'Ali', driverPhone: '55550000' })

    view.rerender(
      <Tracker status="dispatched" delivery={assigned} currency="KWD" estimatedTime={ESTIMATED_TIME} />,
    )
    expect(screen.getByText('Ali')).toBeInTheDocument()
    expect(screen.getByText('55550000')).toBeInTheDocument()
    expect(screen.getByText(`ETA: ${expectedWallTime(ESTIMATED_TIME, 'en')}`)).toBeInTheDocument()
    expect(screen.getByText('Salmiya')).toBeInTheDocument()
    expect(screen.getByText(/0\.750/)).toBeInTheDocument()
    expect(screen.queryByText(/2\.000/)).toBeNull()

    view.rerender(
      <Tracker status="in_transit" delivery={assigned} currency="KWD" estimatedTime={ESTIMATED_TIME} />,
    )
    expect(screen.getByText('In Transit')).toBeInTheDocument()
    expect(screen.getByText('Salmiya')).toBeInTheDocument()
    expect(screen.getByText(/0\.750/)).toBeInTheDocument()
    expect(screen.queryByText(/2\.000/)).toBeNull()

    view.rerender(
      <Tracker
        status="delivered"
        delivery={assigned}
        currency="KWD"
        estimatedTime={ESTIMATED_TIME}
        actualTime={ACTUAL_TIME}
      />,
    )
    expect(screen.getByText('Delivered')).toBeInTheDocument()
    expect(screen.getByText(`Delivered: ${expectedWallTime(ACTUAL_TIME, 'en')}`)).toBeInTheDocument()
    expect(screen.getByText('Salmiya')).toBeInTheDocument()
    expect(screen.getByText(/0\.750/)).toBeInTheDocument()
    expect(screen.queryByText(/2\.000/)).toBeNull()

    view.rerender(
      <Tracker status="failed" delivery={assigned} currency="KWD" estimatedTime={ESTIMATED_TIME} />,
    )
    expect(screen.getByText('Delivery Failed')).toBeInTheDocument()
    expect(screen.queryByText('Delivered')).toBeNull()
    expect(screen.getByText('Salmiya')).toBeInTheDocument()
    expect(screen.getByText(/0\.750/)).toBeInTheDocument()
    expect(screen.getByText('Ali')).toBeInTheDocument()
    expect(screen.queryByText(/2\.000/)).toBeNull()
  })
})
