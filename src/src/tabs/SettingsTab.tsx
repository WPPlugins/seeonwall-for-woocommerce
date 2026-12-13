import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, catalogueKnown, getArMode, getCatalogueSearch, getGalleryWalls, getPrintEdge, getRooms3d, getStartInRoom, getStartRooms, saveArMode, saveCatalogueSearch, saveGalleryWalls, savePrintEdge, saveRooms3d, setStartInRoom, testCatalogue, testOffers } from '../api'
import type { CatalogueSearchField, CatalogueTestResult, GalleryWallsChange, OffersTestResult, StartInRoomState } from '../api'
import { ArModeField } from '../ArModeField'
import { CatalogueField, GalleryWallsField } from '../GalleryWallsField'
import { Rooms3dField } from '../Rooms3dField'
import { PrintEdgeField } from '../PrintEdgeField'
import { StartInRoomField } from '../StartInRoomField'
import { WHITE_EDGE } from '../product/status'
import { Card, ErrorNotice, Loading, LoadFailed, PrivacyNote } from '../ui'
import { useAccount } from '../useAccount'
import type { ConnectionControls } from '../useConnection'
import { useExternalLink } from '../useExternalLink'
import { useAsync } from '../useAsync'
import { useRemoteToggle } from '../useRemoteToggle'
import { ConnectionNotices } from './ConnectionNotices'

/** The gallery walls and More artworks settings of the shop (ADR 294, ADR 360), one card each. */
function GalleryWallsSection() {
  const { t } = useTranslation()
  const { value, saving, error, loadFailed, toggle, retry } = useRemoteToggle(getGalleryWalls, saveGalleryWalls, t('orders.saveError'))
  // The error shows in the card of the switch that saved.
  const [lastCatalogue, setLastCatalogue] = useState(false)
  const change = (next: GalleryWallsChange) => {
    setLastCatalogue(next.enabled === undefined)
    void toggle(next)
  }
  const catalogue = value !== null && catalogueKnown(value)
  // The public shop settings are cached for a minute on the server and a minute in the browser.
  const delay = <p className="description">{t('gallery.delay')}</p>
  const errorText = (forCatalogue: boolean) =>
    error && lastCatalogue === forCatalogue && <p className="description" role="alert">{error}</p>

  return (
    <>
      <Card title={t('gallery.title')} level={2} on={value?.enabled}>
        {loadFailed && <LoadFailed message={t('errors.loadGalleryWalls')} onRetry={retry} />}
        {!loadFailed && value === null && <Loading />}
        {value && (
          <>
            <GalleryWallsField value={value} disabled={saving} onChange={change} />
            {delay}
            {errorText(false)}
            {/* A backend older than ADR 360 has no More artworks card: the test stays here. */}
            {!catalogue && <CatalogueTest />}
          </>
        )}
      </Card>
      {value && catalogue && (
        <Card title={t('gallery.catalogueTitle')} level={2} on={value.catalogue}>
          <CatalogueField value={value} disabled={saving} onChange={change} />
          {delay}
          {errorText(true)}
          <CatalogueSearchRow />
          <CatalogueTest />
          <OffersTest />
        </Card>
      )}
    </>
  )
}

/** The 3D and AR setting of the shop and the trial text of a plan without AR (ADR 341 sections 3 and 4). */
function ArSection() {
  const { t } = useTranslation()
  const { value, saving, error, loadFailed, toggle, retry } = useRemoteToggle(getArMode, saveArMode, t('orders.saveError'))

  return (
    <Card title={t('ar.title')} level={2} on={!!value && value.mode !== '2d'}>
      <p className="description">{t('ar.help')}</p>
      {loadFailed && <LoadFailed message={t('errors.loadArMode')} onRetry={retry} />}
      {!loadFailed && value === null && <Loading />}
      {value && <ArModeField value={value} disabled={saving} error={error} onChange={(mode) => void toggle(mode)} />}
      {/* Sides of a canvas is an AR setting. It shows only when the AR mode is known. */}
      {value && <PrintEdgeRow />}
    </Card>
  )
}

/** The 3D rooms setting of the shop and the trial text of a plan without 3D rooms (ADR 344 sections 3 and 4). */
function Rooms3dSection() {
  const { t } = useTranslation()
  const { value, saving, error, loadFailed, toggle, retry } = useRemoteToggle(getRooms3d, saveRooms3d, t('orders.saveError'))

  return (
    <Card title={t('rooms3d.title')} level={2} on={value?.enabled}>
      <p className="description">{t('rooms3d.help')}</p>
      {loadFailed && <LoadFailed message={t('errors.loadRooms3d')} onRetry={retry} />}
      {!loadFailed && value === null && <Loading />}
      {value && <Rooms3dField value={value} disabled={saving} error={error} onChange={(enabled) => void toggle(enabled)} />}
    </Card>
  )
}

/** The first screen of the preview: the choice of a wall, or a sample room at once (ADR 397, ADR 422). */
function StartInRoomSection() {
  const { t } = useTranslation()
  const { value, saving, error, loadFailed, toggle, retry } = useRemoteToggle<StartInRoomState, StartInRoomState>(getStartInRoom, setStartInRoom, t('orders.saveError'))
  const { state: rooms, retry: retryRooms } = useAsync(getStartRooms)

  return (
    <Card title={t('startInRoom.title')} level={2} on={!!value?.enabled} wide={!!value?.enabled}>
      <p className="description">{t('startInRoom.help')}</p>
      {loadFailed && <LoadFailed message={t('errors.loadStartInRoom')} onRetry={retry} />}
      {!loadFailed && value === null && <Loading />}
      {value && (
        <StartInRoomField value={value} disabled={saving} error={error} onChange={(next) => void toggle(next)} onRetryRooms={retryRooms}
          rooms={rooms.status === 'ready' ? rooms.data : rooms.status === 'failed' ? 'failed' : null} />
      )}
    </Card>
  )
}

/**
 * The default sides of a canvas (ADR 341 section 14). A choice saves at once. The row loads by
 * itself, so a failure here does not hide the 3D and AR setting.
 */
function PrintEdgeRow() {
  const { t } = useTranslation()
  const { value, saving, error, loadFailed, toggle, retry } = useRemoteToggle(getPrintEdge, savePrintEdge, t('orders.saveError'))

  return (
    <div className="seeonwall-feature__field">
      <p><label htmlFor="seeonwall-print-edge"><strong>{t('printEdge.title')}</strong></label></p>
      {loadFailed && <LoadFailed message={t('errors.loadArMode')} onRetry={retry} />}
      {!loadFailed && value === null && <Loading />}
      {value && (
        <PrintEdgeField
          id="seeonwall-print-edge"
          value={value.edge ?? WHITE_EDGE}
          disabled={saving}
          onChange={(edge) => {
            const next = edge === WHITE_EDGE ? null : edge
            if (next !== value.edge) void toggle(next)
          }}
        />
      )}
      <p className="description">{t('printEdge.help')}</p>
      {error && <p className="description" role="alert">{error}</p>}
    </div>
  )
}

const SEARCH_FIELDS: CatalogueSearchField[] = ['categories', 'tags', 'attributes']

/** The fields that the More artworks search reads besides the title. None by default. A choice saves at once. */
function CatalogueSearchRow() {
  const { t } = useTranslation()
  const { value, saving, error, loadFailed, toggle, retry } = useRemoteToggle(getCatalogueSearch, saveCatalogueSearch, t('orders.saveError'))

  return (
    <fieldset className="seeonwall-feature__field">
      <legend><strong>{t('gallery.catalogueSearchTitle')}</strong></legend>
      {loadFailed && <LoadFailed message={t('errors.loadGalleryWalls')} onRetry={retry} />}
      {!loadFailed && value === null && <Loading />}
      {value && SEARCH_FIELDS.map((field) => (
        <p key={field}>
          <label>
            <input
              type="checkbox"
              checked={value.fields.includes(field)}
              disabled={saving}
              onChange={(e) => void toggle(e.target.checked ? [...value.fields, field] : value.fields.filter((f) => f !== field))}
            />{' '}
            {t(`gallery.catalogueSearchField.${field}`)}
          </label>
        </p>
      ))}
      <p className="description">{t('gallery.catalogueSearchHelp')}</p>
      {error && <p className="description" role="alert">{error}</p>}
    </fieldset>
  )
}

/**
 * Test of the Shop rail (ADR 321 section 7). It shows also with More artworks off, so the
 * merchant can test before shoppers see the rail.
 */
function CatalogueTest() {
  const { t } = useTranslation()
  const { running, result, alert, run } = useTestRun<CatalogueTestResult>()

  return (
    <>
      <p className="description">{t('gallery.catalogueTestHelp')}</p>
      <p>
        <button type="button" className="button" disabled={running} onClick={() => void run(testCatalogue)}>{t('gallery.catalogueTest')}</button>
        {running && <span className="spinner is-active" aria-hidden="true" />}
      </p>
      {alert && <p className="description" role="alert">{alert}</p>}
      {result && (
        <div role="status">
          <p className="description">{t('gallery.catalogueTestOk', { ms: result.durationMs, count: result.itemCount, usable: result.usableCount })}</p>
          {result.dropped.length > 0 && (
            <ul>
              {result.dropped.map((item) => (
                <li key={item.position}>
                  {t('gallery.catalogueTestDropped', {
                    position: item.position,
                    url: item.productPageUrl ?? '—',
                    cause: t(`gallery.catalogueDrop.${item.cause}`, { defaultValue: item.cause }),
                  })}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  )
}

/** One run of a test that the backend makes: the result, or the alert of a failure. */
function useTestRun<T extends { failure: string | null; httpStatus: number | null }>() {
  const { t } = useTranslation()
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<T | null>(null)
  const [alert, setAlert] = useState<string | null>(null)

  function clear() {
    setResult(null)
    setAlert(null)
  }

  async function run(call: () => Promise<T>) {
    setRunning(true)
    clear()
    try {
      const answer = await call()
      if (answer.failure) {
        setAlert(t(`gallery.catalogueFailure.${answer.failure}`, { status: answer.httpStatus, defaultValue: t('gallery.catalogueTestError') }))
      } else {
        setResult(answer)
      }
    } catch (err) {
      const code = err instanceof ApiError ? err.code : ''
      const status = err instanceof ApiError ? err.status : 0
      setAlert(t(code === 'store_not_https' ? 'gallery.catalogueTestHttp' : status === 429 ? 'gallery.catalogueTestTooMany' : 'gallery.catalogueTestError'))
    } finally {
      setRunning(false)
    }
  }

  return { running, result, alert, run, clear }
}

/** Test of the offers of one product (ADR 322 section 6): what a shopper can buy of an artwork from More artworks. */
function OffersTest() {
  const { t } = useTranslation()
  const [productId, setProductId] = useState('')
  const { running, result, alert, run, clear } = useTestRun<OffersTestResult>()
  // WordPress reads `042` as product 42 and answers with `42`: without the zeros, the answer names the product of the test.
  const id = productId.trim().replace(/^0+(?=\d)/, '')
  const valid = /^\d{1,20}$/.test(id)

  function start() {
    if (valid && !running) void run(() => testOffers(id))
  }

  return (
    <>
      <p className="description">{t('gallery.offersTestHelp')}</p>
      <p>
        <label>
          {t('gallery.offersProductId')}{' '}
          <input
            type="text"
            inputMode="numeric"
            className="small-text"
            value={productId}
            maxLength={20}
            onChange={(e) => { setProductId(e.target.value); clear() }}
            onKeyDown={(e) => { if (e.key === 'Enter') start() }}
          />
        </label>{' '}
        <button type="button" className="button" disabled={running || !valid} onClick={start}>{t('gallery.offersTest')}</button>
        {running && <span className="spinner is-active" aria-hidden="true" />}
      </p>
      {alert && <p className="description" role="alert">{alert}</p>}
      {result && (
        <div role="status">
          <p className="description">
            {result.offerCount === 0
              ? t('gallery.offersTestNone')
              : t('gallery.offersTestOk', { ms: result.durationMs, count: result.offerCount, usable: result.usableCount })}
          </p>
          {result.dropped.length > 0 && (
            <ul>
              {result.dropped.map((item) => {
                const cause = t(`gallery.offersDrop.${item.cause}`, { defaultValue: item.cause })
                return (
                  <li key={item.position ?? item.cause}>
                    {item.position === null ? cause : t('gallery.offersTestDropped', { position: item.position, cause })}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </>
  )
}

export function SettingsTab({ controls }: { controls: ConnectionControls }) {
  const { t } = useTranslation()
  const { hasSupport, error, retry } = useAccount()
  const link = useExternalLink()
  const busy = controls.busy || link.opening !== null

  return (
    <>
      <ConnectionNotices controls={controls} />
      {error && <LoadFailed message={error} onRetry={retry} />}
      {link.error && <ErrorNotice>{link.error}</ErrorNotice>}
      <h2>{t('dashboardLinks.title')}</h2>
      <p className="description">{t('dashboardLinks.help')}</p>
      <p className="seeonwall-dashboard-links">
        <button type="button" className="button" disabled={busy} onClick={() => link.openDashboard('/shop-settings')}>{t('dashboardLinks.shop')}</button>
        <button type="button" className="button" disabled={busy} onClick={() => link.openDashboard('/settings')}>{t('dashboardLinks.account')}</button>
        {hasSupport && (
          <button type="button" className="button" disabled={busy} onClick={() => link.openDashboard('/support')}>{t('dashboardLinks.support')}</button>
        )}
      </p>
      <div className="seeonwall-features">
        <GalleryWallsSection />
        <ArSection />
        <Rooms3dSection />
        <StartInRoomSection />
      </div>
      <PrivacyNote i18nKey="footer.privacy" />
      <p>
        {t('status.connected')} ·{' '}
        <button type="button" className="button-link button-link-delete" disabled={busy} onClick={controls.disconnect}>
          {t('footer.disconnect')}
        </button>
      </p>
    </>
  )
}
