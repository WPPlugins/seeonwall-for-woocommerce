import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import {
  bulkProductDimensions,
  catalogueKnown,
  finishSetup,
  getArMode,
  getRooms3d,
  getButtonSettings,
  getGalleryWalls,
  getOrderAnalytics,
  getProducts,
  getSetup,
  getSetupReadiness,
  saveArMode,
  saveRooms3d,
  saveGalleryWalls,
  saveOrderAnalytics,
  saveSetup,
} from '../api'
import { displayUnit, splitsTheList, toStoreLength } from '../product/format'
import { parseSizeEntry } from '../product/sizeParser'
import { sizeKey } from '../product/status'
import { ReadSizesDialog } from '../products/ReadSizesDialog'
import { CataloguePrepDialog } from '../products/CataloguePrepDialog'
import { ArModeField } from '../ArModeField'
import { CatalogueField, GalleryWallsField } from '../GalleryWallsField'
import { Rooms3dField } from '../Rooms3dField'
import { GalleryRuleFields } from '../GalleryRuleFields'
import { TargetingFields } from '../TargetingFields'
import { validateTargets } from '../validation'
import { galleryRuleLabel, isGalleryRule } from '../galleryRule'
import { BUTTON_VARIANT_OPTIONS, POSITION_OPTIONS } from '../buttonOptions'
import type {
  AttachmentMode,
  ButtonPosition,
  ButtonSettings,
  ProductRow,
  SetupDryRun,
  SetupLook,
  SetupProduct,
  SetupReadiness,
  SetupState,
} from '../types'
import { PreviewFrame } from './PreviewFrame'
import { ProductPagePreview } from './ProductPagePreview'
import { untilIndexed } from './indexing'
import { afterPublish, currentPublish, runPublish } from './publishRun'
import { previewUrl, readableHere, type PreviewResult } from './preview'
import { Card, ErrorNotice, LoadFailed, Notice } from '../ui'
import { useRemoteToggle } from '../useRemoteToggle'

/**
 * The setup wizard (ADR 320): choose products, say which photo shows the print (ADR 335), make
 * the button fit, choose the opt-in features (gallery walls, ADR 294; order analytics, ADR 274),
 * publish.
 *
 * Store settings stay in the draft of `seeonwall_setup` until the last step. Product fixes
 * (a size, an image) save at once, because they are product data.
 */

const STEPS = ['products', 'photos', 'look', 'features', 'publish'] as const
const WRITE_CHUNK = 100

type Draft = Omit<SetupState, 'state'>

export function SetupWizard({ settingsUrl, productsUrl, onFinished }: {
  settingsUrl: string
  productsUrl?: string
  onFinished?: () => void
}) {
  const { t } = useTranslation()
  const config = window.seeonwallSettings
  const unit = displayUnit(config.dimensionUnit ?? 'cm')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [settings, setSettings] = useState<ButtonSettings | null>(null)
  const [readiness, setReadiness] = useState<SetupReadiness | null>(null)
  const [indexing, setIndexing] = useState<{ scanned: number; total: number } | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [sample, setSample] = useState<SetupProduct | null>(null)
  // Page checks of step 1, kept here because step 5 reports what was not checked.
  const [checks, setChecks] = useState<Record<number, PreviewResult>>({})
  // After the publish the store is live, and the lines about what is not live yet are wrong.
  const [finished, setFinished] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    // One flag for each run. A shared ref is set again by the next run, and then a load of an
    // earlier run also lands: StrictMode runs this effect twice where React is a development build.
    let live = true
    void (async () => {
      try {
        const [state, button] = await Promise.all([getSetup(), getButtonSettings()])
        const ready = await untilIndexed(getSetupReadiness, (scanned, total) => setIndexing({ scanned, total }), () => live)
        if (!live || !ready) return
        const { state: _done, ...saved } = state
        void _done
        // "Run setup again" starts at step 1. The choices of an earlier run stay as they were.
        const rest = new URLSearchParams(window.location.search).has('restart') ? { ...saved, step: 1 } : saved
        setSettings(button)
        setReadiness(ready)
        setSample(ready.sample)
        // A store that shows the button nowhere yet starts with every ready product chosen. The
        // merchant narrows the list from there. A live store keeps the products it shows now.
        const fresh = ready.liveNow === 0 && rest.productIds.length === 0 && !rest.allReady
        setDraft(fresh ? { ...rest, allReady: true } : rest)
      } catch {
        if (live) setLoadError(true)
      }
    })()
    return () => { live = false }
  }, [])

  const step = draft?.step ?? 1
  useEffect(() => { heading.current?.focus() }, [step])

  if (loadError) {
    return <ErrorNotice>{t('setup.loadFailed')}</ErrorNotice>
  }
  if (!draft || !settings || !readiness) {
    return (
      <p role="status">
        {indexing && indexing.total > 0
          ? t('setup.checkingProducts', { scanned: indexing.scanned, total: indexing.total })
          : t('common.loading')}
      </p>
    )
  }

  const liveStore = readiness.liveNow > 0

  function go(next: number) {
    if (!draft) return
    const moved = { ...draft, step: next }
    setDraft(moved)
    void afterPublish(() => saveSetup(moved)).catch(() => {})
  }

  async function finishLater() {
    if (draft) await afterPublish(() => saveSetup(draft)).catch(() => {})
    window.location.href = settingsUrl
  }

  return (
    <div className="seeonwall-setup">
      {!finished && <p className="seeonwall-setup__badge">{liveStore ? t('setup.liveBadge') : t('setup.newBadge')}</p>}
      {!finished && <ol className="seeonwall-setup__steps">
        {STEPS.map((key, i) => (
          <li key={key} aria-current={i + 1 === step ? 'step' : undefined} className={i + 1 === step ? 'is-current' : i + 1 < step ? 'is-done' : ''}>
            {t(`setup.steps.${key}`)}
          </li>
        ))}
      </ol>}
      {!finished && <p className="description">{liveStore ? t('setup.savesLive') : t('setup.savesNew')}</p>}

      <h2 ref={heading} tabIndex={-1}>{t(`setup.${STEPS[step - 1]}.title`)}</h2>

      {step === 1 && (
        <StepProducts
          draft={draft}
          readiness={readiness}
          checks={checks}
          setChecks={setChecks}
          liveStore={liveStore}
          unit={unit}
          onChange={setDraft}
          onPageReady={(id) => setDraft((now) => now && now.allReady && !now.productIds.includes(id) ? { ...now, productIds: [...now.productIds, id] } : now)}
          onNext={() => go(2)}
        />
      )}
      {step === 2 && (
        <StepPhotos
          settings={settings}
          look={draft.look}
          photos={draft.photos ?? ''}
          unit={unit}
          onChange={(look, photos) => setDraft({ ...draft, look, photos })}
          onBack={() => go(1)}
          onNext={() => go(3)}
        />
      )}
      {step === 3 && sample && (
        <StepLook
          sample={sample}
          settings={settings}
          look={draft.look}
          onChange={(look) => setDraft({ ...draft, look })}
          onBack={() => go(2)}
          onNext={() => go(4)}
        />
      )}
      {step === 3 && !sample && (
        <>
          <p>{t('setup.look.noProduct')}</p>
          <Footer onBack={() => go(2)} onNext={() => go(4)} nextLabel={t('setup.continue')} />
        </>
      )}
      {step === 4 && <StepFeatures onBack={() => go(3)} onNext={() => go(5)} />}
      {step === 5 && (
        <StepPublish
          draft={draft}
          readiness={readiness}
          checks={checks}
          settings={settings}
          liveStore={liveStore}
          productsUrl={productsUrl}
          onBack={() => go(4)}
          onFinished={() => {
            setFinished(true)
            onFinished?.()
          }}
        />
      )}

      {step < STEPS.length && (
        <p>
          <button type="button" className="button-link" onClick={finishLater}>{t('setup.finishLater')}</button>
        </p>
      )}
    </div>
  )
}

function Footer({ onBack, onNext, nextLabel, nextDisabled, backDisabled }: {
  onBack?: () => void
  onNext: () => void
  nextLabel: string
  nextDisabled?: boolean
  backDisabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <p className="submit seeonwall-setup__footer">
      {onBack && <button type="button" className="button" disabled={backDisabled} onClick={onBack}>{t('setup.back')}</button>}{' '}
      <button type="button" className="button button-primary" disabled={nextDisabled} onClick={onNext}>{nextLabel}</button>
    </p>
  )
}

/** One size for the given products, added to their Print sizes. Saves at once. */
function SizeFix({ productIds, unit, onSaved }: { productIds: number[]; unit: ReturnType<typeof displayUnit>; onSaved: () => void }) {
  const { t } = useTranslation()
  const [entry, setEntry] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = useId()

  async function save() {
    const parsed = splitsTheList(entry) ? null : parseSizeEntry(entry, unit)
    if (!parsed) {
      setError(t('setup.size.invalid'))
      return
    }
    setBusy(true)
    setError(null)
    const size = { w: toStoreLength(parsed.widthCm, unit), h: toStoreLength(parsed.heightCm, unit), written: sizeKey(entry) }
    try {
      for (let i = 0; i < productIds.length; i += WRITE_CHUNK) {
        await bulkProductDimensions(productIds.slice(i, i + WRITE_CHUNK), 'add', [size])
      }
      setEntry('')
      onSaved()
    } catch {
      setError(t('setup.size.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <p>
      <label htmlFor={id}>{t('setup.size.label')}</label>{' '}
      <input id={id} type="text" className="regular-text" placeholder={t('setup.size.placeholder')} value={entry} onChange={(e) => setEntry(e.target.value)} aria-describedby={`${id}-hint`} />{' '}
      <button type="button" className="button" disabled={busy || entry.trim() === ''} onClick={save}>{t('setup.size.save', { count: productIds.length })}</button>
      <br /><span id={`${id}-hint`} className="description">{t('setup.size.hint')}</span>
      {error && <><br /><span role="alert" className="seeonwall-setup__error">{error}</span></>}
    </p>
  )
}

// ── Step 1: Choose products and fix blockers ──

function StepProducts({ draft, readiness, checks, setChecks, liveStore, unit, onChange, onPageReady, onNext }: {
  draft: Draft
  readiness: SetupReadiness
  checks: Record<number, PreviewResult>
  setChecks: React.Dispatch<React.SetStateAction<Record<number, PreviewResult>>>
  liveStore: boolean
  unit: ReturnType<typeof displayUnit>
  onChange: (draft: Draft) => void
  /** A page check found the button on this product. It adds to the draft as it is then. */
  onPageReady: (id: number) => void
  onNext: () => void
}) {
  const { t } = useTranslation()
  const nonce = window.seeonwallSettings.previewNonce ?? ''
  const [checking, setChecking] = useState(false)
  const [picking, setPicking] = useState(false)
  const [reading, setReading] = useState(false)
  const [attentionOpen, setAttentionOpen] = useState(false)
  const [reviewLater, setReviewLater] = useState(false)
  const choose = draft.mode === 'custom_field'

  const pages = readiness.pages.filter((p) => readableHere(p.url))
  const pageReady = pages.filter((p) => checks[p.id]?.kind === 'resolved')
  const pageReadyIds = useMemo(
    () => readiness.pages.filter((p) => checks[p.id]?.kind === 'resolved').map((p) => p.id),
    [readiness.pages, checks],
  )
  const noSize = readiness.pages.filter((p) => checks[p.id]?.kind === 'missing')
  const unchecked = readiness.pageSized - Object.keys(checks).length
  const ready = readiness.ready + pageReady.length
  const attention = readiness.noImage + noSize.length + unchecked
  const next = pages.find((p) => checks[p.id] === undefined)
  const noSizeProducts = useMemo(
    () => readiness.pages.filter((p) => checks[p.id]?.kind === 'missing').map(({ id, name }) => ({ id, name })),
    [readiness.pages, checks],
  )

  const chosenCount = draft.allReady
    ? ready - draft.untickedIds.length
    : draft.productIds.length
  // On a live store, products switched on now stay chosen without being in the list, so a count
  // of the list says less than the truth. The count shows only where it is exact.
  const exact = draft.allReady || !liveStore

  function setMode(mode: AttachmentMode) {
    // A live store that shows the button automatically keeps every ready product when it moves
    // to chosen products. The merchant narrows the list from there, and loses nothing unseen.
    const keep = liveStore && mode === 'custom_field' && draft.mode !== 'custom_field'
    onChange({ ...draft, mode, ...(keep ? { allReady: true, untickedIds: [] } : {}) })
  }

  function selectAllReady() {
    // A product found ready by a page check is not in the server's ready list, so it is named.
    onChange({ ...draft, allReady: true, productIds: [...new Set([...draft.productIds, ...pageReady.map((p) => p.id)])], untickedIds: [] })
  }

  function recordCheck(id: number, result: PreviewResult) {
    setChecks((prev) => ({ ...prev, [id]: result }))
    // A check ends at any time, also after a click: the draft of this render can be old.
    if (result.kind === 'resolved') onPageReady(id)
  }

  return (
    <>
      {/* Each choice says what it means for the products the store has now and for the ones it
          adds later, because the merchant cannot see that from the two names alone. */}
      <fieldset className="seeonwall-setup__scope">
        <legend>{t('setup.products.scope')}</legend>
        <label>
          <input type="radio" name="seeonwall-scope" checked={choose} onChange={() => setMode('custom_field')} aria-describedby="seeonwall-scope-choose" /> {t('setup.products.choose')}
        </label>
        <p id="seeonwall-scope-choose" className="description">{t('setup.products.chooseHint')}</p>
        <label>
          <input type="radio" name="seeonwall-scope" checked={draft.mode === 'targeted'} onChange={() => setMode('targeted')} aria-describedby="seeonwall-scope-targeted" /> {t('setup.products.targeted')}
        </label>
        <p id="seeonwall-scope-targeted" className="description">{t('setup.products.targetedHint')}</p>
        {draft.mode === 'targeted' && (
          <TargetingFields categories={draft.targetCategories} tags={draft.targetTags} onChange={(change) => onChange({ ...draft, ...change })} />
        )}
        <label>
          <input type="radio" name="seeonwall-scope" checked={draft.mode === 'all_with_dimensions'} onChange={() => setMode('all_with_dimensions')} aria-describedby="seeonwall-scope-automatic" /> {t('setup.products.automatic')}
        </label>
        <p id="seeonwall-scope-automatic" className="description">{t('setup.products.automaticHint')}</p>
        <p className="description">{t('setup.products.changeLater')}</p>
      </fieldset>

      <p className="seeonwall-setup__counts">
        <strong>{t('setup.products.ready', { count: ready })}</strong>
        {attention > 0 && <>{' · '}{t('setup.products.attention', { count: attention })}</>}
      </p>

      {choose && (
        <>
          {exact && (
            <p>
              {draft.allReady
                ? t('setup.products.allChosen', { count: chosenCount })
                : t('setup.products.chosen', { count: chosenCount })}
            </p>
          )}
          <p>
            {!draft.allReady && <><button type="button" className="button" onClick={selectAllReady}>{t('setup.products.selectAll', { count: ready })}</button>{' '}</>}
            <button type="button" className="button-link" aria-expanded={picking} onClick={() => setPicking(!picking)}>{t('setup.products.chooseMyself')}</button>
          </p>
          {picking && <ProductPicker draft={draft} pageReady={pageReadyIds} onChange={onChange} />}
        </>
      )}

      {/* Fixing products is not needed to publish, so the panel starts closed and can be put
          away. The page checks run outside it: a frame in a closed panel has no layout. */}
      {attention > 0 && (
        <section className="seeonwall-setup__attention" aria-labelledby="seeonwall-attention-title">
          <h3 id="seeonwall-attention-title">{t('setup.products.attentionTitle', { count: attention })}</h3>
          <p className="description">{reviewLater ? t('setup.products.reviewLaterNote') : t('setup.products.attentionOptional')}</p>
          <p>
            <button type="button" className="button" aria-expanded={attentionOpen} aria-controls="seeonwall-attention" onClick={() => setAttentionOpen(!attentionOpen)}>
              {attentionOpen ? t('setup.products.hideAttention') : t('setup.products.showAttention')}
            </button>{' '}
            {!reviewLater && (
              <button type="button" className="button-link" onClick={() => { setReviewLater(true); setAttentionOpen(false) }}>{t('setup.products.reviewLater')}</button>
            )}
          </p>
          <div id="seeonwall-attention" hidden={!attentionOpen}>
            {liveStore && <p className="description">{t('setup.products.fixesLive')}</p>}
            <ul className="seeonwall-setup__groups">
              {unchecked > 0 && (
                <li>
                  <strong>{checking && next ? t('setup.products.checkingPages') : t('setup.products.checkPages', { count: unchecked })}</strong>{' '}
                  {checking && next ? (
                    <span role="status">{t('setup.products.checkProgress', { done: Object.keys(checks).length, total: readiness.pages.length })}</span>
                  ) : next ? (
                    <button type="button" className="button" onClick={() => setChecking(true)}>{t('setup.products.checkPagesAction')}</button>
                  ) : (
                    <span className="description">{t('setup.products.checkLimit')}</span>
                  )}
                  <br /><span className="description">{t('setup.products.checkPagesHint')}</span>
                </li>
              )}
              {noSize.length > 0 && (
                <li>
                  <strong>{t('setup.products.addSizes', { count: noSize.length })}</strong>
                  <ProductNames products={noSize} />
                  <p>
                    <button type="button" className="button" onClick={() => setReading(true)}>{t('setup.products.findInText')}</button>{' '}
                    <span className="description">{t('setup.products.findInTextHint')}</span>
                  </p>
                  <SizeFix productIds={noSize.map((p) => p.id)} unit={unit} onSaved={() => setChecks((prev) => {
                    const kept = { ...prev }
                    for (const p of noSize) delete kept[p.id]
                    return kept
                  })} />
                </li>
              )}
              {readiness.noImage > 0 && (
                <li>
                  <strong>{t('setup.products.addImages', { count: readiness.noImage })}</strong>
                  <ProductNames products={readiness.noImageProducts ?? []} total={readiness.noImage} />
                  <span className="description">{t('setup.products.addImagesHint')}</span>
                </li>
              )}
            </ul>
          </div>
        </section>
      )}
      {checking && next && (
        <PreviewFrame key={next.id} url={previewUrl(next.url, nonce)} productUrl={next.url} title={next.name} hidden onResult={(result) => recordCheck(next.id, result)} />
      )}

      <details>
        <summary>{t('setup.products.howChecked')}</summary>
        <p>{t('setup.products.howCheckedBody', { known: readiness.ready, pages: pageReady.length, unchecked })}</p>
      </details>
      {readiness.excluded > 0 && (
        <details>
          <summary>{t('setup.products.excluded', { count: readiness.excluded })}</summary>
          <p>{t('setup.products.excludedBody')}</p>
        </details>
      )}

      {reading && (
        <ReadSizesDialog
          unit={unit}
          products={noSizeProducts}
          onClose={() => setReading(false)}
          onApplied={() => setChecks((prev) => {
            const kept = { ...prev }
            for (const p of noSize) delete kept[p.id]
            return kept
          })}
        />
      )}

      <Footer
        onNext={onNext}
        nextLabel={choose && exact ? t('setup.products.next', { count: chosenCount }) : t('setup.continue')}
        nextDisabled={(choose && exact && chosenCount === 0) || (draft.mode === 'targeted' && validateTargets(draft.targetCategories, draft.targetTags) !== null)}
      />
    </>
  )
}

/** The ready products, 20 to a page, with a box each. */
function ProductPicker({ draft, pageReady, onChange }: { draft: Draft; pageReady: number[]; onChange: (draft: Draft) => void }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [rows, setRows] = useState<ProductRow[]>([])
  const [pages, setPages] = useState(1)

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      getProducts({ page, perPage: 20, search: query, status: '' })
        .then((res) => {
          if (cancelled) return
          setPages(res.pages)
          setRows(res.items.filter((row) => row.postStatus === 'publish' && row.image !== 'none' && row.enabled !== 'no'
            && (row.size.source !== 'page' || pageReady.includes(row.id))))
        })
        .catch(() => !cancelled && setRows([]))
    }, 300)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [query, page, pageReady])

  function ticked(row: ProductRow) {
    if (draft.untickedIds.includes(row.id)) return false
    return draft.allReady || draft.productIds.includes(row.id) || row.enabled === 'yes'
  }

  function toggle(row: ProductRow, on: boolean) {
    const productIds = on ? [...new Set([...draft.productIds, row.id])] : draft.productIds.filter((id) => id !== row.id)
    const untickedIds = on
      ? draft.untickedIds.filter((id) => id !== row.id)
      : (row.enabled === 'yes' || draft.allReady) ? [...new Set([...draft.untickedIds, row.id])] : draft.untickedIds
    onChange({ ...draft, productIds, untickedIds })
  }

  return (
    <div className="seeonwall-setup__picker">
      <input type="search" className="regular-text" aria-label={t('setup.products.search')} placeholder={t('setup.products.search')} value={query} onChange={(e) => { setQuery(e.target.value); setPage(1) }} />
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <label>
              <input type="checkbox" checked={ticked(row)} onChange={(e) => toggle(row, e.target.checked)} />{' '}
              {row.thumb && <img src={row.thumb} alt="" width={32} height={32} />} {row.name}
            </label>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <p>
          <button type="button" className="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('setup.previous')}</button>{' '}
          {t('setup.pageOf', { page, pages })}{' '}
          <button type="button" className="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('setup.nextPage')}</button>
        </p>
      )}
    </div>
  )
}

/** Up to five product names, each a link to the product's editor, and how many more. */
function ProductNames({ products, total = products.length }: { products: SetupProduct[]; total?: number }) {
  const { t } = useTranslation()
  const shown = products.slice(0, 5)
  return (
    <p className="description">
      {shown.map((p, i) => (
        <span key={p.id}>{i > 0 && ', '}<a href={p.editUrl} target="_blank" rel="noopener noreferrer">{p.name}</a></span>
      ))}
      {total > shown.length && <> {t('setup.products.andMore', { count: total - shown.length })}</>}
    </p>
  )
}

// ── Step 2: Which photo shows the print ──

type PhotoKind = NonNullable<SetupState['photos']>

/**
 * The gallery rule (ADR 335) goes into the draft with the look, and is published with it.
 * Auto setup saves at once, as the product fixes of step 1 do: it writes product data.
 */
function StepPhotos({ settings, look, photos, unit, onChange, onBack, onNext }: {
  settings: ButtonSettings
  look: SetupLook
  photos: PhotoKind
  unit: ReturnType<typeof displayUnit>
  onChange: (look: SetupLook, photos: PhotoKind) => void
  onBack: () => void
  onNext: () => void
}) {
  const { t } = useTranslation()
  const rule = look.galleryImage ?? settings.galleryImage
  // A store that set a rule on the Rules tab, and has no answer yet, starts on that rule.
  const kind = photos || (rule === 'first' ? '' : 'gallery')
  const [preparing, setPreparing] = useState(false)
  // The answer says the product image is not the print, so position 1 contradicts it.
  const positionFirst = kind === 'gallery' && (rule === '1' || rule === 'first')
  // The draft answer of the mockup step can change it, so it is read with the look.
  const chooseOnly = (look.imageSource ?? settings.imageSource) === 'custom_field'

  function choose(next: PhotoKind) {
    // The two choices of the mockup answer (ADR 352) do not stay in the draft for another answer.
    const { imageSource: _source, autoSetup: _auto, ...rest } = look
    void _source
    void _auto
    // `gallery` starts at the second photo: the answer says the first one is not the print.
    onChange({ ...(next === 'mockup' ? look : rest), galleryImage: next === 'gallery' ? (rule === 'first' ? '2' : rule) : 'first' }, next)
  }
  const current = { ...settings, ...look }

  return (
    <>
      <p>{t('setup.photos.intro')}</p>
      {chooseOnly && <Notice kind="info"><p>{t('setup.photos.chooseOnly')}</p></Notice>}
      <fieldset className="seeonwall-setup__scope">
        <legend className="screen-reader-text">{t('setup.photos.title')}</legend>
        {(['clean', 'gallery', 'mockup'] as const).map((value) => (
          <div key={value}>
            <label>
              <input type="radio" name="seeonwall-photos" checked={kind === value} onChange={() => choose(value)} aria-describedby={`seeonwall-photos-${value}`} />{' '}
              {t(`setup.photos.${value}`)}
            </label>
            <p id={`seeonwall-photos-${value}`} className="description">{t(`setup.photos.${value}Hint`)}</p>
            {value === 'gallery' && kind === 'gallery' && (
              <div className="seeonwall-setup__gallery-rule">
                <label htmlFor="seeonwall-setup-gallery"><strong>{t('image.galleryLabel')}</strong></label><br />
                <GalleryRuleFields id="seeonwall-setup-gallery" value={rule} includeFirst={false} onChange={(galleryImage) => onChange({ ...look, galleryImage }, 'gallery')} />
                {positionFirst && <p className="seeonwall-setup__error" role="alert">{t('setup.photos.positionFirst')}</p>}
              </div>
            )}
            {value === 'mockup' && kind === 'mockup' && (
              <p>
                <button type="button" className="button" onClick={() => setPreparing(true)}>{t('products.prepare.action')}</button>{' '}
                <span className="description">{t('setup.photos.mockupLater')}</span>
              </p>
            )}
            {value === 'mockup' && kind === 'mockup' && (
              <div className="seeonwall-setup__gallery-rule">
                <p>
                  <label>
                    <input type="checkbox" checked={current.imageSource === 'custom_field'} aria-describedby="seeonwall-setup-image-source"
                      onChange={(e) => onChange({ ...look, imageSource: e.target.checked ? 'custom_field' : 'first_image' }, 'mockup')} />{' '}
                    {t('image.optionCustomField')}
                  </label>
                </p>
                <p id="seeonwall-setup-image-source" className="description">{t('image.customFieldHint')}</p>
                <p>
                  <label>
                    <input type="checkbox" checked={current.autoSetup} aria-describedby="seeonwall-setup-auto-setup"
                      onChange={(e) => onChange({ ...look, autoSetup: e.target.checked }, 'mockup')} />{' '}
                    {t('visibility.autoSetup')}
                  </label>
                </p>
                <p id="seeonwall-setup-auto-setup" className="description">{t('visibility.autoSetupHint')}</p>
              </div>
            )}
          </div>
        ))}
      </fieldset>
      {preparing && <CataloguePrepDialog target={{ all: true }} unit={unit} onClose={() => setPreparing(false)} onApplied={() => {}} />}
      <Footer onBack={onBack} onNext={onNext} nextLabel={t('setup.continue')} nextDisabled={kind === '' || !isGalleryRule(rule) || positionFirst} />
    </>
  )
}

// ── Step 3: Make the button fit your store ──

function StepLook({ sample, settings, look, onChange, onBack, onNext }: {
  sample: SetupProduct
  settings: ButtonSettings
  look: SetupLook
  onChange: (look: SetupLook) => void
  onBack: () => void
  onNext: () => void
}) {
  const { t } = useTranslation()
  const current = { ...settings, ...look }

  function set(change: SetupLook) {
    onChange({ ...look, ...change })
  }

  return (
    <div className="seeonwall-setup__look">
      <div className="seeonwall-setup__controls">
        <fieldset>
          <legend>{t('button.style')}</legend>
          <label><input type="radio" name="seeonwall-style" checked={current.buttonStyle === 'match'} onChange={() => set({ buttonStyle: 'match' })} /> {t('button.styleMatch')}</label><br />
          <label><input type="radio" name="seeonwall-style" checked={current.buttonStyle === 'brand'} onChange={() => set({ buttonStyle: 'brand' })} /> {t('button.styleBrand')}</label>
          {current.buttonStyle === 'match' && (
            <p><label><input type="checkbox" checked={current.matchColors} onChange={(e) => set({ matchColors: e.target.checked })} /> {t('button.matchColors')}</label></p>
          )}
        </fieldset>
        {/* Every place the Button tab offers, so the shortcode is a choice here too. */}
        <div className="seeonwall-setup__position">
          <label htmlFor="seeonwall-setup-position"><strong>{t('button.position')}</strong></label>
          <select id="seeonwall-setup-position" value={current.position} onChange={(e) => set({ position: e.target.value as ButtonPosition })}>
            {POSITION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.value === 'after_add_to_cart' ? t('setup.look.positionRecommended') : t(option.labelKey)}
              </option>
            ))}
          </select>
          <p className="description">
            <Trans i18nKey={current.position === 'manual' ? 'button.positionManualHint' : 'button.positionHint'} components={{ code: <code /> }} />
          </p>
        </div>
        <details>
          <summary>{t('setup.look.more')}</summary>
          <fieldset>
            <legend>{t('button.shape')}</legend>
            {BUTTON_VARIANT_OPTIONS.map((option) => (
              <span key={option.value}>
                <label><input type="radio" name="seeonwall-shape" checked={current.buttonVariant === option.value} onChange={() => set({ buttonVariant: option.value })} /> {t(option.labelKey)}</label><br />
              </span>
            ))}
          </fieldset>
          <p className="description">{t('setup.look.moreOnButtonTab')}</p>
        </details>
      </div>
      <ProductPagePreview sample={sample} look={current} />
      <Footer onBack={onBack} onNext={onNext} nextLabel={t('setup.continue')} />
    </div>
  )
}

// ── Step 4: Choose the opt-in features ──

/**
 * Gallery walls, 3D and AR, 3D rooms and order analytics. Each setting saves at once through its own
 * route, as on the Settings and Analytics tabs: these settings are not part of the draft.
 */
function StepFeatures({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const { t } = useTranslation()
  const gallery = useRemoteToggle(getGalleryWalls, saveGalleryWalls, t('orders.saveError'))
  const ar = useRemoteToggle(getArMode, saveArMode, t('orders.saveError'))
  const rooms3d = useRemoteToggle(getRooms3d, saveRooms3d, t('orders.saveError'))
  const orders = useRemoteToggle(getOrderAnalytics, saveOrderAnalytics, t('orders.saveError'))
  const saving = gallery.saving || ar.saving || rooms3d.saving || orders.saving

  return (
    <>
      <p>{t('setup.features.intro')}</p>
      {(gallery.loadFailed || ar.loadFailed || rooms3d.loadFailed || orders.loadFailed) && (
        <LoadFailed
          message={[
            gallery.loadFailed && t('errors.loadGalleryWalls'),
            ar.loadFailed && t('errors.loadArMode'),
            rooms3d.loadFailed && t('errors.loadRooms3d'),
            orders.loadFailed && t('errors.loadOrderAnalytics'),
          ].filter(Boolean).join(' ')}
          // Only the one that failed: a retry clears the value of the toggle it reloads.
          onRetry={() => {
            if (gallery.loadFailed) gallery.retry()
            if (ar.loadFailed) ar.retry()
            if (rooms3d.loadFailed) rooms3d.retry()
            if (orders.loadFailed) orders.retry()
          }}
        />
      )}

      <div className="seeonwall-features">
        <Card title={t('gallery.title')} on={gallery.value?.enabled}>
          <p className="description">{t('setup.features.galleryBody')}</p>
          {gallery.value && (
            <GalleryWallsField value={gallery.value} disabled={saving} onChange={(change) => void gallery.toggle(change)} />
          )}
          <p className="description">{t('gallery.delay')}</p>
          {gallery.error && <p className="description" role="alert">{gallery.error}</p>}
        </Card>

        {gallery.value && catalogueKnown(gallery.value) && (
          <Card title={t('gallery.catalogueTitle')} on={gallery.value.catalogue}>
            <CatalogueField value={gallery.value} disabled={saving} onChange={(change) => void gallery.toggle(change)} />
          </Card>
        )}

        <Card title={t('ar.title')} on={!!ar.value && ar.value.mode !== '2d'}>
          <p className="description">{t('ar.help')}</p>
          {ar.value && (
            <ArModeField value={ar.value} disabled={saving} error={ar.error} onChange={(mode) => void ar.toggle(mode)} />
          )}
        </Card>

        <Card title={t('rooms3d.title')} on={rooms3d.value?.enabled}>
          <p className="description">{t('rooms3d.help')}</p>
          {rooms3d.value && (
            <Rooms3dField value={rooms3d.value} disabled={saving} error={rooms3d.error} onChange={(enabled) => void rooms3d.toggle(enabled)} />
          )}
        </Card>

        <Card title={t('orders.title')} on={orders.value?.enabled} wide>
          <p className="description">{t('orders.help')}</p>
          <p className="description">{t('orders.data')}</p>
          <p className="description">{t('orders.consent')}</p>
          <p>
            <label>
              <input
                type="checkbox"
                checked={orders.value?.enabled ?? false}
                disabled={orders.value === null || saving}
                onChange={(e) => void orders.toggle(e.target.checked)}
              />{' '}
              {t('orders.toggle')}
            </label>
          </p>
          {orders.error && <p className="description" role="alert">{orders.error}</p>}
        </Card>
      </div>

      <Footer onBack={onBack} onNext={onNext} nextLabel={t('setup.continue')} nextDisabled={saving} backDisabled={saving} />
    </>
  )
}

// ── Step 5: Review and publish ──

function StepPublish({ draft, readiness, checks, settings, liveStore, productsUrl, onBack, onFinished }: {
  draft: Draft
  readiness: SetupReadiness
  checks: Record<number, PreviewResult>
  settings: ButtonSettings
  liveStore: boolean
  productsUrl?: string
  onBack: () => void
  onFinished?: () => void
}) {
  const { t } = useTranslation()
  const [dry, setDry] = useState<SetupDryRun | null>(null)
  const [progress, setProgress] = useState<{ scanned: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A run can be in progress from an earlier mount of this step. This mount then only follows it.
  const [joined, setJoined] = useState(() => currentPublish() !== null)
  const [publishing, setPublishing] = useState(joined)
  const [done, setDone] = useState(false)
  const alive = useRef(true)
  // Under chosen products and under categories or tags, the dry run gives the exact count.
  const counted = draft.mode !== 'all_with_dimensions'
  const current = { ...settings, ...draft.look }

  useEffect(() => {
    alive.current = true
    const run = currentPublish()
    if (run) void follow(run)
    return () => { alive.current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function follow(run: Promise<void>) {
    try {
      await run
      if (!alive.current) return
      setDone(true)
      onFinished?.()
    } catch {
      if (!alive.current) return
      setError(t('setup.publish.failed'))
      // After a failed run, this step is an ordinary one again: the dry run gives Publish back.
      setJoined(false)
    } finally {
      if (alive.current) setPublishing(false)
    }
  }

  useEffect(() => {
    // A joined run publishes the draft of the earlier mount, and its finish resets the draft. A
    // save here would write the old draft back.
    if (joined) return
    // One flag for each run, as in SetupWizard: a dry run for an older draft must not land.
    let live = true
    void (async () => {
      try {
        // The draft is saved first: the dry run reads the saved draft.
        await afterPublish(() => saveSetup(draft))
        const result = await untilIndexed(() => finishSetup(true), (scanned, total) => setProgress({ scanned, total }), () => live)
        if (live && result) setDry(result)
      } catch {
        if (live) setError(t('setup.publish.dryRunFailed'))
      }
    })()
    return () => { live = false }
  }, [draft, joined, t])

  async function publish() {
    if (!dry) return
    if (dry.lose > 0 && !window.confirm(t('setup.publish.confirmLose', { count: dry.lose }))) return
    setError(null)
    setPublishing(true)
    // The first call can wait for the product index, as the dry run does. The run continues
    // when this step unmounts.
    await follow(runPublish(async () => (await untilIndexed(() => finishSetup(false), () => {}, () => true))?.done === true))
  }

  // A joined run has no dry run, so it has no count and no product link.
  if (done && (dry || joined)) {
    return (
      <>
        <Notice kind="success">
          <p>{counted && dry ? t('setup.publish.doneChosen', { count: dry.liveAfter }) : t('setup.publish.doneAutomatic')}</p>
        </Notice>
        <p>
          {dry?.viewUrl ? (
            <>
              <a className="button button-primary" href={dry.viewUrl} target="_blank" rel="noopener noreferrer">{t('setup.publish.view')}</a>{' '}
              {productsUrl && <a className="button" href={productsUrl}>{t('setup.manageProducts')}</a>}
            </>
          ) : (
            productsUrl && <a className="button button-primary" href={productsUrl}>{t('setup.manageProducts')}</a>
          )}
        </p>
      </>
    )
  }

  if (!dry) {
    return (
      <>
        {error ? <ErrorNotice>{error}</ErrorNotice> : (
          <p role="status">{joined && publishing ? t('setup.publish.publishing') : progress && progress.total > 0 ? t('setup.checkingProducts', progress) : t('common.loading')}</p>
        )}
        <Footer onBack={onBack} onNext={() => {}} nextLabel={t('setup.publish.publish')} nextDisabled backDisabled={publishing} />
      </>
    )
  }

  const position = POSITION_OPTIONS.find((p) => p.value === current.position)
  const primary = liveStore
    ? t('setup.publish.apply')
    : counted ? t('setup.publish.publishCount', { count: dry.liveAfter }) : t('setup.publish.publishAutomatic')

  return (
    <>
      <ul className="seeonwall-setup__recap">
        {liveStore ? (
          <li>
            {[dry.gain > 0 && t('setup.publish.gain', { count: dry.gain }), dry.lose > 0 && t('setup.publish.lose', { count: dry.lose })].filter(Boolean).join(' · ') || t('setup.publish.noChange')}
            {dry.loseSample.length > 0 && <><br /><span className="description">{t('setup.publish.loseSample', { names: dry.loseSample.join(', ') })}</span></>}
          </li>
        ) : counted ? (
          <li>{t('setup.publish.willShow', { count: dry.liveAfter })}</li>
        ) : (
          <li>
            {t('setup.publish.verified', { count: readiness.ready + Object.values(checks).filter((c) => c.kind === 'resolved').length })}
            {readiness.pageSized - Object.keys(checks).length > 0 && <>{' '}{t('setup.publish.unchecked', { count: readiness.pageSized - Object.keys(checks).length })}</>}
            {Object.values(checks).some((c) => c.kind === 'missing') && <>{' '}{t('setup.publish.noSize', { count: Object.values(checks).filter((c) => c.kind === 'missing').length })}</>}
          </li>
        )}
        <li>{position ? t('setup.publish.position', { position: t(position.labelKey) }) : t('setup.publish.positionKept')}</li>
        <li>{t(current.buttonStyle === 'match' ? 'setup.publish.styleMatch' : 'setup.publish.styleBrand')}</li>
        {current.imageSource !== 'custom_field' && <li>{t('setup.publish.photo', { rule: galleryRuleLabel(t, current.galleryImage) })}</li>}
      </ul>
      {error && <ErrorNotice>{error}</ErrorNotice>}
      {publishing && <p role="status">{t('setup.publish.publishing')}</p>}
      {/* Back saves the draft, and the save waits for the run. Disabled, so the step does not seem stuck. */}
      <Footer onBack={onBack} onNext={publish} nextLabel={primary} nextDisabled={publishing} backDisabled={publishing} />
    </>
  )
}
