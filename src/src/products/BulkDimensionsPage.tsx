import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, bulkProductDimensions, bulkProductPreview, getDimensionPresets, saveDimensionPresets } from '../api'
import type { BulkAction, DimensionBulkOperation, DimensionBulkResponse, DimensionFilter, DimensionPreset, DimensionSize, PreviewBulkResponse, PreviewBulkState, ProductRow, ProductVerdictKey } from '../types'
import { displayUnit, formatSize, normalizeSizes, splitsTheList, toStoreLength } from '../product/format'
import { parseSizeEntry } from '../product/sizeParser'
import { useProductList, useProductsSummary, VERDICTS } from './useProducts'
import { CataloguePrepDialog } from './CataloguePrepDialog'

const PER_PAGE = 20
const MAX_SELECTED = 100

/** The wall-preview states, and the action that sets each. '' hands the product back to the store. */
const PREVIEW_STATE: Record<string, PreviewBulkState> = { preview_on: 'yes', preview_off: 'no', preview_follow: '' }

/** One row of either dry run: the two kinds report the same shape with different values. */
type ReviewRow = DimensionBulkResponse['results'][number] | PreviewBulkResponse['results'][number]

function isPreviewAction(action: BulkAction): boolean {
  return action in PREVIEW_STATE
}

interface Props {
  dimensionUnit: string
}

function number(value: number) {
  return String(Number(value.toFixed(2)))
}

/**
 * One editor row while it is being typed (ADR 094).
 *
 * A whole entry rather than a width and a height, the same shape the product tab and the
 * stored list use: `a4` is one token and cannot be split across two boxes.
 */
interface DraftSize {
  entry: string
}

interface PresetDraft {
  id: string
  name: string
  sizes: DraftSize[]
}

/**
 * A typed row as the stored list holds it, or null.
 *
 * A bare pair means the store's unit, exactly as the field says. An entry that declares its
 * own — `12x16in`, `a4` — means that wherever the store is set. Either way the numbers are
 * carried in the store's unit and the merchant's own spelling rides along, so a preset that
 * says A4 applies A4 rather than the centimetres it works out to (ADR 094).
 */
function draftSize(draft: DraftSize, unit: ReturnType<typeof displayUnit>): DimensionSize | null {
  if (splitsTheList(draft.entry)) return null
  const parsed = parseSizeEntry(draft.entry, unit)
  if (!parsed) return null
  return {
    w: toStoreLength(parsed.widthCm, unit),
    h: toStoreLength(parsed.heightCm, unit),
    written: draft.entry.trim().toLowerCase().replace(/\s+/g, ''),
  }
}

/** The parseable rows of a draft, canonicalised the way the saved list holds them. */
function draftSizes(sizes: DraftSize[], unit: ReturnType<typeof displayUnit>): DimensionSize[] {
  return normalizeSizes(sizes.map((size) => draftSize(size, unit)).filter((size): size is DimensionSize => size !== null))
}

/** Sizes already in the store's unit, as the saved list and the presets hold them. */
function sizeText(sizes: DimensionSize[], unit: ReturnType<typeof displayUnit>) {
  if (!sizes.length) return '—'
  return sizes.map((size) => size.label || `${number(size.w)} × ${number(size.h)} ${unit}`).join(', ')
}

/** Sizes in centimetres, as the resolved storefront size is. */
function cmSizeText(sizes: DimensionSize[], unit: ReturnType<typeof displayUnit>) {
  if (!sizes.length) return '—'
  return sizes.map((size) => size.label || formatSize(size.w, size.h, unit)).join(', ')
}

export function BulkDimensionsPage({ dimensionUnit }: Props) {
  const { t } = useTranslation()
  const unit = displayUnit(dimensionUnit)
  const { summary, error: summaryError, complete, refresh: refreshSummary } = useProductsSummary()
  const [presets, setPresets] = useState<DimensionPreset[]>([])
  const [presetError, setPresetError] = useState<string | null>(null)
  const [selectedPresetId, setSelectedPresetId] = useState('')
  const [editing, setEditing] = useState<PresetDraft | null>(null)
  const [candidateSource, setCandidateSource] = useState<string | null>(null)
  const [presetSaving, setPresetSaving] = useState(false)

  const [search, setSearch] = useState('')
  const [searchDraft, setSearchDraft] = useState('')
  const [status, setStatus] = useState<ProductVerdictKey | ''>('')
  const [dimensionFilter, setDimensionFilter] = useState<DimensionFilter>('all')
  // One entry, the same grammar as everywhere else: the backend resolves whatever is typed
  // into the numbers its index is keyed on, so `a4` finds the products that stored the name
  // and the ones that stored its centimetres alike.
  const [dimensionQuery, setDimensionQuery] = useState('')
  // The dimension filter needs a complete pair to mean anything, so it is committed by its own
  // button rather than by each keystroke.
  const [applied, setApplied] = useState<{ filter: DimensionFilter; dimension: string }>({ filter: 'all', dimension: '' })
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [operation, setOperation] = useState<BulkAction>('add')
  const [review, setReview] = useState<{ payload: string; data: DimensionBulkResponse | PreviewBulkResponse } | null>(null)
  const [bulkError, setBulkError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState<string | null>(null)

  const selectedPreset = presets.find((preset) => preset.id === selectedPresetId) ?? null
  const needsPreset = operation === 'add' || operation === 'replace'
  const [prepareIds, setPrepareIds] = useState<{ productIds: number[] } | null>(null)
  const { rows, total, pages, loading: listLoading, error: listError, reload } = useProductList({
    page,
    perPage: PER_PAGE,
    search,
    status,
    dimensionFilter: applied.filter,
    dimension: applied.dimension,
    failedKey: 'products.loadFailed',
  })

  useEffect(() => {
    let cancelled = false
    getDimensionPresets().then((response) => {
      if (!cancelled) {
        setPresets(response.items)
        setSelectedPresetId(response.items[0]?.id ?? '')
      }
    }).catch(() => !cancelled && setPresetError(t('products.bulk.presetsLoadFailed')))
    return () => { cancelled = true }
  }, [t])

  const currentRows = listLoading ? [] : rows ?? []
  const hiddenSelected = selected.size - currentRows.filter((row) => selected.has(row.id)).length
  const allOnPage = currentRows.length > 0 && currentRows.every((row) => selected.has(row.id))
  const atCap = selected.size >= MAX_SELECTED

  function resetPage() {
    setPage(1)
  }

  function toggle(id: number) {
    setSelected((old) => {
      const next = new Set(old)
      if (next.has(id)) next.delete(id)
      else if (next.size < MAX_SELECTED) next.add(id)
      return next
    })
  }

  function togglePage() {
    setSelected((old) => {
      const next = new Set(old)
      currentRows.forEach((row) => {
        if (allOnPage) next.delete(row.id)
        else if (next.size < MAX_SELECTED) next.add(row.id)
      })
      return next
    })
  }

  function selectedSizes() {
    if (operation === 'remove' || isPreviewAction(operation)) return []
    return selectedPreset?.sizes ?? []
  }

  // A review is only honest about the payload it was computed from, so it is shown against that
  // payload rather than dropped by each input. Nothing a merchant can change leaves a stale
  // before/after on screen, and nothing unreviewed can be applied.
  const payload = JSON.stringify({ ids: [...selected].sort(), operation, sizes: selectedSizes() })
  const current = review?.payload === payload ? review.data : null

  // A review row's before and after. A dimension run reports lists of sizes; a preview run
  // reports the switch's three states, which read as words rather than measurements.
  function stateText(value: DimensionSize[] | PreviewBulkState): string {
    if (Array.isArray(value)) return sizeText(value, unit)
    return t(value === 'yes' ? 'products.preview.always' : value === 'no' ? 'products.preview.never' : 'products.preview.follow')
  }

  // The review lists the changes first. The rest is counted and folded away.
  const reviewChanged = current?.results.filter((item) => item.outcome === 'changed') ?? []
  const reviewRest = current?.results.filter((item) => item.outcome !== 'changed') ?? []
  const reviewItem = (item: ReviewRow) => (
    <li key={item.id}>
      <strong>{item.name}</strong>: {stateText(item.current)} → {stateText(item.result)}{' '}
      <span>{t(`products.bulk.outcome.${item.outcome}`)}</span>
    </li>
  )

  // The preview is the server's own dry run, so the outcomes the merchant confirms are
  // computed by the code that will do the work.
  async function makeReview() {
    setBusy(true)
    setBulkError(null)
    try {
      setReview({
        payload,
        data: isPreviewAction(operation)
          ? await bulkProductPreview([...selected], PREVIEW_STATE[operation], true)
          : await bulkProductDimensions([...selected], operation as DimensionBulkOperation, selectedSizes(), true),
      })
    } catch (error) {
      setReview(null)
      setBulkError(error instanceof ApiError && error.message ? error.message : t('products.bulk.applyFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function applyReview() {
    if (!current?.results.length) return
    if ((operation === 'replace' || operation === 'remove') && !window.confirm(t('products.bulk.confirmDestructive'))) return
    setBusy(true)
    setBulkError(null)
    try {
      const response = isPreviewAction(operation)
        ? await bulkProductPreview([...selected], PREVIEW_STATE[operation])
        : await bulkProductDimensions([...selected], operation as DimensionBulkOperation, selectedSizes())
      setSuccess(t('products.bulk.applied', { changed: response.changed, unchanged: response.unchanged, skipped: response.skipped }))
      setSelected(new Set())
      setReview(null)
      refreshSummary()
      reload()
    } catch (error) {
      setBulkError(error instanceof ApiError && error.message ? error.message : t('products.bulk.applyFailed'))
    } finally {
      setBusy(false)
    }
  }

  // The editor opens under step 2, and the button that opens it sits in the bar pinned to the
  // bottom of the window, so the editor is often off-screen. Each opening scrolls to step 2.
  const step2Ref = useRef<HTMLHeadingElement>(null)
  const [editorOpenings, setEditorOpenings] = useState(0)
  useEffect(() => {
    if (editorOpenings > 0) step2Ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [editorOpenings])

  function openEditor(preset?: DimensionPreset, row?: ProductRow) {
    const candidate = row?.presetCandidate
    const sizes = preset?.sizes ?? candidate?.sizes ?? [{ w: 30, h: 40 }]
    setEditing({
      id: preset?.id ?? '',
      name: preset?.name ?? row?.name ?? '',
      sizes: sizes.map((size) => ({ entry: size.written ?? `${number(size.w)}x${number(size.h)}` })),
    })
    setCandidateSource(candidate?.source ?? null)
    setPresetError(null)
    setEditorOpenings((count) => count + 1)
  }

  async function savePreset(event: React.FormEvent) {
    event.preventDefault()
    if (!editing || !editing.name.trim() || !editing.sizes.length || editing.sizes.length > 20) return
    // Refused when *any* row is unreadable, not only when all of them are. Dropping the one
    // bad row and reporting success stores a preset the merchant did not write.
    const usable = editing.sizes.filter((size) => size.entry.trim() !== '')
    const sizes = draftSizes(usable, unit)
    if (!usable.length || sizes.length !== usable.length) {
      setPresetError(t('products.bulk.presetSizeUnreadable'))
      return
    }
    setPresetSaving(true)
    setPresetError(null)
    try {
      const name = editing.name.trim()
      const next = [...presets.filter((preset) => preset.id !== editing.id), { id: editing.id, name, sizes }]
      const response = await saveDimensionPresets(next)
      setPresets(response.items)
      setSelectedPresetId(response.items.find((preset) => preset.name === name)?.id ?? response.items[0]?.id ?? '')
      setEditing(null)
    } catch (error) {
      setPresetError(error instanceof ApiError && error.message ? error.message : t('products.bulk.presetSaveFailed'))
    } finally {
      setPresetSaving(false)
    }
  }

  async function deletePreset() {
    if (!selectedPreset || !window.confirm(t('products.bulk.confirmDelete', { name: selectedPreset.name }))) return
    setPresetSaving(true)
    try {
      const response = await saveDimensionPresets(presets.filter((preset) => preset.id !== selectedPreset.id))
      setPresets(response.items)
      setSelectedPresetId(response.items[0]?.id ?? '')
    } catch { setPresetError(t('products.bulk.presetSaveFailed')) }
    finally { setPresetSaving(false) }
  }

  return (
    <div className="seeonwall-bulk-dimensions">
      <h2>{t('products.bulk.heading')}</h2>
      <p className="description">{t('products.bulk.intro')}</p>
      {summary && !complete && <p role="status" className="seeonwall-products__progress"><span className="spinner is-active" aria-hidden="true" />{t('products.checking', { scanned: summary.scanned, total: summary.total })}</p>}
      {summaryError && <div className="notice notice-warning inline"><p>{t('products.summaryFailed')} <button type="button" className="button-link" onClick={refreshSummary}>{t('common.retry')}</button></p></div>}

      <h3>{t('products.bulk.step1')}</h3>
      {/* The limit is stated, not only enforced. A checkbox that does not tick needs a reason. */}
      <p className="description">{t('products.bulk.maxHint', { max: MAX_SELECTED })}</p>

      <div className="seeonwall-bulk-dimensions__filters">
        <form className="seeonwall-products__search" onSubmit={(event) => { event.preventDefault(); setSearch(searchDraft.trim()); resetPage() }} role="search">
          <label htmlFor="seeonwall-bulk-search">{t('products.searchLabel')}</label>
          <input id="seeonwall-bulk-search" type="search" value={searchDraft} placeholder={t('products.searchPlaceholder')} onChange={(event) => setSearchDraft(event.target.value)} />
          <button type="submit" className="button">{t('products.searchButton')}</button>
        </form>
        <label>{t('products.filterLabel')} <select value={status} disabled={!complete} onChange={(event) => { setStatus(event.target.value as ProductVerdictKey | ''); resetPage() }}><option value="">{t('products.filterAll')}</option>{VERDICTS.map((key) => <option key={key} value={key}>{t(`products.verdict.${key}`)}</option>)}</select></label>
        <label>{t('products.bulk.dimensionFilter')} <select value={dimensionFilter} disabled={!complete} onChange={(event) => { setDimensionFilter(event.target.value as DimensionFilter); setApplied({ filter: 'all', dimension: '' }); resetPage() }}><option value="all">{t('products.filterAll')}</option><option value="has">{t('products.bulk.dimensionPresent')}</option><option value="missing">{t('products.bulk.dimensionMissing')}</option></select></label>
        {dimensionFilter !== 'all' && <span className="seeonwall-bulk-dimensions__pair"><label>{t('products.bulk.dimensionQuery')} <input type="text" value={dimensionQuery} placeholder={t('product.sizes.entryPlaceholder')} onChange={(event) => setDimensionQuery(event.target.value)} /></label><button type="button" className="button" disabled={!dimensionQuery.trim()} onClick={() => { setApplied({ filter: dimensionFilter, dimension: dimensionQuery.trim() }); resetPage() }}>{t('products.bulk.applyFilter')}</button></span>}
        <button type="button" className="button-link" onClick={() => { setSearch(''); setSearchDraft(''); setStatus(''); setDimensionFilter('all'); setDimensionQuery(''); setApplied({ filter: 'all', dimension: '' }); setPage(1) }}>{t('products.bulk.resetFilters')}</button>
      </div>

      {hiddenSelected > 0 && <p className="notice notice-warning inline"><span>{t('products.bulk.hiddenSelection', { count: hiddenSelected })}</span></p>}
      {atCap && <p className="notice notice-warning inline"><span>{t('products.bulk.atCap', { max: MAX_SELECTED })}</span></p>}

      <table className="wp-list-table widefat fixed striped seeonwall-products__table seeonwall-bulk-dimensions__table"><thead><tr><td className="manage-column check-column"><input type="checkbox" aria-label={t('products.bulk.selectPage')} checked={allOnPage} disabled={atCap && !allOnPage} onChange={togglePage} /></td><th scope="col" className="column-primary">{t('products.colProduct')}</th><th scope="col">{t('products.bulk.savedDimensions')}</th><th scope="col">{t('products.bulk.effectiveDimensions')}</th><th scope="col">{t('products.bulk.sourceLabel')}</th><th scope="col">{t('products.bulk.previewLabel')}</th></tr></thead><tbody aria-busy={listLoading}>{listError && <tr><td colSpan={6}><span role="alert">{listError} <button type="button" className="button-link" onClick={reload}>{t('common.retry')}</button></span></td></tr>}{listLoading && !listError && <tr><td colSpan={6}>{t('common.loading')}</td></tr>}{!listLoading && currentRows.length === 0 && <tr><td colSpan={6}>{t('products.emptyFiltered')}</td></tr>}{currentRows.map((row) => <BulkRow key={row.id} row={row} unit={unit} selected={selected.has(row.id)} disabled={atCap && !selected.has(row.id)} onToggle={() => toggle(row.id)} onCreatePreset={() => openEditor(undefined, row)} />)}</tbody></table>
      <div className="tablenav bottom"><div className="tablenav-pages"><span className="displaying-num">{t('products.count', { count: total })}</span>{pages > 1 && <span className="pagination-links"><button type="button" className="button" disabled={page <= 1 || listLoading} onClick={() => setPage((current) => current - 1)} aria-label={t('products.prevPage')}>‹</button><span className="paging-input"> {t('products.pageOf', { page, pages })} </span><button type="button" className="button" disabled={page >= pages || listLoading} onClick={() => setPage((current) => current + 1)} aria-label={t('products.nextPage')}>›</button></span>}</div></div>

      <h3 ref={step2Ref}>{t('products.bulk.step2')}</h3>

      {editing && <PresetEditor preset={editing} unit={unit} saving={presetSaving} error={presetError} source={candidateSource} onChange={setEditing} onCancel={() => { setEditing(null); setPresetError(null); setCandidateSource(null) }} onSave={savePreset} />}
      {presetError && !editing && <div className="notice notice-error inline"><p role="alert">{presetError}</p></div>}

      {/* WordPress's own bulk bar is a select and one button, which is what a merchant already
          knows. The three operations were buttons that only set a mode and left a bare word
          beside them announcing which — they read as three things to click, and the one in
          force was told apart by an outline. A select says what it will do and shows it. */}
      <div className={`seeonwall-bulk-dimensions__actions${selected.size ? ' is-pinned' : ''}`}>
        <span>{t('products.bulk.selected', { count: selected.size })}</span>
        <label htmlFor="seeonwall-bulk-operation">{t('products.bulk.operationLabel')}</label>
        <select id="seeonwall-bulk-operation" value={operation} onChange={(event) => setOperation(event.target.value as BulkAction)}>
          <optgroup label={t('products.bulk.groupDimensions')}>
            <option value="add">{t('products.bulk.add')}</option>
            <option value="replace">{t('products.bulk.replace')}</option>
            <option value="remove">{t('products.bulk.remove')}</option>
          </optgroup>
          <optgroup label={t('products.bulk.groupPreview')}>
            <option value="preview_on">{t('products.bulk.previewOn')}</option>
            <option value="preview_off">{t('products.bulk.previewOff')}</option>
            <option value="preview_follow">{t('products.bulk.previewFollow')}</option>
          </optgroup>
          <optgroup label={t('products.bulk.groupArtwork')}>
            <option value="prepare">{t('products.prepare.action')}</option>
          </optgroup>
        </select>
        {/* Only Add and Replace spend a preset, so the group goes for everything else rather
            than sitting there disabled beside an action that never reads it. */}
        {needsPreset && (
          <span className="seeonwall-bulk-dimensions__presets">
            <label htmlFor="seeonwall-dimension-preset">{t('products.bulk.preset')}</label>
            <select id="seeonwall-dimension-preset" value={selectedPresetId} onChange={(event) => setSelectedPresetId(event.target.value)} disabled={!presets.length || presetSaving}>{presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select>
            <button type="button" className="button" onClick={() => openEditor()}>{t('products.bulk.newPreset')}</button>
            <button type="button" className="button-link" disabled={!selectedPreset || presetSaving} onClick={() => openEditor(selectedPreset ?? undefined)}>{t('products.bulk.editPreset')}</button>
            <button type="button" className="button-link" disabled={!selectedPreset || presetSaving} onClick={deletePreset}>{t('products.bulk.deletePreset')}</button>
          </span>
        )}
        <button type="button" className="button button-primary" disabled={busy || !selected.size || (needsPreset && !selectedPreset) || !complete} onClick={operation === 'prepare' ? () => setPrepareIds({ productIds: [...selected] }) : makeReview}>{t('products.bulk.review')}</button>
        {selected.size > 0 && <button type="button" className="button-link" onClick={() => setSelected(new Set())}>{t('products.bulk.clearSelection')}</button>}
        {/* Why the button is dim, rather than leaving the merchant to guess which of the three
            things it wants. */}
        {needsPreset && !presets.length && <span className="description">{t('products.bulk.noPresets')}</span>}
        {!selected.size && !!(presets.length || !needsPreset) && <span className="description">{t('products.bulk.needSelection')}</span>}
        {selected.size > 0 && needsPreset && !!presets.length && !selectedPreset && <span className="description">{t('products.bulk.needPreset')}</span>}
      </div>
      {prepareIds && <CataloguePrepDialog target={prepareIds} unit={unit} onClose={() => setPrepareIds(null)} onApplied={() => { refreshSummary(); reload() }} />}
      {success && <div className="notice notice-success inline"><p>{success}</p></div>}
      {bulkError && <div className="notice notice-error inline"><p role="alert">{bulkError}</p></div>}

      {current && (
        <section className="seeonwall-bulk-dimensions__review" aria-labelledby="seeonwall-bulk-review-heading">
          <h3 id="seeonwall-bulk-review-heading">{t('products.bulk.step3')}</h3>
          <p>{t('products.bulk.reviewCounts', { changed: current.changed, unchanged: current.unchanged, skipped: current.skipped })}</p>
          {/* Many "Unchanged" rows hide the few changes. The list shows the changes. The rest
              is behind a fold that shows its count. */}
          <ul>{reviewChanged.map(reviewItem)}</ul>
          {reviewRest.length > 0 && (
            <details className="seeonwall-bulk-dimensions__rest">
              <summary>{t('products.bulk.reviewRest', { count: reviewRest.length })}</summary>
              <ul>{reviewRest.map(reviewItem)}</ul>
            </details>
          )}
          <button type="button" className="button button-primary" disabled={busy || !reviewChanged.length} onClick={applyReview}>{busy ? t('common.saving') : t('products.bulk.apply')}</button>
        </section>
      )}
    </div>
  )
}

function BulkRow({ row, unit, selected, disabled, onToggle, onCreatePreset }: { row: ProductRow; unit: ReturnType<typeof displayUnit>; selected: boolean; disabled: boolean; onToggle: () => void; onCreatePreset: () => void }) {
  const { t } = useTranslation()
  const declared = row.declaredSizes ?? []
  const effective = row.size.sizes.length ? row.size.sizes : row.size.widthCm && row.size.heightCm ? [{ w: row.size.widthCm, h: row.size.heightCm }] : []
  // `column-primary`, `data-colname` and `.toggle-row` are what wp-admin's list tables use to
  // stack on small screens; the core stylesheet and common.js do the rest.
  return <tr><th scope="row" className="check-column"><input type="checkbox" aria-label={t('products.bulk.selectProduct', { name: row.name })} checked={selected} disabled={disabled} onChange={onToggle} /></th><td className="column-primary" data-colname={t('products.colProduct')}><span className="seeonwall-products__thumb" aria-hidden="true">{row.thumb ? <img src={row.thumb} alt="" /> : <span className="seeonwall-products__thumb-empty" />}</span><strong><a href={row.editUrl}>{row.name}</a></strong><div className="row-actions"><a href={row.editUrl}>{t('products.rowEdit')}</a>{row.presetCandidate && <><span> | </span><button type="button" className="button-link" onClick={onCreatePreset}>{t('products.createPreset')}</button></>}</div><button type="button" className="toggle-row"><span className="screen-reader-text">{t('products.bulk.showDetails')}</span></button></td><td data-colname={t('products.bulk.savedDimensions')}>{sizeText(declared, unit)}</td><td data-colname={t('products.bulk.effectiveDimensions')}>{cmSizeText(effective, unit)}</td><td data-colname={t('products.bulk.sourceLabel')}>{t(`products.bulk.source.${row.size.source}`)}</td><td data-colname={t('products.bulk.previewLabel')}>{t(row.enabled === 'yes' ? 'products.preview.always' : row.enabled === 'no' ? 'products.preview.never' : 'products.preview.follow')}</td></tr>
}

function PresetEditor({ preset, unit, saving, error, source, onChange, onCancel, onSave }: { preset: PresetDraft; unit: ReturnType<typeof displayUnit>; saving: boolean; error: string | null; source: string | null; onChange: (preset: PresetDraft) => void; onCancel: () => void; onSave: (event: React.FormEvent) => void }) {
  const { t } = useTranslation()
  return <form className="seeonwall-bulk-dimensions__editor" onSubmit={onSave}><h3>{t('products.bulk.editorHeading')}</h3><label>{t('products.bulk.presetName')} <input required maxLength={100} value={preset.name} onChange={(event) => onChange({ ...preset, name: event.target.value })} /></label>{source && <p className="description">{t('products.bulk.candidateSource', { source: t(`products.bulk.source.${source}`) })}</p>}<p className="description">{t('products.bulk.normalizedPreview', { sizes: sizeText(draftSizes(preset.sizes, unit), unit) })}</p><p className="description">{t('products.bulk.sizeHelp', { unit })}</p>{error && <p role="alert" className="notice notice-error inline">{error}</p>}<div>{preset.sizes.map((size, index) => <div className="seeonwall-bulk-dimensions__size-row" key={index}><label>{t('products.bulk.sizeEntry', { n: index + 1 })} <input required type="text" value={size.entry} onChange={(event) => { const sizes = [...preset.sizes]; sizes[index] = { entry: event.target.value }; onChange({ ...preset, sizes }) }} /></label>{draftSize(size, unit) ? <span className="seeonwall-bulk-dimensions__size-resolved">{sizeText([draftSize(size, unit)!], unit)}</span> : <span role="alert" className="seeonwall-bulk-dimensions__size-error">{t(splitsTheList(size.entry) ? 'product.sizes.invalidComma' : 'products.bulk.sizeUnreadable')}</span>}<button type="button" className="button-link" disabled={preset.sizes.length === 1} onClick={() => onChange({ ...preset, sizes: preset.sizes.filter((_, item) => item !== index) })}>{t('products.bulk.removeDimension')}</button></div>)}</div><button type="button" className="button" disabled={preset.sizes.length >= 20} onClick={() => onChange({ ...preset, sizes: [...preset.sizes, { entry: 'in' === unit ? '12x16' : '30x40' }] })}>{t('products.bulk.addDimension')}</button><p><button type="submit" className="button button-primary" disabled={saving}>{saving ? t('common.saving') : t('common.save')}</button>{' '}<button type="button" className="button" onClick={onCancel}>{t('common.cancel')}</button></p></form>
}
