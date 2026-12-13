/**
 * Client-safe template preview function
 * This file has no server dependencies and can be used in client components
 */

import { DEFAULT_CURRENCY_CODE, subMoney } from '@/lib/money'
import { appointmentVariables, currentVariables, notificationFormatting, notificationStatus, type NotificationPresentation } from './presentation'
import { substituteTemplate } from './substitute'

const SAMPLE = {
  documentDate: '2024-01-15',
  appointmentDate: '2024-01-20',
  appointmentTime: '10:00',
  workOrderTotal: '25000.000',
  saleTotal: '1234.567',
  saleSubtotal: '1300.000',
  saleTax: '0.000',
  saleDiscount: '65.433',
  paidAmount: '0.001',
  estimateTotal: '150000.000',
  estimateApproved: '140000.000',
} as const

/**
 * The demonstration values of the sample preview.
 *
 * The names are the names of the variables of the sender, so the preview
 * shows what the sender would show for the same values.
 *
 * @param currencyCode The currency of the sample amounts.
 * @param now The moment the sample dates are read from.
 */
export function sampleTemplateVariables(
  currencyCode: string = DEFAULT_CURRENCY_CODE,
  now: Date = new Date(),
  settings: NotificationPresentation = { locale: 'en' },
): Record<string, string> {
  const format = notificationFormatting(currencyCode, now, settings)
  const money = (amount: string) => format.formatMoney(amount, { symbol: true })
  return {
    business_name: 'Auto Care Center',
    business_phone: '+965 2222 3333',
    business_email: 'info@autocare.lk',
    business_address: '123 Main St, Kuwait City',
    customer_name: 'John Doe',
    customer_first_name: 'John',
    customer_phone: '+965 5000 0000',
    customer_email: 'john@example.com',
    vehicle_plate: 'ABC-1234',
    vehicle_make: 'Toyota',
    vehicle_model: 'Corolla',
    vehicle_year: '2020',
    vehicle_color: 'White',
    work_order_no: 'WO-2024-0001',
    work_order_status: notificationStatus('in_progress', format.context.locale),
    work_order_total: money(SAMPLE.workOrderTotal),
    work_order_date: format.formatCivilDate(SAMPLE.documentDate),
    ...appointmentVariables(format, SAMPLE.appointmentDate, SAMPLE.appointmentTime),
    appointment_type: 'Oil Change',
    invoice_no: 'INV-2024-0042',
    sale_total: money(SAMPLE.saleTotal),
    sale_subtotal: money(SAMPLE.saleSubtotal),
    sale_tax: money(SAMPLE.saleTax),
    sale_discount: money(SAMPLE.saleDiscount),
    sale_date: format.formatCivilDate(SAMPLE.documentDate),
    amount_paid: money(SAMPLE.paidAmount),
    balance_due: money(subMoney(SAMPLE.saleTotal, SAMPLE.paidAmount, currencyCode)),
    estimate_no: 'EST-2024-0015',
    estimate_status: notificationStatus('approved', format.context.locale),
    estimate_total: money(SAMPLE.estimateTotal),
    estimate_approved_amount: money(SAMPLE.estimateApproved),
    ...currentVariables(format),
  }
}

/** The options of the sample preview. */
export interface PreviewOptions {
  /**
   * True when the template is an HTML document. The values are then written
   * the way the sender writes them in an HTML body, so the preview shows the
   * message that will be sent and not another one. The values of a text
   * message are never escaped.
   */
  escapeHtml?: boolean
}

/**
 * Preview template with sample data (client-safe).
 *
 * The substitution is the one of the sender: a tag with a value becomes that
 * value, and a tag without one keeps its tag. The preview is a sample, not
 * the message that will be sent.
 *
 * @param currencyCode - Optional currency code for formatting (defaults to the product default)
 * @param variables - The values of the variables, for a preview that shows
 *   the same values the sender would use.
 * @param options - The options of the preview. The HTML body of a message is
 *   read with `escapeHtml`, the way the sender reads it.
 */
export function previewTemplate(
  template: string,
  currencyCode: string = DEFAULT_CURRENCY_CODE,
  variables?: Record<string, string>,
  options?: PreviewOptions,
): string {
  return substituteTemplate(
    template,
    variables ?? sampleTemplateVariables(currencyCode),
    { escapeHtml: options?.escapeHtml === true },
  )
}
