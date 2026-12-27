'use client'

import { createContext, useContext, useMemo, useState, useSyncExternalStore } from 'react'

/** The stable ids of the five account dashboard designs. */
export const ACCOUNT_DESIGN_IDS = ['executive', 'obsidian', 'glass', 'zest', 'ledger'] as const

export type AccountDesignId = (typeof ACCOUNT_DESIGN_IDS)[number]

/** The design an account sees before it picks one, and after a bad value. */
const DEFAULT_ACCOUNT_DESIGN: AccountDesignId = 'executive'

/**
 * The browser storage key of a design. The account id is part of the key, so
 * two accounts on one browser never read each other's choice.
 */
const storageKey = (accountId: string) => `pospay:account-design:${accountId}`

export function isAccountDesignId(value: unknown): value is AccountDesignId {
  return typeof value === 'string' && (ACCOUNT_DESIGN_IDS as readonly string[]).includes(value)
}

interface AccountDesignContextValue {
  design: AccountDesignId
  setDesign: (design: AccountDesignId) => void
}

/**
 * The shared context. It stays null without the provider, so the hook can
 * tell a standalone render apart from a real one.
 */
const AccountDesignContext = createContext<AccountDesignContextValue | null>(null)

/**
 * The design of the current /account screen and its picker.
 *
 * Without the provider — a standalone render of the settings tab, a test —
 * the choice lives in a local state of the caller instead: the picker still
 * updates its checked radio, and nothing touches the storage, because there
 * is no account id to store against.
 */
export function useAccountDesign(): AccountDesignContextValue {
  const context = useContext(AccountDesignContext)
  const [localDesign, setLocalDesign] = useState<AccountDesignId>(DEFAULT_ACCOUNT_DESIGN)
  if (context) return context
  return { design: localDesign, setDesign: setLocalDesign }
}

interface AccountDesignProviderProps {
  /** session.user.accountId; no design is stored or read without it. */
  accountId?: string | null
  /** The next/font variable classes of the account-only faces. */
  fontVars?: string
  children: React.ReactNode
}

function designStore(accountId: string | null) {
  const key = accountId ? storageKey(accountId) : null
  let choice: AccountDesignId | undefined

  function read() {
    if (choice) return choice
    if (key) {
      try {
        const saved = window.localStorage.getItem(key)
        if (isAccountDesignId(saved)) return saved
      } catch {
        // Storage can be unavailable in a private browsing session.
      }
    }
    return DEFAULT_ACCOUNT_DESIGN
  }

  let notify: (() => void) | undefined
  function subscribe(onChange: () => void) {
    notify = onChange
    const onStorage = (event: StorageEvent) => {
      if (key && (event.key === key || event.key === null)) {
        choice = undefined
        onChange()
      }
    }
    window.addEventListener('storage', onStorage)
    return () => {
      notify = undefined
      window.removeEventListener('storage', onStorage)
    }
  }

  function setDesign(next: AccountDesignId) {
    choice = next
    if (key) {
      try {
        window.localStorage.setItem(key, next)
      } catch {
        // The in-memory choice remains usable when storage is blocked.
      }
    }
    notify?.()
  }

  return { read, subscribe, setDesign }
}

export function AccountDesignProvider({ accountId = null, fontVars = '', children }: AccountDesignProviderProps) {
  const store = useMemo(() => designStore(accountId), [accountId])
  const design = useSyncExternalStore(store.subscribe, store.read, () => DEFAULT_ACCOUNT_DESIGN)
  const value = useMemo(() => ({ design, setDesign: store.setDesign }), [design, store])

  return (
    <AccountDesignContext.Provider value={value}>
      <div className={`account-executive bg-pp-bg ${fontVars}`.trim()} data-account-design={design}>
        {children}
      </div>
    </AccountDesignContext.Provider>
  )
}
