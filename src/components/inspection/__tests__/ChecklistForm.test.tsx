/**
 * The count of the answers of a checklist (review round 2, P2).
 *
 * The screen counts the answers of a checklist with the rule of the server:
 * a checkbox is answered by the answer of the inspection, and an item that
 * carries a value of its own (a choice, a text, a number) is answered by
 * that value. The answer of the inspection never answers a number, so a
 * number item with an "ok" is still unanswered.
 */

import * as React from 'react'
import { cleanup, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { ChecklistForm } from '@/components/inspection/ChecklistForm'

afterEach(() => {
  cleanup()
})

const CATEGORIES = [
  {
    id: 'cat-1',
    name: 'Exterior',
    items: [
      { id: 'item-lights', itemName: 'Lights', itemType: 'checkbox' as const, options: null, isRequired: true },
      { id: 'item-tyre', itemName: 'Tyre pressure', itemType: 'number' as const, options: null, isRequired: true },
    ],
  },
]

/** The screen of a checklist with the answers it carries. */
function renderForm(
  responses: Array<{
    checklistItemId: string
    response: 'ok' | 'concern' | 'fail' | 'na' | null
    value: string | null
    notes?: string | null
  }>,
): void {
  renderWithIntl(
    <ChecklistForm
      categories={CATEGORIES}
      responses={responses.map((r) => ({ ...r, notes: r.notes ?? null }))}
      onResponseChange={jest.fn()}
    />,
  )
}

it('counts a checkbox that carries the answer of the inspection', () => {
  renderForm([
    { checklistItemId: 'item-lights', response: 'ok', value: null },
    { checklistItemId: 'item-tyre', response: null, value: '32' },
  ])

  // Both items are answered: the checkbox by the answer, the number by its
  // value.
  expect(screen.getByText('2/2')).toBeInTheDocument()
})

it('does not count a number item that carries only the answer of the inspection', () => {
  renderForm([
    { checklistItemId: 'item-lights', response: 'ok', value: null },
    { checklistItemId: 'item-tyre', response: 'ok', value: null },
  ])

  // The number item is unanswered: the answer of the inspection is not a
  // value.
  expect(screen.getByText('1/2')).toBeInTheDocument()
  expect(screen.queryByText('2/2')).toBeNull()
});

it('does not count a number item that carries an empty value', () => {
  renderForm([
    { checklistItemId: 'item-lights', response: 'ok', value: null },
    { checklistItemId: 'item-tyre', response: null, value: '   ' },
  ])

  expect(screen.getByText('1/2')).toBeInTheDocument()
});
