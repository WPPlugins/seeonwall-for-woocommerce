import { useTranslation } from 'react-i18next'
import { getOrderAnalytics, saveOrderAnalytics } from '../api'
import { Card, ErrorNotice, Loading, LoadFailed } from '../ui'
import { useExternalLink } from '../useExternalLink'
import { useRemoteToggle } from '../useRemoteToggle'

/** The switch of order analytics (ADR 274, stage 2). The counts are on the analytics page of the dashboard. */
export function AnalyticsTab() {
  const { t } = useTranslation()
  const { value, saving, error, loadFailed, toggle, retry } = useRemoteToggle(getOrderAnalytics, saveOrderAnalytics, t('orders.saveError'))
  const link = useExternalLink()
  const { shopId } = window.seeonwallSettings

  return (
    <>
      {link.error && <ErrorNotice>{link.error}</ErrorNotice>}
      <div className="seeonwall-features">
        <Card title={t('orders.title')} level={2} on={value?.enabled} wide>
          <p className="description">{t('orders.help')}</p>
          {loadFailed && <LoadFailed message={t('errors.loadOrderAnalytics')} onRetry={retry} />}
          {!loadFailed && value === null && <Loading />}
          {value && (
            <>
              <p>
                <label>
                  <input type="checkbox" checked={value.enabled} disabled={saving} onChange={(e) => void toggle(e.target.checked)} />{' '}
                  {t('orders.toggle')}
                </label>
              </p>
              <p className="description">{t('orders.data')}</p>
              <p className="description">{t('orders.consent')}</p>
              {value.enabled && <p className="description">{t('orders.offNote')}</p>}
              {error && <p className="description" role="alert">{error}</p>}
            </>
          )}
        </Card>
      </div>
      <p className="description">{t('orders.countsWhere')}</p>
      <p>
        <button
          type="button"
          className="button"
          disabled={link.opening !== null}
          onClick={() => link.openDashboard(shopId ? `/shops/${shopId}/analytics` : undefined)}
        >
          {t('orders.openAnalytics')}
        </button>
      </p>
    </>
  )
}
