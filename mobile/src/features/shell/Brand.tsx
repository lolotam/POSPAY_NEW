const MARK_URL = `${import.meta.env.BASE_URL}pospay-mark.png`

// The mark is decoration beside the "PosPay" wordmark, so it has no name of its own.
export function BrandMark({ className }: { className?: string }) {
  return <img src={MARK_URL} alt="" width={75} height={96} decoding="async" className={className} />
}

export function Brand() {
  return (
    <div className="flex items-center gap-3">
      <BrandMark className="h-9 w-auto rounded-lg" />
      <bdi dir="ltr" className="text-xl font-semibold tracking-tight">
        PosPay
      </bdi>
    </div>
  )
}

export function BrandStripe() {
  return (
    <div aria-hidden="true" className="flex h-1.5">
      <span className="w-1/6 bg-pm-stripe-orange" />
      <span className="w-1/3 bg-pm-stripe-teal" />
      <span className="flex-1 bg-pm-stripe-slate" />
    </div>
  )
}
