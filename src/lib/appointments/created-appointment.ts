/**
 * The appointment a create request returned.
 *
 * The route of the appointments answers the parent appointment and the number
 * of the recurring children it created, so the reader of the answer finds the
 * new appointment under `appointment` and not under `id`. A reader that asks
 * for `id` alone reads nothing and builds the address of an appointment that
 * does not exist.
 */

export interface CreatedAppointmentPayload {
  /** The parent appointment the route created. */
  appointment?: { id?: string | null } | null
  /** The id of the appointment, for a route that answers it directly. */
  id?: string | null
}

/**
 * The id of the appointment a create answer carries, or null when the answer
 * carries none.
 */
export function readCreatedAppointmentId(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null

  const body = payload as CreatedAppointmentPayload
  const fromAppointment = body.appointment?.id
  if (typeof fromAppointment === 'string' && fromAppointment.length > 0) {
    return fromAppointment
  }

  if (typeof body.id === 'string' && body.id.length > 0) {
    return body.id
  }

  return null
}

/**
 * The address of the page of an appointment, inside the company of the
 * reader when it has a subdomain.
 */
export function appointmentDetailPath(
  tenantSlug: string | null | undefined,
  appointmentId: string,
): string {
  return tenantSlug
    ? `/c/${tenantSlug}/appointments/${appointmentId}`
    : `/appointments/${appointmentId}`
}
