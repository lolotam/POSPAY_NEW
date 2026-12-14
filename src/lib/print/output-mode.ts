export const kitchenOutputs = ['kds','cashier','cashier_kds','kitchen_pc'] as const
export type KitchenOutput = typeof kitchenOutputs[number]
export type BranchOutputMode = { kitchen: KitchenOutput, receipt: 'browser' }
export type OutputBranch = { id: string, name: string, nameAr: string | null, outputMode: BranchOutputMode }

export function canPrint(mode: KitchenOutput | undefined, screen: 'cashier' | 'kds') {
  return screen === 'kds' ? mode === 'kitchen_pc' : mode === 'cashier' || mode === 'cashier_kds'
}

export function visibleOnBoard(branches: Pick<OutputBranch,'id'|'outputMode'>[], selected: string, branchId: string) {
  if (selected && selected !== branchId) return false
  const mode = branches.find(row => row.id === branchId)?.outputMode.kitchen
  return mode !== 'cashier'
}
