export const kitchenOutputs = ['kds','cashier','cashier_kds','kitchen_pc'] as const
export type KitchenOutput = typeof kitchenOutputs[number]
export type BranchOutputMode = { kitchen: KitchenOutput, receipt: 'browser' }
export type OutputBranch = { id: string, name: string, nameAr: string | null, outputMode: BranchOutputMode }

export function canPrint(mode: KitchenOutput | undefined, screen: 'cashier' | 'kds') {
  return screen === 'kds' ? mode === 'kitchen_pc' : mode === 'cashier' || mode === 'cashier_kds'
}

type BoardOutputs = Pick<OutputBranch,'id'|'outputMode'>[] | null

// Only a successful snapshot can establish the KDS default for omitted branches.
export function boardMode(branches: BoardOutputs, branchId: string): KitchenOutput | 'unknown' {
  if (branches === null) return 'unknown'
  return branches.find(row => row.id === branchId)?.outputMode.kitchen ?? 'kds'
}

export function visibleOnBoard(branches: BoardOutputs, selected: string, branchId: string) {
  return (!selected || selected === branchId) && boardMode(branches,branchId) !== 'cashier'
}
