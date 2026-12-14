import {screen} from '@testing-library/react'
import {renderWithIntl} from '@/test-utils/intl'
import {ReceiptPreferenceNote} from '../ReceiptPreferenceNote'

test('explains manual receipt initiation only in restaurants',()=>{
  const {rerender}=renderWithIntl(<ReceiptPreferenceNote restaurant/>)
  expect(screen.getByText(/manually/)).toBeVisible()
  rerender(<ReceiptPreferenceNote restaurant={false}/>)
  expect(screen.queryByText(/manually/)).toBeNull()
})
