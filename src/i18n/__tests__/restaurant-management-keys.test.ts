/** @jest-environment node */

/**
 * The words of the restaurant management pages.
 *
 * Every screen of the batch reads the words of the restaurant namespace, and
 * every word it can ask for has to exist in both languages: a missing key
 * shows its own name on the screen instead of the name of the thing. The
 * Arabic caption of a key is really Arabic, and the two languages take the
 * same arguments.
 */

import fs from 'node:fs'
import path from 'node:path'
import { parse, TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser'

const MESSAGES_DIR = path.join(process.cwd(), 'messages')

function readNamespace(locale: string, file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, locale, `${file}.json`), 'utf8'))
}

/** The Arabic script, so a name that was never translated is caught. */
const ARABIC = /[\u0600-\u06FF]/

/** The interpolation arguments of a caption, in order. */
function argumentsOf(value: string): string[] {
  const found = new Set<string>()
  const visit = (nodes: MessageFormatElement[]) => {
    for (const node of nodes) {
      if (node.type === TYPE.argument) found.add(node.value)
      if (node.type === TYPE.plural || node.type === TYPE.select) {
        for (const option of Object.values(node.options)) visit(option.value)
      }
      if (node.type === TYPE.tag) visit(node.children)
    }
  }
  visit(parse(value))
  return [...found].sort()
}

interface PlannedKey {
  namespace: string
  /** The path of the key inside its namespace, separated by dots. */
  path: string
}

const PLANNED_KEYS: PlannedKey[] = [
  // The waste log of the restaurant.
  { namespace: 'restaurant', path: 'waste.loading' },
  { namespace: 'restaurant', path: 'waste.logWaste' },
  { namespace: 'restaurant', path: 'waste.entriesCount' },
  { namespace: 'restaurant', path: 'waste.lost' },
  { namespace: 'restaurant', path: 'waste.columns.recordedBy' },
  { namespace: 'restaurant', path: 'waste.empty.title' },
  { namespace: 'restaurant', path: 'waste.empty.adjust' },
  { namespace: 'restaurant', path: 'waste.form.selectItem' },
  { namespace: 'restaurant', path: 'waste.form.saved' },
  { namespace: 'restaurant', path: 'waste.reasons.expired' },
  { namespace: 'restaurant', path: 'waste.reasons.preparation' },
  // The floor plan of the restaurant.
  { namespace: 'restaurant', path: 'floorPlan.loading' },
  { namespace: 'restaurant', path: 'floorPlan.editLayout' },
  { namespace: 'restaurant', path: 'floorPlan.rotate' },
  { namespace: 'restaurant', path: 'floorPlan.shape.round' },
  { namespace: 'restaurant', path: 'floorPlan.unplaced' },
  { namespace: 'restaurant', path: 'floorPlan.capacity' },
  { namespace: 'restaurant', path: 'floorPlan.saved' },
  // The recipes of the restaurant.
  { namespace: 'restaurant', path: 'recipes.loading' },
  { namespace: 'restaurant', path: 'recipes.minutes' },
  { namespace: 'restaurant', path: 'recipes.columns.foodCostPercent' },
  { namespace: 'restaurant', path: 'recipes.empty.title' },
  { namespace: 'restaurant', path: 'recipes.empty.adjust' },
  { namespace: 'restaurant', path: 'recipes.detailLoading' },
  { namespace: 'restaurant', path: 'recipes.ingredientsTitle' },
  { namespace: 'restaurant', path: 'recipes.totalCost' },
  { namespace: 'restaurant', path: 'recipes.ingredient.add' },
  { namespace: 'restaurant', path: 'recipes.ingredient.empty' },
  { namespace: 'restaurant', path: 'recipes.ingredient.wasteHint' },
  { namespace: 'restaurant', path: 'recipes.ingredient.withWaste' },
  // The modifiers of the restaurant.
  { namespace: 'restaurant', path: 'modifiers.loading' },
  { namespace: 'restaurant', path: 'modifiers.pageTitle' },
  { namespace: 'restaurant', path: 'modifiers.newGroup' },
  { namespace: 'restaurant', path: 'modifiers.modifierCount' },
  { namespace: 'restaurant', path: 'modifiers.itemCount' },
  { namespace: 'restaurant', path: 'modifiers.selectRange' },
  { namespace: 'restaurant', path: 'modifiers.noModifiersYet' },
  { namespace: 'restaurant', path: 'modifiers.allergensLabel' },
  { namespace: 'restaurant', path: 'modifiers.sectionTitle' },
  { namespace: 'restaurant', path: 'modifiers.associatedTitle' },
  { namespace: 'restaurant', path: 'modifiers.associatedHint' },
  { namespace: 'restaurant', path: 'modifiers.empty.title' },
  { namespace: 'restaurant', path: 'modifiers.empty.adjust' },
  { namespace: 'restaurant', path: 'modifiers.groupForm.requiredHint' },
  { namespace: 'restaurant', path: 'modifiers.modifierForm.namePlaceholder' },
  { namespace: 'restaurant', path: 'modifiers.deleteConfirm.message' },
  { namespace: 'restaurant', path: 'modifiers.allergens.dairy' },
  { namespace: 'restaurant', path: 'modifiers.allergens.treeNuts' },
  { namespace: 'restaurant', path: 'modifiers.messages.groupSaveFailed' },
  { namespace: 'restaurant', path: 'modifiers.messages.modifierSaveFailed' },
  // The units of the restaurant.
  { namespace: 'restaurant', path: 'units.piece' },
  { namespace: 'restaurant', path: 'units.serving' },
  { namespace: 'restaurant', path: 'units.bunch' },
  { namespace: 'restaurant', path: 'units.tsp' },
  // The waitstaff of the restaurant.
  { namespace: 'restaurant', path: 'waitstaff.summary' },
  { namespace: 'restaurant', path: 'waitstaff.orders' },
  { namespace: 'restaurant', path: 'waitstaff.noTablesAssigned' },
  { namespace: 'restaurant', path: 'waitstaff.noActiveOrders' },
  { namespace: 'restaurant', path: 'waitstaff.tableCaption' },
  { namespace: 'restaurant', path: 'waitstaff.itemsInOrder' },
  { namespace: 'restaurant', path: 'waitstaff.itemsCount' },
  { namespace: 'restaurant', path: 'waitstaff.addItem' },
  { namespace: 'restaurant', path: 'orderStatus.open' },
  // The refusals of the restaurant, in the namespace of the restaurant.
  { namespace: 'restaurant', path: 'errors.TABLE_UNAVAILABLE' },
  { namespace: 'restaurant', path: 'waitstaff.total' },
  { namespace: 'restaurant', path: 'waitstaff.messages.createFailed' },
  { namespace: 'restaurant', path: 'waitstaff.messages.orderCreated' },
  // The reservations of the restaurant.
  { namespace: 'restaurant', path: 'reservations.code' },
  { namespace: 'restaurant', path: 'reservations.cancelledAt' },
  { namespace: 'restaurant', path: 'reservations.guests' },
  { namespace: 'restaurant', path: 'reservations.cancelSummary' },
  { namespace: 'restaurant', path: 'reservations.confirmationCode' },
  { namespace: 'restaurant', path: 'reservations.noMatch' },
  { namespace: 'restaurant', path: 'reservations.empty' },
  { namespace: 'restaurant', path: 'reservations.reservationsCount' },
  { namespace: 'restaurant', path: 'reservations.statuses.no_show' },
  { namespace: 'restaurant', path: 'reservations.sources.walk_in' },
  { namespace: 'restaurant', path: 'reservations.form.autoAssign' },
  { namespace: 'restaurant', path: 'reservations.messages.conflict' },
  { namespace: 'restaurant', path: 'reservations.messages.markedAs' },
  // The refusal of a closed shift, in the namespace of the restaurant.
  { namespace: 'restaurant', path: 'drawer.settleErrors.SHIFT_NOT_OPEN' },
  // The category placeholder of every business type.
  { namespace: 'inventory', path: 'business.restaurant.namePlaceholder' },
  { namespace: 'inventory', path: 'business.retail.namePlaceholder' },
  { namespace: 'inventory', path: 'business.salon.namePlaceholder' },
  { namespace: 'sales', path: 'categoryModal.namePlaceholders.restaurant' },
  { namespace: 'sales', path: 'categoryModal.namePlaceholders.auto_service' },
]

function readPath(source: unknown, key: string): unknown {
  let current: unknown = source
  for (const part of key.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

describe('the words of the restaurant management pages', () => {
  it('names every planned caption in both languages', () => {
    const caches = new Map<string, Record<string, unknown>>()
    const namespaceOf = (locale: string, namespace: string) => {
      const key = `${locale}/${namespace}`
      if (!caches.has(key)) caches.set(key, readNamespace(locale, namespace))
      return caches.get(key)!
    }

    expect(PLANNED_KEYS.length).toBeGreaterThan(0)

    for (const key of PLANNED_KEYS) {
      const en = readPath(namespaceOf('en', key.namespace), key.path)
      const ar = readPath(namespaceOf('ar', key.namespace), key.path)

      expect(typeof en).toBe('string')
      expect(typeof ar).toBe('string')
      expect((en as string).trim().length).toBeGreaterThan(0)
      expect((ar as string).trim().length).toBeGreaterThan(0)
      // The Arabic caption is really Arabic.
      expect(ar as string).toMatch(ARABIC)

      // The two languages take the same arguments.
      expect(argumentsOf(ar as string)).toEqual(argumentsOf(en as string))
    }
  })

  it('keeps the same keys of the restaurant namespace in both languages', () => {
    const keyPaths = (value: unknown, prefix = ''): string[] => {
      if (value === null || typeof value !== 'object') return [prefix]
      return Object.entries(value).flatMap(([key, child]) =>
        keyPaths(child, prefix ? `${prefix}.${key}` : key),
      )
    }

    const en = readNamespace('en', 'restaurant')
    const ar = readNamespace('ar', 'restaurant')

    expect(keyPaths(ar).sort()).toEqual(keyPaths(en).sort())
  })
})
