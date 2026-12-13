import { useTranslation } from 'react-i18next'
import { ErrorNotice, Notice } from '../ui'
import type { ConnectionControls } from '../useConnection'

/** The reconnect prompt when the store URL changed, and the failure of a connection action. */
export function ConnectionNotices({ controls }: { controls: ConnectionControls }) {
  const { t } = useTranslation()
  const { connection, busy, error, rebind } = controls
  return (
    <>
      {connection.status === 'connected' && connection.needsRebind && (
        <Notice kind="warning">
          <p>
            <strong>{t('rebind.title')}</strong>
            <br />
            {t('rebind.body', { siteUrl: window.seeonwallSettings.siteUrl })}
          </p>
          <p>
            <button type="button" className="button" disabled={busy} onClick={rebind}>
              {busy ? t('rebind.ctaBusy') : t('rebind.cta')}
            </button>
          </p>
        </Notice>
      )}
      {error && <ErrorNotice>{error}</ErrorNotice>}
    </>
  )
}
