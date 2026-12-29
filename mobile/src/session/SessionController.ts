import { newWorkspaceMemory, type WorkspaceMemory } from '../features/restaurant/workspaceMemory'
import type { BridgeFailure } from '../api/bridge'
import type { SignInInput } from '../api/protocol'
import type { SessionBridge } from '../api/session'

export type SetupReason = 'bridge-unavailable' | 'not-configured' | 'invalid-response'
export type SessionNotice = 'status-unavailable' | 'session-ended' | 'logout-unconfirmed'

export interface SessionSnapshot {
  phase: 'booting' | 'setup' | 'signedOut' | 'authenticated'
  setupReason: SetupReason | null
  busy: 'status' | 'login' | 'logout' | null
  inactive: boolean
  notice: SessionNotice | null
  revision: number
}

const BOOTING: SessionSnapshot = {
  phase: 'booting',
  setupReason: null,
  busy: null,
  inactive: false,
  notice: null,
  revision: 0,
}

export class SessionController {
  restaurantMemory = newWorkspaceMemory()

  saveRestaurant(memory: WorkspaceMemory): void {
    this.restaurantMemory = memory
  }

  resetRestaurant(): void {
    this.restaurantMemory = newWorkspaceMemory()
  }
  private snapshot = BOOTING
  private listeners = new Set<() => void>()
  private revision = 0
  private running = false
  private hidden = false
  private explicitLoginRequired = false

  constructor(private readonly bridge: SessionBridge) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (): SessionSnapshot => this.snapshot

  capture(): () => boolean {
    const revision = this.revision
    return () => this.isCurrent(revision) && !this.hidden &&
      this.snapshot.phase === 'authenticated' && this.snapshot.busy === null
  }

  start(): void {
    this.running = true
    void this.launch()
  }

  stop(): void {
    this.running = false
    this.revision += 1
  }

  revalidate(): Promise<void> {
    return this.canCheckStatus() && !this.hidden ? this.checkStatus() : Promise.resolve()
  }

  suspend(): void {
    if (this.hidden) return
    this.hidden = true
    if (this.snapshot.busy !== 'login' && this.snapshot.busy !== 'logout' &&
        (this.snapshot.phase !== 'booting' || this.snapshot.busy === 'status')) {
      this.revision += 1
    }
    this.emit({})
  }

  wake(): void {
    this.hidden = false
    if (this.canCheckStatus()) void this.checkStatus()
    else if (this.snapshot.inactive) this.emit({})
  }

  async signIn(input: SignInInput): Promise<BridgeFailure | null> {
    if (!this.running || this.hidden || this.snapshot.phase !== 'signedOut' || this.snapshot.busy !== null) return null
    const revision = ++this.revision
    this.explicitLoginRequired = true
    this.emit({ busy: 'login', notice: null })
    const result = await this.bridge.login(input)
    if (!this.isCurrent(revision)) return null
    if (result.ok) {
      this.explicitLoginRequired = false
      this.emit({ phase: 'authenticated', busy: null })
      return null
    }
    if (result.failure === 'bridge-unavailable' || result.failure === 'not-found') {
      this.showSetup(result.failure === 'not-found' ? 'not-configured' : result.failure)
      return null
    }
    this.emit({ busy: null })
    return result.failure
  }

  async signOut(): Promise<void> {
    if (!this.running || this.snapshot.phase !== 'authenticated') return
    const revision = ++this.revision
    // A failed revocation cannot reopen the signed-out UI on a subsequent wake.
    this.explicitLoginRequired = true
    this.emit({ phase: 'signedOut', busy: 'logout', notice: null })
    const result = await this.bridge.logout()
    if (!this.isCurrent(revision)) return
    this.emit({ busy: null, notice: result.ok ? null : 'logout-unconfirmed' })
  }

  private async launch(): Promise<void> {
    const revision = ++this.revision
    this.emit(BOOTING)
    const configuration = await this.bridge.configuration()
    if (!this.isCurrent(revision)) return
    if (!configuration.ok) {
      this.showSetup(configuration.failure === 'bridge-unavailable' ? 'bridge-unavailable' : 'invalid-response')
    } else if (!configuration.value.configured) {
      this.showSetup('not-configured')
    } else if (this.explicitLoginRequired) {
      this.emit({ phase: 'signedOut' })
    } else {
      await this.checkStatus()
    }
  }

  private canCheckStatus(): boolean {
    const { phase, busy } = this.snapshot
    return this.running && !this.explicitLoginRequired && phase !== 'setup' &&
      (phase !== 'booting' || busy === 'status') && busy !== 'login' && busy !== 'logout'
  }

  private async checkStatus(): Promise<void> {
    const revision = ++this.revision
    const hadSession = this.snapshot.phase === 'authenticated'
    this.emit({ busy: 'status' })
    const status = await this.bridge.status()
    if (!this.isCurrent(revision)) return
    if (!status.ok && (status.failure === 'bridge-unavailable' || status.failure === 'not-found')) {
      this.showSetup(status.failure === 'not-found' ? 'not-configured' : status.failure)
    } else if (status.ok && status.value.authenticated) {
      this.emit({ phase: 'authenticated', busy: null, notice: null })
    } else {
      const ended = status.ok || status.failure === 'session-ended'
      this.emit({
        phase: 'signedOut',
        busy: null,
        notice: ended ? (hadSession ? 'session-ended' : null) : 'status-unavailable',
      })
    }
  }

  private showSetup(reason: SetupReason): void {
    this.emit({ ...BOOTING, phase: 'setup', setupReason: reason })
  }

  private isCurrent(revision: number): boolean {
    return this.running && revision === this.revision
  }

  private emit(patch: Partial<SessionSnapshot>): void {
    if (patch.phase && patch.phase !== 'authenticated') this.resetRestaurant()
    this.snapshot = { ...this.snapshot, ...patch, revision: this.revision, inactive: this.hidden }
    for (const listener of this.listeners) listener()
  }
}
