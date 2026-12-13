import { useId, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { dismissReviewPrompt, getArMode, getGalleryWalls, getRateLimits, getReviewPrompt, getRooms3d } from '../api'
import { useProductsSummary, VERDICTS } from '../products/useProducts'
import { arTrial, featureLight } from '../trial'
import type { ProductVerdictKey } from '../types'
import { Loading, LoadFailed } from '../ui'
import { useAccount } from '../useAccount'
import { useAsync } from '../useAsync'
import type { ConnectionControls } from '../useConnection'
import { useExternalLink } from '../useExternalLink'
import { ConnectionNotices } from './ConnectionNotices'

const SUPPORT_EMAIL = 'support@seeonwall.com'
const WORDPRESS_REVIEWS_URL = 'https://wordpress.org/support/plugin/seeonwall-for-woocommerce/reviews/#new-post'
const REVIEW_MIN_POSTER_VIEWS = 50

/** The verdicts that the merchant did not choose. Hidden and not enabled are a choice. */
const ATTENTION: ProductVerdictKey[] = ['no_image', 'not_connected']

/** The Products tab, filtered to the products of one status. */
function statusUrl(productsUrl: string, status: string): string {
  const url = new URL(productsUrl, window.location.href)
  url.searchParams.set('status', status)
  return url.toString()
}

function Dot({ verdict }: { verdict: ProductVerdictKey }) {
  return <span className={`seeonwall-dot seeonwall-dot--${verdict}`} aria-hidden="true" />
}

type Summary = ReturnType<typeof useProductsSummary>

/** Whether shoppers see the button, as a headline, a bar and a legend. The counts are the Products tab's own (ADR 208). */
function Readiness({ summary, error, refresh }: Summary) {
  const { t } = useTranslation()
  const { productsUrl, setupUrl, setupDone } = window.seeonwallSettings
  const counted = summary ? VERDICTS.filter((key) => summary.counts[key] > 0) : []
  const legend = (key: ProductVerdictKey) => `${summary?.counts[key]} ${t(`products.verdict.${key}`)}`

  return (
    <section className="seeonwall-overview__card seeonwall-overview__status">
      <div className="seeonwall-overview__head">
        <div>
          <p className="seeonwall-overview__eyebrow">{t('readiness.eyebrow')}</p>
          {error ? (
            <p>
              {t('products.summaryFailed')}{' '}
              <button type="button" className="button-link" onClick={refresh}>{t('common.retry')}</button>
            </p>
          ) : !summary ? (
            <Loading />
          ) : !summary.complete ? (
            <p role="status">{t('products.checking', { scanned: summary.scanned, total: summary.total })}</p>
          ) : (
            <h2>{counted.length === 0 ? t('readiness.none') : t('readiness.headline', { count: summary.total, live: summary.counts.live })}</h2>
          )}
        </div>
        <div className="seeonwall-overview__actions">
          {productsUrl && <a className={setupDone ? 'button button-primary' : 'button'} href={productsUrl}>{t('readiness.review')}</a>}
          {setupUrl && (
            <a className={setupDone ? 'button' : 'button button-primary'} href={setupDone ? `${setupUrl}&restart=1` : setupUrl}>
              {t(setupDone ? 'setup.runAgain' : 'setup.continueSetup')}
            </a>
          )}
        </div>
      </div>
      {summary?.complete && counted.length > 0 && (
        <>
          <div className="seeonwall-overview__bar" role="img" aria-label={counted.map(legend).join(', ')}>
            {counted.map((key) => <span key={key} className={`seeonwall-dot--${key}`} style={{ flexGrow: summary.counts[key] }} />)}
          </div>
          <ul className="seeonwall-overview__legend">
            {counted.map((key) => {
              const label = <><Dot verdict={key} /><strong>{summary.counts[key]}</strong> <span>{t(`products.verdict.${key}`)}</span></>
              return <li key={key}>{productsUrl ? <a href={statusUrl(productsUrl, key)}>{label}</a> : label}</li>
            })}
          </ul>
        </>
      )}
    </section>
  )
}

/** The products that show no button for a cause the merchant did not choose. Nothing when there are none. */
function Attention({ summary }: Pick<Summary, 'summary'>) {
  const { t } = useTranslation()
  const { productsUrl } = window.seeonwallSettings
  const rows = summary?.complete ? ATTENTION.filter((key) => summary.counts[key] > 0) : []
  if (!summary || rows.length === 0) return null

  return (
    <section className="seeonwall-overview__card seeonwall-overview__attention">
      <h2>{t('overview.attention.title')}</h2>
      <ul>
        {rows.map((key) => (
          <li key={key}>
            <Dot verdict={key} />
            <div>
              <strong>{t(`products.verdict.${key}`)} ({summary.counts[key]})</strong>
              <p className="description">{t(`products.reason.${key}`)}</p>
            </div>
            {productsUrl && <a className="button" href={statusUrl(productsUrl, key)}>{t('overview.attention.show')}</a>}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * One feature with its light. A row that cannot load is left out.
 * [stateText] gives the on and off words. Each feature has its own, because the words agree with the feature name in some languages.
 */
function FeatureRow<T>({ name, load, light, stateText, endedKey, trialKey }: {
  name: string
  load: () => Promise<T>
  light: (value: T) => ReturnType<typeof featureLight>
  stateText: (value: T, state: 'on' | 'off') => string
  endedKey?: string
  trialKey?: string
}) {
  const { t, i18n } = useTranslation()
  const { state, data } = useAsync(load)
  const { settingsUrl } = window.seeonwallSettings
  if (state.status === 'failed') return null

  const [color, value] = data === null ? ['none', null] : light(data)
  const text = data === null || value === null
    ? null
    : value === 'ended'
      ? t(endedKey ?? '')
      : value instanceof Date
        ? t(trialKey ?? '', { date: value.toLocaleDateString(i18n.language) })
        : stateText(data, value)

  return (
    <li>
      <span className={`seeonwall-light seeonwall-light--${color}`} aria-hidden="true" />
      {settingsUrl ? <a href={settingsUrl}>{name}</a> : <span>{name}</span>}
      {text && <span className="description">{text}</span>}
    </li>
  )
}

function Features() {
  const { t } = useTranslation()
  return (
    <section className="seeonwall-overview__card seeonwall-overview__side">
      <h2>{t('overview.features.title')}</h2>
      <ul className="seeonwall-overview__features">
        <FeatureRow
          name={t('gallery.title')}
          load={getGalleryWalls}
          light={(v) => featureLight(v.enabled)}
          stateText={(_, state) => t(`overview.features.gallery.${state}`)}
        />
        <FeatureRow
          name={t('ar.title')}
          load={getArMode}
          light={(v) => featureLight(v.mode !== '2d', arTrial(v))}
          stateText={(v) => t(`ar.mode.${v.mode}`)}
          endedKey="ar.paidOnly"
          trialKey="ar.trialEnds"
        />
        <FeatureRow
          name={t('rooms3d.title')}
          load={getRooms3d}
          light={(v) => featureLight(v.enabled, arTrial(v))}
          stateText={(_, state) => t(`overview.features.rooms3d.${state}`)}
          endedKey="rooms3d.premiumOnly"
          trialKey="rooms3d.trialEnds"
        />
      </ul>
    </section>
  )
}

/** A monthly counter of the plan. A dash until it loads. */
function UsageTile({ label, used, limit }: { label: string; used?: number; limit?: number | null }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const near = limit != null && limit > 0 && used !== undefined && used / limit >= 0.8
  return (
    <section className="seeonwall-overview__card seeonwall-overview__tile">
      <h2 id={id}>{label}</h2>
      <p>
        <span className={`seeonwall-overview__big${near ? ' seeonwall-near' : ''}`}>{used === undefined ? '–' : used.toLocaleString(i18n.language)}</span>
        {limit !== undefined && <span className="description">/ {limit === null ? t('usage.unlimited') : limit.toLocaleString(i18n.language)}</span>}
      </p>
      {used !== undefined && limit != null && limit > 0 && <progress className={near ? 'seeonwall-near' : undefined} aria-labelledby={id} max={limit} value={Math.min(used, limit)} />}
    </section>
  )
}

/**
 * One request for a review, after 50 poster views (ADR 325, as ADR 324 for Shopify). A click on
 * either button hides it for good, on the account, so it stays hidden for every admin.
 */
function ReviewPrompt() {
  const { t, i18n } = useTranslation()
  const { data } = useAsync(getReviewPrompt)
  const [resolved, setResolved] = useState(false)

  if (resolved || !data || data.dismissed || data.posterViews < REVIEW_MIN_POSTER_VIEWS) return null

  function resolve() {
    setResolved(true)
    // A failed save only brings the prompt back on the next load.
    dismissReviewPrompt().catch(() => {})
  }

  // 50+ until 100, then rounded down to the hundred: 100+, 200+, 300+.
  const shown = data.posterViews < 100 ? REVIEW_MIN_POSTER_VIEWS : Math.floor(data.posterViews / 100) * 100
  return (
    <section className="seeonwall-overview__card seeonwall-overview__review">
      <p>{t('overview.review.prompt', { views: shown.toLocaleString(i18n.language) })}</p>
      <div className="seeonwall-overview__actions">
        <a className="button" href={WORDPRESS_REVIEWS_URL} target="_blank" rel="noopener noreferrer" onClick={resolve}>
          {t('overview.review.write')}
        </a>
        <button type="button" className="button-link" onClick={resolve}>{t('overview.review.dismiss')}</button>
      </div>
    </section>
  )
}

/** What is live, what needs attention, and where to go next. */
export function OverviewTab({ controls }: { controls: ConnectionControls }) {
  const { t } = useTranslation()
  const account = useAccount()
  const products = useProductsSummary()
  const link = useExternalLink()
  // Usage is secondary: a failed load hides the two tiles and shows no error, as on the Plan tab.
  const rateLimits = useAsync(getRateLimits)
  const { planUrl } = window.seeonwallSettings
  const { usage, limits } = rateLimits.data ?? {}
  const planNote = [account.statusLabel, account.renewDate && t('plan.renews', { date: account.renewDate })].filter(Boolean).join(' · ')

  return (
    <div className="seeonwall-overview">
      <ConnectionNotices controls={controls} />
      {account.error && <LoadFailed message={account.error} onRetry={account.retry} />}
      <Readiness {...products} />
      <div className="seeonwall-overview__tiles">
        {rateLimits.state.status !== 'failed' && (
          <>
            <UsageTile label={t('usage.viewsMonthly')} used={usage?.viewsThisMonth} limit={limits?.viewsPerMonth} />
            <UsageTile label={t('usage.photosMonthly')} used={usage?.photosThisMonth} limit={limits?.photosPerMonth} />
          </>
        )}
        <section className="seeonwall-overview__card seeonwall-overview__tile">
          <h2>{t('plan.eyebrow')}</h2>
          <p>
            <span className="seeonwall-overview__big">{account.subscription ? account.tierName : '–'}</span>
            {planNote && <span className="description">{planNote}</span>}
          </p>
          {planUrl && <a href={planUrl}>{t('overview.planLink')}</a>}
        </section>
      </div>
      <div className="seeonwall-overview__row">
        <Attention summary={products.summary} />
        <Features />
        {/* Shown on every plan, as in the Shopify app: a merchant without support requests still learns how to reach us. */}
        <section className="seeonwall-overview__card seeonwall-overview__side">
          <h2>{t('overview.support.title')}</h2>
          {account.subscription && (account.hasSupport ? (
            <>
              <p className="description">{t('overview.support.request')}</p>
              <p>
                <button type="button" className="button" disabled={link.opening !== null} onClick={() => link.openDashboard('/support')}>
                  {t('overview.support.open')}
                </button>
              </p>
              {link.error && <p className="description" role="alert">{link.error}</p>}
            </>
          ) : (
            <p className="description">{t('overview.support.plan')}</p>
          ))}
          <p>
            <Trans i18nKey="overview.support.email" values={{ email: SUPPORT_EMAIL }} components={{ a: <a href={`mailto:${SUPPORT_EMAIL}`} /> }} />
          </p>
        </section>
      </div>
      <ReviewPrompt />
    </div>
  )
}
