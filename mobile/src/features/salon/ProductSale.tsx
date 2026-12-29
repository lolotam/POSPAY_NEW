import { Button } from '@ui-sdk/react/button'
import { useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type { ProductSaleDraftLine, ProductSaleReceipt, ServicesState } from '../../api/services'
import { servicesBridge } from '../../api/services'
import { kwdFromMills, kwdMills } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { Kwd } from '../pos/Draft'
import { XIcon } from '../shell/icons'

// Salon product sale (037-E2 T034, FR-017): stock-visible product rows, a
// local draft and one explicit confirm. A refused or failed sale leaves the
// stock untouched; each submit is guarded so two synchronous taps cannot sell
// twice.
type SectionProps = {
  state: ServicesState
  apply(mutate: (state: ServicesState) => ServicesState): void
  refresh(): void
  onFailure(failure: BridgeFailure): void
}

export function ProductSaleSection({ state, refresh, onFailure }: SectionProps) {
  const { t } = useI18n()
  const [cart, setCart] = useState<Record<string, number>>({})
  const [receipt, setReceipt] = useState<ProductSaleReceipt | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  function begin(): boolean {
    if (inFlight.current) return false
    inFlight.current = true
    return true
  }

  function add(productId: string, stock: number) {
    setCart((current) => {
      const quantity = (current[productId] ?? 0) + 1
      if (quantity > stock) return current
      return { ...current, [productId]: quantity }
    })
  }

  function remove(productId: string) {
    setCart((current) => {
      const next = { ...current }
      delete next[productId]
      return next
    })
  }

  const lines: Array<{ product: (typeof state.products)[number]; quantity: number }> = state.products.flatMap(
    (product) => {
      const quantity = cart[product.id] ?? 0
      return quantity > 0 ? [{ product, quantity }] : []
    },
  )
  const totalMills = lines.reduce(
    (sum, { product, quantity }) => sum + (kwdMills(product.price) ?? 0) * quantity, 0,
  )

  async function confirm() {
    if (lines.length === 0 || !begin()) return
    setBusy(true)
    const draft: ProductSaleDraftLine[] = lines.map(({ product, quantity }) => ({ itemId: product.id, quantity }))
    const result = await servicesBridge.productSale(draft)
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    setReceipt(result.value)
    setCart({})
    refresh()
  }

  return (
    <section className="card pos-card services" aria-label={t('services.products.title')}>
      <div className="pos-card-head">
        <h2 className="text-lg font-semibold leading-snug">{t('services.products.title')}</h2>
      </div>
      <ul className="pos-rows" aria-label={t('services.products.title')}>
        {state.products.length === 0 && <li className="pos-item-meta">{t('services.products.empty')}</li>}
        {state.products.map((product) => {
          const remaining = product.stock - (cart[product.id] ?? 0)
          return (
            <li key={product.id} className="pos-row">
              <span className="pos-item-main">
                <span className="pos-item-name"><bdi>{product.name}</bdi></span>
                <span className="pos-item-meta"><Kwd value={product.price} /> <span>{product.stock}</span></span>
              </span>
              <span className="services-row-actions">
                <Button className="action action-ghost" disabled={busy || remaining <= 0}
                  onClick={() => add(product.id, product.stock)}>{t('services.products.add')}</Button>
              </span>
            </li>
          )
        })}
      </ul>
      {lines.length > 0 && receipt === null && (
        <div className="services-panel">
          <ul className="pos-rows">
            {lines.map(({ product, quantity }) => (
              <li key={product.id} className="pos-line">
                <span><bdi>{product.name}</bdi> × {quantity}</span>
                <span className="restaurant-line-side">
                  <Kwd value={kwdFromMills((kwdMills(product.price) ?? 0) * quantity)} />
                  <button type="button" className="qty-action" disabled={busy}
                    aria-label={t('services.products.remove')} onClick={() => remove(product.id)}>
                    <XIcon className="size-4" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <div className="pos-total-row">
            <span>{t('services.total')}</span>
            <Kwd value={kwdFromMills(totalMills)} />
          </div>
          <Button className="action action-primary justify-self-start" disabled={busy}
            data-pending={busy ? '' : undefined} onClick={() => void confirm()}>
            {t('services.products.confirm')}
          </Button>
        </div>
      )}
      {receipt !== null && (
        <div className="services-panel">
          <div className="services-panel-head">
            <h3 className="services-panel-title">{t('services.products.receipt')}</h3>
            <Button type="button" className="qty-action" aria-label={t('services.close')}
              onClick={() => setReceipt(null)}>
              <XIcon className="size-4" />
            </Button>
          </div>
          <dl className="workspace-scope">
            <div><dt>{t('services.invoiceNo')}</dt><dd><bdi dir="ltr">{receipt.invoiceNo}</bdi></dd></div>
            <div><dt>{t('services.total')}</dt><dd><Kwd value={receipt.total} /></dd></div>
          </dl>
        </div>
      )}
    </section>
  )
}
