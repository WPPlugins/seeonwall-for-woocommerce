import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { bulkProductDimensions, bulkProductFrames, bulkProductPreview, bulkProductPrint, getDimensionPresets, errorText, getFrameNames, saveDimensionPresets } from '../api'
import type { BulkAction, DimensionBulkOperation, DimensionBulkResponse, DimensionFilter, DimensionPreset, DimensionSize, FrameBulkResponse, FrameBulkState, PreviewBulkResponse, PreviewBulkState, PrintBulkResponse, PrintBulkState, ProductRow, ProductVerdictKey } from '../types'
import { FrameOptionsEditor } from '../product/FrameOptionsEditor'
import { frameLabel, parseFrameOptions } from '../product/frameOptions'
import type { FramePreset } from '../product/types'
import { displayUnit, formatSize, normalizeSizes, splitsTheList, toStoreLength, unbroken } from '../product/format'
import { matValueInvalid } from '../product/productMat'
import { parseSizeEntry } from '../product/sizeParser'
import { choiceOf, draftSizeCm, printDepthInvalid, printDepthText, sizeKey } from '../product/status'
import { PrintEdgeField } from '../PrintEdgeField'
import { useProductList, useProductsSummary, VERDICTS } from './useProducts'
import { CataloguePrepDialog } from './CataloguePrepDialog'
import { PosterThumb } from './PosterThumb'
import { ReadSizesDialog } from './ReadSizesDialog'
import { ErrorNotice, Notice, PaginationLinks } from '../ui'

const PER_PAGE = 20
const MAX_SELECTED = 100

/** The wall-preview states, and the action that sets each. '' hands the product back to the store. */
const PREVIEW_STATE: Record<string, PreviewBulkState> = { preview_on: 'yes', preview_off: 'no', preview_follow: '' }

/** One row of either dry run: the two kinds report the same shape with different values. */
type ReviewRow = DimensionBulkResponse['results'][number] | PreviewBulkResponse['results'][number] | FrameBulkResponse['results'][number] | PrintBulkResponse['results'][number]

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
  /** The mat for this size, in the store's unit (ADR 310). Empty for no mat. */
  mat: string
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
    // The label of the merchant stays as typed (ADR 284), as the product panel writes it.
    written: sizeKey(draft.entry),
    // As typed: the plugin turns a decimal comma into a point (sanitize_mat_value).
    ...(draft.mat.trim() ? { mat: draft.mat.trim() } : {}),
  }
}

/**
 * Whether the mat of a row cannot be used for its size. A row that is not a size has no mat to
 * check. The size is read in the store's unit, as the plugin checks it, and as the product tab does.
 */
function draftMatInvalid(draft: DraftSize, storeUnit: string): boolean {
  const size = draftSizeCm(draft, storeUnit)
  return !!size && matValueInvalid(size, draft.mat, storeUnit)
}

/** The parseable rows of a draft, canonicalised the way the saved list holds them. */
function draftSizes(sizes: DraftSize[], unit: ReturnType<typeof displayUnit>): DimensionSize[] {
  return normalizeSizes(sizes.map((size) => draftSize(size, unit)).filter((size): size is DimensionSize => size !== null))
}

/** Sizes already in the store's unit, as the saved list and the presets hold them. */
function sizeText(sizes: DimensionSize[], unit: ReturnType<typeof displayUnit>) {
  if (!sizes.length) return '—'
  return unbroken(sizes.map((size) => withLabel(size.label, `${number(size.w)} × ${number(size.h)} ${unit}`)).join(', '))
}

/** Sizes in centimetres, as the resolved storefront size is. */
function cmSizeText(sizes: DimensionSize[], unit: ReturnType<typeof displayUnit>) {
  if (!sizes.length) return '—'
  return unbroken(sizes.map((size) => withLabel(size.label, formatSize(size.w, size.h, unit))).join(', '))
}

/** A label never replaces the true size (ADR 284): "Large · 50 × 70 cm". */
function withLabel(label: string | undefined, dims: string): string {
  return label ? `${label} · ${dims}` : dims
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
  const [review, setReview] = useState<{ payload: string; data: DimensionBulkResponse | PreviewBulkResponse | FrameBulkResponse | PrintBulkResponse } | null>(null)
  // The frames to write (ADR 282). The names are null until the plugin has read the catalogue.
  const [frames, setFrames] = useState<FrameBulkState>({ options: '', fit: '' })
  const [frameNames, setFrameNames] = useState<FramePreset[] | null>(null)
  const [frameNamesUnread, setFrameNamesUnread] = useState(false)
  // The depth and the sides of the print to write (ADR 341 section 14). '' removes each one.
  const [print, setPrint] = useState<PrintBulkState>({ depth: '', edge: '' })
  const printDepth = printDepthText(print.depth)
  const depthInvalid = operation === 'print' && printDepthInvalid(print.depth, dimensionUnit)
  const [bulkError, setBulkError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState<string | null>(null)

  const selectedPreset = presets.find((preset) => preset.id === selectedPresetId) ?? null
  const needsPreset = operation === 'add' || operation === 'replace'
  const [prepareIds, setPrepareIds] = useState<{ productIds: number[] } | null>(null)
  const [readSizes, setReadSizes] = useState<Array<{ id: number; name: string; source: ProductRow['size']['source'] }> | null>(null)
  // The selection spans pages, so the rows it was made from are kept for the size reading.
  const seenRows = useRef(new Map<number, ProductRow>())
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
    if (operation !== 'frames' || frameNames !== null) return
    let cancelled = false
    // The plugin reads the catalogue in the background. Until then, a new choice of the action
    // asks again.
    getFrameNames().then((response) => {
      if (cancelled) return
      setFrameNamesUnread(!response.known)
      if (response.known) setFrameNames(response.presets)
    }).catch(() => !cancelled && setFrameNamesUnread(true))
    return () => { cancelled = true }
  }, [operation, frameNames])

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

  useEffect(() => { rows?.forEach((row) => seenRows.current.set(row.id, row)) }, [rows])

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
  const payload = JSON.stringify({ ids: [...selected].sort(), operation, sizes: selectedSizes(), frames: operation === 'frames' ? frames : null, print: operation === 'print' ? { ...print, depth: printDepth } : null })
  const current = review?.payload === payload ? review.data : null

  // A review row's before and after. A dimension run reports lists of sizes; a preview run
  // reports the switch's three states, which read as words rather than measurements.
  function stateText(value: DimensionSize[] | PreviewBulkState | FrameBulkState | PrintBulkState): string {
    if (Array.isArray(value)) return sizeText(value, unit)
    if (typeof value === 'object') return 'edge' in value ? printText(value) : framesText(value)
    return t(value === 'yes' ? 'products.preview.always' : value === 'no' ? 'products.preview.never' : 'products.preview.follow')
  }

  function framesText(value: FrameBulkState): string {
    if (value.options === '') return t('products.bulk.framesFollow')
    const names = parseFrameOptions(value.options).map((key) => key === null ? t('product.frame.optionsNone') : frameLabel(frameNames ?? [], key)).join(', ')
    return value.fit === 'yes' ? `${names} (${t('product.frame.sizeIncluded')})` : names
  }

  function printText(value: PrintBulkState): string {
    const depth = value.depth === '' ? t('products.bulk.paperPrint') : `${value.depth} ${dimensionUnit || 'cm'}`
    const choice = choiceOf(value.edge)
    const edge = choice === '' ? t('printEdge.shopDefault')
      : choice === 'colour' ? `${t('printEdge.colour')} ${value.edge}` : t(`printEdge.${choice}`)
    return `${depth}, ${edge}`
  }

  // The review lists the changes first. The rest is counted and folded away.
  const reviewChanged = current?.results.filter((item) => item.outcome === 'changed') ?? []
  const reviewRest = current?.results.filter((item) => item.outcome !== 'changed') ?? []
  const reviewItem = (item: ReviewRow) => (
    <li key={item.id}>
      <strong>{item.name}</strong>: {stateText(item.current)} → {stateText(item.result)}{' '}
      {'resultMat' in item && item.resultMat !== item.currentMat && (
        <>· {t('products.bulk.matChange', { from: item.currentMat || '—', to: item.resultMat || '—' })}{' '}</>
      )}
      <span>{t(`products.bulk.outcome.${item.outcome}`)}</span>
      {'reason' in item && item.reason === 'mat_too_long' && <> · {t('products.bulk.matTooLong')}</>}
      {'reason' in item && item.reason === 'mat_unusable' && <> · {t('products.bulk.matUnusable')}</>}
      {'reason' in item && item.reason === 'mat_invalid' && <> · {t('products.bulk.matInvalidList')}</>}
    </li>
  )

  // The preview is the server's own dry run, so the outcomes the merchant confirms are
  // computed by the code that will do the work.
  async function makeReview() {
    setBusy(true)
    setBulkError(null)
    setSuccess(null)
    try {
      setReview({
        payload,
        data: operation === 'frames'
          ? await bulkProductFrames([...selected], frames.options, frames.fit, true)
          : operation === 'print'
            ? await bulkProductPrint([...selected], printDepth, print.edge, true)
            : isPreviewAction(operation)
              ? await bulkProductPreview([...selected], PREVIEW_STATE[operation], { dryRun: true })
              : await bulkProductDimensions([...selected], operation as DimensionBulkOperation, selectedSizes(), true),
      })
    } catch (error) {
      setReview(null)
      setBulkError(errorText(error, t('products.bulk.applyFailed')))
    } finally {
      setBusy(false)
    }
  }

  async function applyReview() {
    if (!current?.results.length) return
    if ((operation === 'replace' || operation === 'remove') && !window.confirm(t('products.bulk.confirmDestructive'))) return
    setBusy(true)
    setBulkError(null)
    setSuccess(null)
    try {
      const response = operation === 'frames'
        ? await bulkProductFrames([...selected], frames.options, frames.fit)
        : operation === 'print'
          ? await bulkProductPrint([...selected], printDepth, print.edge)
          : isPreviewAction(operation)
            ? await bulkProductPreview([...selected], PREVIEW_STATE[operation])
            : await bulkProductDimensions([...selected], operation as DimensionBulkOperation, selectedSizes())
      setSuccess(t('products.bulk.applied', { changed: response.changed, unchanged: response.unchanged, skipped: response.skipped }))
      setSelected(new Set())
      setReview(null)
      refreshSummary()
      reload()
    } catch (error) {
      setBulkError(errorText(error, t('products.bulk.applyFailed')))
    } finally {
      setBusy(false)
    }
  }

  function openReadSizes() {
    setReadSizes([...selected].flatMap((id) => {
      const row = seenRows.current.get(id)
      return row ? [{ id, name: row.name, source: row.size.source }] : []
    }))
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
      sizes: sizes.map((size) => ({ entry: size.written ?? `${number(size.w)}x${number(size.h)}`, mat: size.mat ?? '' })),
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
    const read = usable.filter((size) => draftSize(size, unit) !== null)
    if (!usable.length || read.length !== usable.length) {
      setPresetError(t('products.bulk.presetSizeUnreadable'))
      return
    }
    // Two rows of one size, also two spellings of it (a4 and 21x29.7): the set keeps one row,
    // so the merchant must choose which, and which mat.
    const sizes = draftSizes(usable, unit)
    if (sizes.length !== usable.length) {
      setPresetError(t('products.bulk.presetSizeDuplicate'))
      return
    }
    if (usable.some((size) => draftMatInvalid(size, dimensionUnit))) {
      setPresetError(t('products.bulk.matInvalid'))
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
      setPresetError(errorText(error, t('products.bulk.presetSaveFailed')))
    } finally {
      setPresetSaving(false)
    }
  }

  const newPresetButton = useRef<HTMLButtonElement>(null)

  async function deletePreset() {
    if (!selectedPreset || !window.confirm(t('products.bulk.confirmDelete', { name: selectedPreset.name }))) return
    setPresetSaving(true)
    try {
      const response = await saveDimensionPresets(presets.filter((preset) => preset.id !== selectedPreset.id))
      setPresets(response.items)
      setSelectedPresetId(response.items[0]?.id ?? '')
      // The last set gone takes the Delete link with it. Focus goes to New set, not to the page top.
      if (!response.items.length) newPresetButton.current?.focus()
    } catch { setPresetError(t('products.bulk.presetSaveFailed')) }
    finally { setPresetSaving(false) }
  }

  return (
    <div className="seeonwall-bulk-dimensions">
      <h2>{t('products.bulk.heading')}</h2>
      <p className="description">{t('products.bulk.intro')}</p>
      {summary && !complete && <p role="status" className="seeonwall-products__progress"><span className="spinner is-active" aria-hidden="true" />{t('products.checking', { scanned: summary.scanned, total: summary.total })}</p>}
      {summaryError && <Notice kind="warning"><p>{t('products.summaryFailed')} <button type="button" className="button-link" onClick={refreshSummary}>{t('common.retry')}</button></p></Notice>}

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

      {hiddenSelected > 0 && <Notice kind="warning"><p>{t('products.bulk.hiddenSelection', { count: hiddenSelected })}</p></Notice>}
      {atCap && <Notice kind="warning"><p>{t('products.bulk.atCap', { max: MAX_SELECTED })}</p></Notice>}

      <table className="wp-list-table widefat fixed striped seeonwall-products__table seeonwall-bulk-dimensions__table"><thead><tr><td className="manage-column check-column"><input type="checkbox" aria-label={t('products.bulk.selectPage')} checked={allOnPage} disabled={atCap && !allOnPage} onChange={togglePage} /></td><th scope="col" className="column-primary">{t('products.colProduct')}</th><th scope="col">{t('products.bulk.savedDimensions')}</th><th scope="col">{t('products.bulk.effectiveDimensions')}</th><th scope="col">{t('products.bulk.sourceLabel')}</th><th scope="col">{t('products.bulk.previewLabel')}</th></tr></thead><tbody aria-busy={listLoading}>{listError && <tr><td colSpan={6}><span role="alert">{listError} <button type="button" className="button-link" onClick={reload}>{t('common.retry')}</button></span></td></tr>}{listLoading && !listError && <tr><td colSpan={6}>{t('common.loading')}</td></tr>}{!listLoading && currentRows.length === 0 && <tr><td colSpan={6}>{t('products.emptyFiltered')}</td></tr>}{currentRows.map((row) => <BulkRow key={row.id} row={row} unit={unit} selected={selected.has(row.id)} disabled={atCap && !selected.has(row.id)} onToggle={() => toggle(row.id)} onCreatePreset={() => openEditor(undefined, row)} />)}</tbody></table>
      <div className="tablenav bottom">
        <div className="tablenav-pages">
          <span className="displaying-num">{t('products.count', { count: total })}</span>
          <PaginationLinks page={page} pages={pages} busy={listLoading} onPage={setPage} />
        </div>
      </div>

      <h3 ref={step2Ref}>{t('products.bulk.step2')}</h3>

      {editing && <PresetEditor preset={editing} unit={unit} storeUnit={dimensionUnit} saving={presetSaving} error={presetError} source={candidateSource} onChange={setEditing} onCancel={() => { setEditing(null); setPresetError(null); setCandidateSource(null) }} onSave={savePreset} />}
      {presetError && !editing && <ErrorNotice>{presetError}</ErrorNotice>}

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
            <option value="read_sizes">{t('products.readSizes.action')}</option>
            <option value="print">{t('products.bulk.print')}</option>
          </optgroup>
          <optgroup label={t('products.bulk.groupPreview')}>
            <option value="preview_on">{t('products.bulk.previewOn')}</option>
            <option value="preview_off">{t('products.bulk.previewOff')}</option>
            <option value="preview_follow">{t('products.bulk.previewFollow')}</option>
          </optgroup>
          <optgroup label={t('products.bulk.groupArtwork')}>
            <option value="prepare">{t('products.prepare.action')}</option>
          </optgroup>
          <optgroup label={t('products.bulk.groupFrames')}>
            <option value="frames">{t('products.bulk.frames')}</option>
          </optgroup>
        </select>
        {/* Only Add and Replace spend a preset, so the group goes for everything else rather
            than sitting there disabled beside an action that never reads it. */}
        {needsPreset && (
          <span className="seeonwall-bulk-dimensions__presets">
            {/* With no set yet, New set is the only thing to do here. */}
            {presets.length > 0 && (
              <>
                <label htmlFor="seeonwall-dimension-preset">{t('products.bulk.preset')}</label>
                <select id="seeonwall-dimension-preset" value={selectedPresetId} onChange={(event) => setSelectedPresetId(event.target.value)} disabled={presetSaving}>{presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select>
              </>
            )}
            <button type="button" className="button" ref={newPresetButton} onClick={() => openEditor()}>{t('products.bulk.newPreset')}</button>
            {presets.length > 0 && (
              <>
                <button type="button" className="button-link" disabled={!selectedPreset || presetSaving} onClick={() => openEditor(selectedPreset ?? undefined)}>{t('products.bulk.editPreset')}</button>
                <button type="button" className="button-link" disabled={!selectedPreset || presetSaving} onClick={deletePreset}>{t('products.bulk.deletePreset')}</button>
              </>
            )}
          </span>
        )}
        <button type="button" className="button button-primary" disabled={busy || !selected.size || (needsPreset && !selectedPreset) || (operation === 'frames' && frameNames === null) || depthInvalid || !complete} onClick={operation === 'prepare' ? () => setPrepareIds({ productIds: [...selected] }) : operation === 'read_sizes' ? openReadSizes : makeReview}>{t('products.bulk.review')}</button>
        {selected.size > 0 && <button type="button" className="button-link" onClick={() => setSelected(new Set())}>{t('products.bulk.clearSelection')}</button>}
        {/* Why the button is dim, rather than leaving the merchant to guess which of the three
            things it wants. */}
        {needsPreset && !presets.length && <span className="description">{t('products.bulk.noPresets')}</span>}
        {!selected.size && !!(presets.length || !needsPreset) && <span className="description">{t('products.bulk.needSelection')}</span>}
        {selected.size > 0 && needsPreset && !!presets.length && !selectedPreset && <span className="description">{t('products.bulk.needPreset')}</span>}
      </div>
      {operation === 'frames' && (
        <section className="seeonwall-bulk-dimensions__frames" aria-label={t('products.bulk.frames')}>
          {frameNames === null
            ? <p className="description" role="status">{t(frameNamesUnread ? 'products.bulk.framesUnread' : 'products.bulk.framesLoading')}</p>
            : <>
              {frameNames.length === 0 && <p className="description">{t('products.bulk.framesEmpty')}</p>}
              <FrameOptionsEditor catalogue={frameNames} value={frames.options} fit={frames.fit} onChange={(options, fit) => setFrames({ options, fit })} />
            </>}
        </section>
      )}
      {operation === 'print' && (
        <section aria-label={t('products.bulk.print')}>
          <p>
            <label htmlFor="seeonwall-bulk-print-depth">{t('product.print.depth')} ({dimensionUnit || 'cm'})</label>
            <br />
            <input
              id="seeonwall-bulk-print-depth"
              type="text"
              inputMode="decimal"
              className="small-text"
              value={print.depth}
              onChange={(event) => setPrint((old) => ({ ...old, depth: event.target.value }))}
              aria-invalid={depthInvalid || undefined}
              aria-describedby="seeonwall-bulk-print-depth-hint"
            />
            {depthInvalid && <span role="alert" className="seeonwall-bulk-dimensions__size-error"> {t('product.print.depthInvalid')}</span>}
          </p>
          <p className="description" id="seeonwall-bulk-print-depth-hint">{t('product.print.depthHelp')}</p>
          <p>
            <label htmlFor="seeonwall-bulk-print-edge">{t('product.print.edge')}</label>
            <br />
            <PrintEdgeField id="seeonwall-bulk-print-edge" value={print.edge} shopDefault live onChange={(edge) => setPrint((old) => ({ ...old, edge }))} />
          </p>
          <p className="description">{t('product.print.edgeHelp')}</p>
        </section>
      )}
      {readSizes && <ReadSizesDialog unit={unit} products={readSizes} onClose={() => setReadSizes(null)} onApplied={() => { refreshSummary(); reload() }} />}
      {prepareIds && <CataloguePrepDialog target={prepareIds} unit={unit} onClose={() => setPrepareIds(null)} onApplied={() => { refreshSummary(); reload() }} />}
      {success && <Notice kind="success"><p>{success}</p></Notice>}
      {bulkError && <ErrorNotice>{bulkError}</ErrorNotice>}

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
  return <tr><th scope="row" className="check-column"><input type="checkbox" aria-label={t('products.bulk.selectProduct', { name: row.name })} checked={selected} disabled={disabled} onChange={onToggle} /></th><td className="column-primary" data-colname={t('products.colProduct')}><PosterThumb row={row} /><strong><a href={row.editUrl}>{row.name}</a></strong><div className="row-actions"><a href={row.editUrl}>{t('products.rowEdit')}</a>{row.presetCandidate && <><span> | </span><button type="button" className="button-link" onClick={onCreatePreset}>{t('products.createPreset')}</button></>}</div><button type="button" className="toggle-row"><span className="screen-reader-text">{t('products.bulk.showDetails')}</span></button></td><td data-colname={t('products.bulk.savedDimensions')} className={declared.length ? undefined : 'seeonwall-products__default'}>{sizeText(declared, unit)}</td><td data-colname={t('products.bulk.effectiveDimensions')}>{cmSizeText(effective, unit)}</td><td data-colname={t('products.bulk.sourceLabel')}>{t(`products.bulk.source.${row.size.source}`)}</td><td data-colname={t('products.bulk.previewLabel')} className={row.enabled ? undefined : 'seeonwall-products__default'}>{t(row.enabled === 'yes' ? 'products.preview.always' : row.enabled === 'no' ? 'products.preview.never' : 'products.preview.follow')}</td></tr>
}

function PresetEditor({ preset, unit, storeUnit, saving, error, source, onChange, onCancel, onSave }: { preset: PresetDraft; unit: ReturnType<typeof displayUnit>; storeUnit: string; saving: boolean; error: string | null; source: string | null; onChange: (preset: PresetDraft) => void; onCancel: () => void; onSave: (event: React.FormEvent) => void }) {
  const { t } = useTranslation()
  const setSize = (index: number, patch: Partial<DraftSize>) => {
    const sizes = [...preset.sizes]
    sizes[index] = { ...sizes[index], ...patch }
    onChange({ ...preset, sizes })
  }
  return <form className="seeonwall-bulk-dimensions__editor" onSubmit={onSave}><h3>{t('products.bulk.editorHeading')}</h3><label>{t('products.bulk.presetName')} <input required maxLength={100} value={preset.name} onChange={(event) => onChange({ ...preset, name: event.target.value })} /></label>{source && <p className="description">{t('products.bulk.candidateSource', { source: t(`products.bulk.source.${source}`) })}</p>}<p className="description">{t('products.bulk.normalizedPreview', { sizes: sizeText(draftSizes(preset.sizes, unit), unit) })}</p><p className="description">{t('products.bulk.sizeHelp', { unit })}</p><p className="description">{t('products.bulk.matHelp')}</p>{error && <ErrorNotice>{error}</ErrorNotice>}<div>{preset.sizes.map((size, index) => <div className="seeonwall-bulk-dimensions__size-row" key={index}><label>{t('products.bulk.sizeEntry', { n: index + 1 })} <input required type="text" value={size.entry} onChange={(event) => setSize(index, { entry: event.target.value })} /></label><label>{t('products.bulk.matEntry', { n: index + 1 })} <input type="text" value={size.mat} onChange={(event) => setSize(index, { mat: event.target.value })} /></label>{draftMatInvalid(size, storeUnit) && <span role="alert" className="seeonwall-bulk-dimensions__size-error">{t('product.mat.invalidValue')}</span>}{draftSize(size, unit) ? <span className="seeonwall-bulk-dimensions__size-resolved">{sizeText([draftSize(size, unit)!], unit)}</span> : <span role="alert" className="seeonwall-bulk-dimensions__size-error">{t(splitsTheList(size.entry) ? 'product.sizes.invalidComma' : 'products.bulk.sizeUnreadable')}</span>}<button type="button" className="button-link" disabled={preset.sizes.length === 1} onClick={() => onChange({ ...preset, sizes: preset.sizes.filter((_, item) => item !== index) })}>{t('products.bulk.removeDimension')}</button></div>)}</div><button type="button" className="button" disabled={preset.sizes.length >= 20} onClick={() => onChange({ ...preset, sizes: [...preset.sizes, { entry: 'in' === unit ? '12x16' : '30x40', mat: '' }] })}>{t('products.bulk.addDimension')}</button><p><button type="submit" className="button button-primary" disabled={saving}>{saving ? t('common.saving') : t('common.save')}</button>{' '}<button type="button" className="button" onClick={onCancel}>{t('common.cancel')}</button></p></form>
}
