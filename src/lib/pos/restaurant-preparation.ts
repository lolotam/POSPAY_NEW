// Call in kitchen created_at, allocation id order. A frozen zero is still a carrier.
export function legacyQuantity(carriers: Set<string>, id: string, quantity: number, frozen: number | null) {
  const baseline = frozen ?? (carriers.has(id) ? 0 : quantity)
  carriers.add(id)
  return baseline
}

export function netSubmitted(submitted: number | null, baseline: number | null, withdrawn: number) {
  return (submitted ?? baseline ?? Number.NaN) - withdrawn
}

export function historicalBatch(status: string, type: string, batchNo: number | null, unfrozen: boolean) {
  return status === 'completed' && batchNo === null && (unfrozen || type === 'dine_in')
}

export function onKitchenScreen(batch: { offlineHandoff: string | null, historical: boolean, leftScreenAt: Date | null }) {
  return (!batch.offlineHandoff || batch.offlineHandoff === 'not_handed') && !batch.historical && !batch.leftScreenAt
}
