import { useTranslation } from 'react-i18next'
import { errorText, getSubscription } from './api'
import { useAsync } from './useAsync'

/** Title-cases a raw backend enum, for tiers/statuses added after this catalog was written. */
export function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase().replace(/_/g, ' ')
}

/** The date in the admin language, not the browser's, so the screen reads as one locale. */
export function formatRenewDate(iso: string, language: string): string | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString(language, { year: 'numeric', month: 'long', day: 'numeric' })
}

/** The subscription of the store, and the words for its plan. [subscription] is null until known. */
export function useAccount() {
  const { t, i18n } = useTranslation()
  const { state, data: subscription, retry } = useAsync(getSubscription)
  const tier = subscription?.tier ?? 'FREE'
  const tierName = state.status === 'loading'
    ? t('common.loading')
    : state.status === 'failed'
      ? t('errors.loadAccount')
      : t(`tiers.${tier}`, { defaultValue: titleCase(tier) })
  const error = state.status === 'failed' ? errorText(state.error, t('errors.loadAccount')) : null
  const hasSupport = !!subscription?.supportEligible
  // The name of a status that is not ACTIVE. The backend keeps the tier of a subscription that stopped, so the tier alone does not tell.
  const statusLabel = subscription && subscription.status !== 'ACTIVE'
    ? t(`statuses.${subscription.status}`, { defaultValue: titleCase(subscription.status) })
    : null
  // Only these statuses renew. The backend keeps the period end of a subscription that stopped.
  const renewDate = subscription?.currentPeriodEnd && ['ACTIVE', 'TRIALING'].includes(subscription.status)
    ? formatRenewDate(subscription.currentPeriodEnd, i18n.language)
    : null
  return { subscription, tierName, statusLabel, renewDate, hasSupport, error, retry }
}
