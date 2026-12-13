import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, connect, disconnect, errorText, getSetup, linkCancel, linkComplete, linkStart, linkStatus, rebind } from './api'
import { navigatePopup, openExternalPopup } from './navigation.mjs'
import { currentPublish } from './setup/publishRun'

/**
 * How often the settings screen asks whether the merchant has approved the link in the other tab
 * (ADR 183). Five seconds keeps the wait from feeling stalled while staying far inside the
 * backend's poll budget for the whole 15-minute life of a request.
 */
const LINK_POLL_INTERVAL_MS = 5000

/** A request of the handshake that takes longer ends here, so no hung request locks the screen. */
const HANDSHAKE_TIMEOUT_MS = 90_000

/**
 * The limit of a check that holds the screen: the first link-status, and the setup check after a
 * connect. The plugin refuses a connect while a link request waits, so a check that ends early
 * cannot make a second shop.
 */
const CHECK_TIMEOUT_MS = 15_000

export type Connection =
  /**
   * Not connected, and the plugin has not said yet whether a link request waits. `afterRefusal`:
   * the plugin refused a connect because of a request this screen did not see.
   */
  | { status: 'checking'; afterRefusal?: boolean }
  | { status: 'disconnected' }
  /**
   * "I already have a SeeOnWall account" (ADR 183): waits for the approval in the other tab.
   * `completing`: the plugin is storing the connection, so a cancel cannot stop it.
   */
  | { status: 'linking'; approvalUrl: string; completing: boolean }
  /** `setupPending`: connected on this page view, and setup is not finished, so the wizard opens (ADR 320). */
  | { status: 'connected'; needsRebind: boolean; setupPending: boolean }

/** The state after a handshake. Read before the screen changes, so no tab shows before the wizard. */
async function justConnected(): Promise<Connection> {
  const setup = await getSetup(AbortSignal.timeout(CHECK_TIMEOUT_MS)).catch(() => null)
  return { status: 'connected', needsRebind: false, setupPending: setup !== null && setup.state !== 'done' }
}

/** The connection of the store to seeonwall.com, and each way to change it. */
export function useConnection() {
  const { t } = useTranslation()
  const [connection, setConnection] = useState<Connection>(() => {
    const config = window.seeonwallSettings
    return config.connected
      ? { status: 'connected', needsRebind: config.needsRebind, setupPending: false }
      : { status: 'checking' }
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isChecking = connection.status === 'checking'
  const afterRefusal = connection.status === 'checking' && connection.afterRefusal === true
  const isLinking = connection.status === 'linking'

  // Picks a link request back up after a reload. wp-admin is a full page load on every visit, so
  // without this a merchant who reloaded, or approved and came back, would see the connect screen
  // while the approval waits.
  useEffect(() => {
    if (!isChecking) return
    let cancelled = false
    void (async () => {
      let next: Connection = { status: 'disconnected' }
      try {
        const status = await linkStatus(AbortSignal.timeout(CHECK_TIMEOUT_MS))
        if (status.connected) next = await justConnected()
        else if (status.pending && status.approvalUrl) next = { status: 'linking', approvalUrl: status.approvalUrl, completing: false }
      } catch {
        // The plugin refuses a connect while a request waits, so Connect is safe to offer. After a
        // refusal, the request that this screen cannot show is cleared, so the next Connect works.
        if (afterRefusal) await linkCancel().catch(() => {})
      }
      if (cancelled) return
      // After a refusal, the message about a waiting request is wrong when none is shown.
      if (afterRefusal && next.status === 'disconnected') setError(t('errors.linkExpired'))
      setConnection(next)
    })()
    return () => { cancelled = true }
  }, [isChecking, afterRefusal, t])

  // Watches for the approval in the other tab, then finishes the handshake. A failed poll is not
  // a failed link: sessions and networks blink and the request lives for 15 minutes, so only an
  // expired request ends the wait.
  useEffect(() => {
    if (!isLinking) return
    let cancelled = false
    let timer = 0

    function setCompleting(value: boolean) {
      setConnection((now) => (now.status === 'linking' ? { ...now, completing: value } : now))
    }

    async function poll() {
      let completing = false
      try {
        const status = await linkStatus(AbortSignal.timeout(CHECK_TIMEOUT_MS))
        if (cancelled) return
        if (!status.pending) {
          // Connected: a link-complete worked, and its answer was lost.
          const next = status.connected ? await justConnected() : { status: 'disconnected' as const }
          if (cancelled) return
          setConnection(next)
          if (!status.connected) setError(t('errors.linkExpired'))
          return
        }
        if (status.approved) {
          completing = true
          setCompleting(true)
          await linkComplete(AbortSignal.timeout(HANDSHAKE_TIMEOUT_MS))
          const next = await justConnected()
          if (cancelled) return
          setError(null)
          setConnection(next)
          return
        }
      } catch (err) {
        // From link-complete, a 4xx other than 425 and 429 is final: the plugin dropped the
        // request, and waiting does not fix it. Examples are 409 (another account has the store)
        // and 422 (the domain check failed). Show the plugin's message here, because the next
        // poll only reports "expired".
        const final = err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 425 && err.status !== 429
        if (completing && final) {
          if (cancelled) return
          setConnection({ status: 'disconnected' })
          setError(errorText(err, t('errors.link')))
          return
        }
      }
      if (cancelled) return
      if (completing) setCompleting(false)
      timer = window.setTimeout(poll, LINK_POLL_INTERVAL_MS)
    }

    timer = window.setTimeout(poll, LINK_POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [isLinking, t])

  /** Runs [action] with the screen busy. A failure shows the plugin's message, else [failureKey]. */
  async function run(action: () => Promise<void>, failureKey: string) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(errorText(err, t(failureKey)))
    } finally {
      setBusy(false)
    }
  }

  async function startLink() {
    // Opened from the click itself, before the await, or the popup blocker eats it.
    const popup = openExternalPopup()
    if (!popup) {
      setError(t('errors.popupBlocked'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const { approvalUrl } = await linkStart()
      // Set before the navigation: the request is live on the server for 15 minutes, so a closed
      // popup must not lose the waiting screen and its reopen button.
      setConnection({ status: 'linking', approvalUrl, completing: false })
      try {
        navigatePopup(popup, approvalUrl)
      } catch {
        setError(t('errors.popupBlocked'))
      }
    } catch (err) {
      popup.close()
      setError(errorText(err, t('errors.link')))
    } finally {
      setBusy(false)
    }
  }

  function reopenLink() {
    if (connection.status !== 'linking') return
    const popup = openExternalPopup()
    if (!popup) {
      setError(t('errors.popupBlocked'))
      return
    }
    navigatePopup(popup, connection.approvalUrl)
  }

  async function cancelLink() {
    if (connection.status === 'linking' && connection.completing) return
    setConnection({ status: 'disconnected' })
    setError(null)
    try {
      await linkCancel()
    } catch {
      // The request expires on its own; what the merchant sees is the local state.
    }
  }

  function disconnectStore() {
    // A disconnect removes the setup state, which a publish run still writes to. A run can take
    // minutes, so the disconnect is refused with a reason, not held without one.
    if (currentPublish()) {
      setError(t('errors.disconnectWhilePublishing'))
      return
    }
    if (!window.confirm(t('footer.disconnectConfirm'))) return
    void run(async () => {
      await disconnect()
      setConnection({ status: 'checking' })
    }, 'errors.disconnect')
  }

  return {
    connection,
    busy,
    error,
    connect: () => run(async () => {
      try {
        await connect()
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'link_pending')) throw err
        // The first check did not see the waiting request. This one brings its notice and Cancel.
        setError(t('errors.linkPending'))
        setConnection({ status: 'checking', afterRefusal: true })
        return
      }
      setConnection(await justConnected())
    }, 'errors.connect'),
    startLink,
    reopenLink,
    cancelLink,
    disconnect: disconnectStore,
    rebind: () => run(async () => {
      await rebind()
      setConnection((now) => (now.status === 'connected' ? { ...now, needsRebind: false } : now))
    }, 'errors.rebind'),
  }
}

export type ConnectionControls = ReturnType<typeof useConnection>
