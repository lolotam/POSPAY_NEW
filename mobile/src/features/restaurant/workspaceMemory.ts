// The restaurant workspace's working context survives the app's connectivity
// revalidation, which remounts the whole account surface mid-session when the
// network flips (FR-008 wake). Only the user's place lives here — the selected
// order, the recovery flag of a refused send and the split draft — never
// branch data, which always comes fresh from the bridge state read. A page
// reload restarts the workspace on purpose: the ledger is the recovery path,
// not this memory.
export interface WorkspaceMemory {
  selectedId: string | null
  sendFailedFor: string | null
  splitParts: string
  splitPreview: string[] | null
}

export function newWorkspaceMemory(): WorkspaceMemory {
  return {
    selectedId: null,
    sendFailedFor: null,
    splitParts: '',
    splitPreview: null,
  }
}
