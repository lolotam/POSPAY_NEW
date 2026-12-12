/**
 * Client-safe template preview function
 * This file has no server dependencies and can be used in client components
 */

import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { displayMoney } from '@/lib/utils/money-values'
import { substituteTemplate } from './substitute'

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
): Record<string, string> {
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
    work_order_status: 'In Progress',
    work_order_total: formatCurrencyForPreview(25000, currencyCode),
    work_order_date: 'Jan 15, 2024',
    appointment_date: 'Jan 20, 2024',
    appointment_time: '10:00 AM',
    appointment_datetime: 'Jan 20, 2024 at 10:00 AM',
    appointment_type: 'Oil Change',
    invoice_no: 'INV-2024-0042',
    sale_total: formatCurrencyForPreview(15500, currencyCode),
    sale_date: 'Jan 15, 2024',
    estimate_no: 'EST-2024-0015',
    estimate_status: 'Approved',
    estimate_total: formatCurrencyForPreview(150000, currencyCode),
    current_date: now.toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: 'numeric' }),
    current_time: now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }),
    current_year: now.getFullYear().toString(),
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

/**
 * Helper function to format currency for preview
 * The shared currency module is client-safe, so the symbol comes from there
 */
function formatCurrencyForPreview(amount: number, currencyCode: string): string {
  return displayMoney(amount, currencyCode, { symbol: true })
}
