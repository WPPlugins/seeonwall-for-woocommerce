import { useTranslation } from 'react-i18next'
import { getRateLimits, startCheckout, startPortal } from '../api'
import { ErrorNotice, LoadFailed } from '../ui'
import { useAccount } from '../useAccount'
import { useAsync } from '../useAsync'
import { useExternalLink } from '../useExternalLink'

/** One usage row. `<progress>` carries its own progressbar semantics, so no ARIA is needed. */
function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const { t } = useTranslation()
  const unlimited = limit === null
  const near = !unlimited && limit > 0 && used / limit >= 0.8

  return (
    <tr>
      <td>{label}</td>
      <td className={near ? 'seeonwall-near' : undefined}>
        {used} / {unlimited ? t('usage.unlimited') : limit}
      </td>
      <td>{!unlimited && limit > 0 && <progress max={limit} value={used} />}</td>
    </tr>
  )
}

export function PlanTab() {
  const { t } = useTranslation()
  const { subscription, tierName, statusLabel, renewDate, error, retry } = useAccount()
  // Usage is secondary: a failed load hides that section and shows no error.
  const { data: rateLimits } = useAsync(getRateLimits)
  const link = useExternalLink()
  const busy = link.opening !== null

  // A free Woo account (source WOOCOMMERCE) upgrades via Polar self-checkout. Once paying, the
  // Polar webhook takes ownership and source becomes POLAR, and plan changes and cancel happen in
  // the Polar customer portal. So the two are mutually exclusive.
  const canUpgrade = subscription?.source === 'WOOCOMMERCE'
  const canManage = subscription?.source === 'POLAR'

  return (
    <>
      {error && <LoadFailed message={error} onRetry={retry} />}
      {link.error && <ErrorNotice>{link.error}</ErrorNotice>}
      <h2>{t('plan.eyebrow')}</h2>
      <p>
        <strong>{tierName}</strong>
        {statusLabel && <>{' · '}{statusLabel}</>}
        {renewDate && (
          <>
            <br />
            <span className="description">{t('plan.renews', { date: renewDate })}</span>
          </>
        )}
      </p>
      <p className="submit">
        <button type="button" className="button" disabled={busy} onClick={() => link.openDashboard()}>
          {link.opening === 'dashboard' ? t('common.opening') : t('plan.openDashboard')}
        </button>{' '}
        {canUpgrade && (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => link.open('upgrade', async () => (await startCheckout(window.location.href)).checkoutUrl, 'errors.checkout')}
          >
            {link.opening === 'upgrade' ? t('common.opening') : t('plan.upgrade')}
          </button>
        )}
        {canManage && (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => link.open('manage', async () => (await startPortal()).portalUrl, 'errors.portal')}
          >
            {link.opening === 'manage' ? t('common.opening') : t('plan.manage')}
          </button>
        )}
      </p>

      {rateLimits && (
        <>
          <h2>{t('usage.eyebrow')}</h2>
          <table className="widefat striped seeonwall-usage">
            <tbody>
              <UsageMeter label={t('usage.sessions')} used={rateLimits.usage.sessionsThisHour} limit={rateLimits.limits.sessionsPerHour} />
              <UsageMeter label={t('usage.photos')} used={rateLimits.usage.photosThisHour} limit={rateLimits.limits.photosPerHour} />
              <UsageMeter label={t('usage.photosMonthly')} used={rateLimits.usage.photosThisMonth} limit={rateLimits.limits.photosPerMonth} />
              <UsageMeter label={t('usage.views')} used={rateLimits.usage.viewsThisHour} limit={rateLimits.limits.viewsPerHour} />
              {/* Counted by month, not by hour (ADR 133). The note below the table tells them apart. */}
              <UsageMeter label={t('usage.viewsMonthly')} used={rateLimits.usage.viewsThisMonth} limit={rateLimits.limits.viewsPerMonth} />
              <UsageMeter label={t('usage.downloads')} used={rateLimits.usage.downloadsThisHour} limit={rateLimits.limits.downloadsPerHour} />
            </tbody>
          </table>
          <p className="description">{t('usage.windowNote')}</p>
        </>
      )}
    </>
  )
}
