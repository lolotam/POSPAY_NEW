'use client'

import { useCallback, useSyncExternalStore } from 'react'

/**
 * The branch the user reads the reports of (station 1.8, K1).
 *
 * The choice is remembered in the browser of the user, per company, so the
 * switcher of the header and the open report pages always agree on it. The
 * store lives outside the React tree, so a choice made in the header reaches
 * the report pages at once.
 *
 * A null branch id means every branch.
 */

const STORAGE_PREFIX = 'pospay.branch.'

/** The value of the switcher that means every branch. */
export const ALL_BRANCHES_VALUE = 'all'

type Listener = () => void

const listeners = new Set<Listener>()
/** The choice of every company of this browser, read once and kept. */
const values = new Map<string, string | null>()

function storageKey(tenantId: string): string {
  return STORAGE_PREFIX + tenantId
}

function readStored(tenantId: string): string | null {
  try {
    const raw = window.localStorage.getItem(storageKey(tenantId))
    if (!raw) return null
    return raw === ALL_BRANCHES_VALUE ? null : raw
  } catch {
    return null
  }
}

function writeStored(tenantId: string, branchId: string | null): void {
  try {
    window.localStorage.setItem(storageKey(tenantId), branchId ?? ALL_BRANCHES_VALUE)
  } catch {
    // A blocked storage only costs the remembered choice.
  }
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(tenantId: string): string | null {
  if (!values.has(tenantId)) {
    values.set(tenantId, readStored(tenantId))
  }
  return values.get(tenantId) ?? null
}

/** The server knows no choice, so every branch is read there. */
function getServerSnapshot(): string | null {
  return null
}

export interface SelectedBranch {
  /** The branch the reports are read of, or null for every branch. */
  branchId: string | null
  /** The value of the switcher: the id of the branch, or "all". */
  value: string
  /** Choose the branch, or null for every branch. */
  setBranchId: (branchId: string | null) => void
}

export function useSelectedBranch(tenantId: string | null | undefined): SelectedBranch {
  const branchId = useSyncExternalStore(
    subscribe,
    useCallback(() => (tenantId ? getSnapshot(tenantId) : null), [tenantId]),
    getServerSnapshot
  )

  const setBranchId = useCallback(
    (next: string | null) => {
      if (!tenantId) return
      const normalized = next && next !== ALL_BRANCHES_VALUE ? next : null
      values.set(tenantId, normalized)
      writeStored(tenantId, normalized)
      listeners.forEach((listener) => listener())
    },
    [tenantId]
  )

  return {
    branchId,
    value: branchId ?? ALL_BRANCHES_VALUE,
    setBranchId,
  }
}
