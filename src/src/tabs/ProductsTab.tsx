import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { listInsetChecks } from '../api'
import { PreviewFixesPage } from '../products/PreviewFixesPage'
import { ProductsPage } from '../products/ProductsPage'
import { ButtonSettingsForm } from '../settings/ButtonCustomizer'
import { SubNav } from '../SubNav'

export function ProductsTab() {
  const { t } = useTranslation()
  const { view, productsUrl, dimensionUnit } = window.seeonwallSettings
  const current = view === 'bulk' || view === 'rules' || view === 'fixes' ? view : ''
  // The number of preview fixes (ADR 333). The tab names the view only when there are some.
  // The fixes view counts its own list, so it does not load the list twice.
  const [fixCount, setFixCount] = useState(0)
  useEffect(() => {
    if (current === 'fixes') return
    let cancelled = false
    listInsetChecks().then(({ items }) => { if (!cancelled) setFixCount(items.length) }).catch(() => {})
    return () => { cancelled = true }
  }, [current])

  return (
    <>
      <SubNav
        label={t('products.viewLabel')}
        base={productsUrl}
        current={current}
        items={[
          { key: '', label: t('nav.allProducts') },
          { key: 'bulk', label: t('products.bulkActions') },
          { key: 'rules', label: t('nav.rules') },
          ...(fixCount > 0 || current === 'fixes' ? [{ key: 'fixes', label: `${t('previewFixes.title')} (${fixCount})` }] : []),
        ]}
      />
      {current === 'rules'
        ? <ButtonSettingsForm sections={['visibility', 'size', 'image', 'framing']} />
        : current === 'fixes'
          ? <PreviewFixesPage onCount={setFixCount} />
          : <ProductsPage dimensionUnit={dimensionUnit ?? 'cm'} view={current === 'bulk' ? 'bulk' : 'overview'} />}
    </>
  )
}
