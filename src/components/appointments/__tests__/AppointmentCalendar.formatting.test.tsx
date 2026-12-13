import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { AppointmentCalendar } from '../AppointmentCalendar'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ timezone: 'Asia/Kuwait', timeFormat: '12h' }),
}))

it('localizes the live calendar and keeps the stored appointment wall time and date', () => {
  jest.useFakeTimers({ now: new Date('2024-01-31T21:01:00Z') })
  try {
    const appointment = {
      id: 'a1',
      scheduledDate: '2024-02-01',
      scheduledTime: '14:30:00',
      durationMinutes: 30,
      status: 'confirmed' as const,
      customer: { name: 'Ali' },
      vehicle: null,
      serviceType: null,
    }
    const onSelectAppointment = jest.fn()
    renderWithIntl(
      <AppointmentCalendar
        appointments={[appointment]}
        selectedDate={appointment.scheduledDate}
        onSelectAppointment={onSelectAppointment}
      />,
      { locale: 'ar' },
    )

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('فبراير 2024')
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(/^الخميس، 1 فبراير 2024$/)
    const card = screen.getByTitle(/^2:30.*م.*Ali/)
    expect(card).toHaveTextContent(/2:30.*م/)
    expect(screen.getAllByText(/^2:30.*م$/)).toHaveLength(2)
    fireEvent.click(card)
    expect(onSelectAppointment).toHaveBeenCalledWith(appointment)
  } finally {
    jest.useRealTimers()
  }
})
