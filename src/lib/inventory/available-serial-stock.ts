/** Application reservations are read separately from warehouse reservations. */
export function availableSerialStock(
  currentStock: number,
  warehouseReserved: number,
  applicationReserved: number,
): number {
  // Warehouse quantities are stored in thousandths. Keep a free whole unit
  // sellable when subtracting a fractional reservation introduces float error.
  const warehouseAvailable = Math.round((currentStock - warehouseReserved) * 1000) / 1000
  return Math.round((warehouseAvailable - applicationReserved) * 1000) / 1000
}
