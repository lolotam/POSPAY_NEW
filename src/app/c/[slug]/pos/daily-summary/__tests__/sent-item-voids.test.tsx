import {renderWithIntl} from '@/test-utils/intl'
import {screen} from '@testing-library/react'
import {SentItemVoids} from '@/components/pos/SentItemVoids'
it.each(['ar','en'] as const)('displays immutable aggregate and actor in %s',locale=>{
 const data={sentItemVoidValue:'3.500',sentItemVoidCount:2,sentItemVoidsByUser:[{userName:'Sam',userId:'a',count:2,value:'3.500'}]}
 renderWithIntl(<SentItemVoids data={data} currency="KWD"/>,{locale})
 expect(screen.getAllByText(locale === 'ar' ? 'د.ك 3.500' : 'KWD 3.500')).toHaveLength(2)
 expect(screen.getByText('Sam')).toBeVisible()
 expect(screen.getAllByText(/3[.]500/)).toHaveLength(2)
})

it.each(['ar','en'] as const)('shows an explicit empty state with printable zero totals in %s',locale=>{
 const data={sentItemVoidValue:'0.000',sentItemVoidCount:0,sentItemVoidsByUser:[]}
 renderWithIntl(<SentItemVoids data={data} currency="KWD"/>,{locale})
 expect(screen.getByText(locale==='ar'?'لا توجد أصناف مسحوبة':'No withdrawn items')).toBeVisible()
 expect(screen.getByText(/0[.]000/)).toBeVisible()
 expect(screen.getByRole('table').parentElement).toHaveClass('overflow-x-auto','print:overflow-visible')
 expect(screen.queryByRole('alert')).toBeNull()
})
