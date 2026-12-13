import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorText, getAdminDashboardUrl } from './api'
import { navigatePopup, openExternalPopup } from './navigation.mjs'

/**
 * Opens a page whose URL must be fetched first, in a new tab. [opening] is the key of the link
 * that is opening, so only that button says so.
 */
export function useExternalLink() {
  const { t } = useTranslation()
  const [opening, setOpening] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function open(key: string, url: () => Promise<string>, failureKey: string) {
    // Opened in the click, before the await, so the popup blocker allows it.
    const popup = openExternalPopup()
    if (!popup) {
      setError(t('errors.popupBlocked'))
      return
    }
    setOpening(key)
    setError(null)
    try {
      navigatePopup(popup, await url())
    } catch (err) {
      popup.close()
      setError(errorText(err, t(failureKey)))
    } finally {
      setOpening(null)
    }
  }

  /** Opens the dashboard through the single sign-on bridge (ADR 070). The key is [redirect], or 'dashboard'. */
  function openDashboard(redirect?: string) {
    return open(redirect ?? 'dashboard', () => getAdminDashboardUrl(redirect), 'errors.dashboard')
  }

  return { opening, error, open, openDashboard }
}
