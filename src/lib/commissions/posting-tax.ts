// The tax facts of the lines of an invoice, as the commission basis reads them
// (station 4.5, section 1.4, step 2).
//
// The facts are the ones the server resolved: the template of the item, the
// default template of the company and the exemption of the customer. They
// decide the base; what a client sent is only evidence that is checked against
// them.

import {
  getDefaultTaxTemplate,
  getEffectiveTaxTemplate,
  resolveTaxTemplatesForItems,
} from '@/lib/utils/tax-template-resolver'
import type { BasisTaxFacts } from '@/lib/commissions/engine'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The key of a line without a catalog item. */
const NO_ITEM = ''

/**
 * Resolves the tax facts of every catalog item of an invoice.
 *
 * @param tx The transaction of the caller
 * @param request The company, the catalog items of the lines and the exemption of the customer
 * @returns The facts of every item, keyed by item id (the empty key for a line without item)
 */
export async function resolveLineTaxFacts(
  tx: TenantDb,
  request: {
    readonly tenantId: string
    readonly itemIds: readonly (string | null)[]
    readonly taxExempt: boolean
  },
): Promise<Map<string, BasisTaxFacts>> {
  const ids = Array.from(
    new Set(request.itemIds.filter((id): id is string => id !== null && id !== '')),
  )

  const defaultTemplate = await getDefaultTaxTemplate(tx, request.tenantId)
  const itemTemplates = ids.length > 0 ? await resolveTaxTemplatesForItems(tx, ids, request.tenantId) : new Map()

  const facts = new Map<string, BasisTaxFacts>()
  for (const id of [...ids, null]) {
    const template = getEffectiveTaxTemplate(itemTemplates, id, defaultTemplate)
    facts.set(
      id ?? NO_ITEM,
      template === null
        ? { kind: 'none' }
        : {
            kind: 'resolved',
            templateId: template.id,
            exempt: request.taxExempt,
            components: template.items.map((component) => ({
              taxComponentId: component.taxComponentId ?? null,
              taxName: component.taxName,
              rate: component.rate,
              accountId: component.accountId,
              includedInPrice: component.includedInPrice,
            })),
          },
    )
  }

  return facts
}

/** The facts of one line of the invoice. */
export function lineTaxFacts(
  facts: Map<string, BasisTaxFacts>,
  itemId: string | null,
): BasisTaxFacts {
  return facts.get(itemId ?? NO_ITEM) ?? { kind: 'unresolved' }
}
