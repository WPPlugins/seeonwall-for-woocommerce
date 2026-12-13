import { useTranslation } from 'react-i18next'
import { ButtonSettingsForm } from '../settings/ButtonCustomizer'
import { SubNav } from '../SubNav'
import { LoadFailed } from '../ui'
import { useAccount } from '../useAccount'

/** The listings view reads the plan, for the fast wall preview gate (ADR 175). */
function ListingsView() {
  const { subscription, error, retry } = useAccount()
  return (
    <>
      {error && <LoadFailed message={error} onRetry={retry} />}
      <ButtonSettingsForm sections={['catalogue']} subscriptionTier={subscription?.tier ?? null} />
    </>
  )
}

export function ButtonTab() {
  const { t } = useTranslation()
  const { view, buttonUrl } = window.seeonwallSettings
  const current = view === 'listings' ? 'listings' : ''
  return (
    <>
      <SubNav
        label={t('nav.buttonViews')}
        base={buttonUrl}
        current={current}
        items={[
          { key: '', label: t('nav.productPage') },
          { key: 'listings', label: t('nav.listings') },
        ]}
      />
      {current === 'listings' ? <ListingsView /> : <ButtonSettingsForm sections={['button']} />}
    </>
  )
}
