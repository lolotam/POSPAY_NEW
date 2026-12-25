'use client'

export function GuestOrderNumber({
  orderNo,
  variant,
}: {
  orderNo: string
  variant: 'preparing' | 'ready'
}) {
  const variantClass =
    variant === 'ready'
      ? 'animate-pulse border-pp-success text-pp-success motion-reduce:[animation-duration:4s]'
      : 'border-pp-border text-pp-fg'

  return (
    <bdi
      dir="ltr"
      data-status={variant}
      data-ready-blinking={variant === 'ready' ? 'true' : 'false'}
      className={`block w-full max-w-full overflow-x-auto whitespace-nowrap rounded-xl border-2 px-3 py-2.5 text-center text-3xl font-bold tabular-nums tracking-wide md:px-4 md:py-3 md:text-4xl lg:text-5xl xl:px-3 xl:py-3 xl:text-[2.5rem] 2xl:px-5 2xl:py-4 2xl:text-6xl ${variantClass}`}
    >
      {orderNo}
    </bdi>
  )
}
