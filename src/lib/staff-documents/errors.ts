/**
 * The refusals of the domain of the staff file (station 4.13).
 *
 * The error of the domain carries the stable code of the contract and the
 * status of the answer, and nothing else: the routes translate it into the
 * envelope of the station.
 *
 * The class lives in its own module so that the seam of the release and the
 * domain can both use it without importing each other.
 */

export class StaffDocumentError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code)
    this.name = 'StaffDocumentError'
  }
}
