import { boardMode, visibleOnBoard } from '@/lib/print/output-mode'

test('live branch settings and explicit selection suppress stale cards', () => {
  const modes = [{id:'a',outputMode:{kitchen:'cashier' as const,receipt:'browser' as const}},
    {id:'b',outputMode:{kitchen:'kds' as const,receipt:'browser' as const}}]
  expect(visibleOnBoard(modes,'','a')).toBe(false)
  expect(visibleOnBoard(modes,'','b')).toBe(true)
  expect(visibleOnBoard(modes,'a','b')).toBe(false)
  expect(visibleOnBoard([], '', 'b')).toBe(true)
})

test('a missing snapshot is unknown, while a successful empty list defaults to kds',()=>{
  expect(boardMode(null,'a')).toBe('unknown')
  expect(boardMode([],'a')).toBe('kds')
})
