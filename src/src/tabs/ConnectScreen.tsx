import { useTranslation } from 'react-i18next'
import { ErrorNotice, Notice, PrivacyNote } from '../ui'
import type { ConnectionControls } from '../useConnection'

export function ConnectScreen({ controls }: { controls: ConnectionControls }) {
  const { t } = useTranslation()
  const { connection, busy, error, connect, startLink, reopenLink, cancelLink } = controls
  const linking = connection.status === 'linking'
  const checking = connection.status === 'checking'
  return (
    <>
      <h2>{t('connect.heroTitle')}</h2>
      <p>{t('connect.heroSub')}</p>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <p className="submit">
        {/* Connect registers a new shop, so it is not offered while a link to an account waits. */}
        <button type="button" className="button button-primary" disabled={busy || linking || checking} onClick={connect}>
          {busy ? t('connect.ctaBusy') : t('connect.cta')}
        </button>
      </p>
      <p className="description">{t('connect.fineprint')}</p>

      {linking ? (
        <Notice kind="info">
          <p>
            <strong>{t('connect.linkWaitingTitle')}</strong>
            <br />
            {t('connect.linkWaitingBody')}
          </p>
          <p>
            <button type="button" className="button-link" onClick={reopenLink}>
              {t('connect.linkReopen')}
            </button>
            {' | '}
            {/* aria-disabled, not disabled: `completing` can change while the focus is here. */}
            <button type="button" className="button-link" aria-disabled={connection.completing} onClick={cancelLink}>
              {t('connect.linkCancel')}
            </button>
          </p>
        </Notice>
      ) : (
        <p>
          <button type="button" className="button-link" disabled={busy || checking} onClick={startLink}>
            {t('connect.linkExisting')}
          </button>
        </p>
      )}

      <ol>
        <li>
          <strong>{t('connect.step1Title')}</strong>
          <br />
          {t('connect.step1Body')}
        </li>
        <li>
          <strong>{t('connect.step2Title')}</strong>
          <br />
          {t('connect.step2Body')}
        </li>
        <li>
          <strong>{t('connect.step3Title')}</strong>
          <br />
          {t('connect.step3Body')}
        </li>
      </ol>

      <PrivacyNote i18nKey="connect.privacy" />
    </>
  )
}
