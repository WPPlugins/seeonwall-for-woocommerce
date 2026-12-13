import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { Draft, DraftImage, DraftSize, OfferVerdict, PreviewState, ProductSize, SeeOnWallProductConfig } from './types'
import {
  declaredSizeCm,
  deriveStatus,
  draftSizeCm,
  effectiveImage,
  effectiveSize,
  initialDraft,
  isDirty,
  isValidDraftSize,
  matProblem,
  printDepthInvalid,
  printDepthText,
  serializeDraftSizes,
  type Check,
} from './status'
import { displayUnit, formatSize, formatSizeName, splitsTheList } from './format'
import { mediaAvailable, pickImage } from './media'
import { loadBitmap } from './imagePixels'
import { detectArtworkInset } from './shared/artworkDetect'
import { parsePosterInset, parsePosterPieces, serializePosterInset, type PosterInset } from './shared/posterInset'
import { defaultInset, sizeWarnings, toStorableInset } from './shared/insetGeometry'
import { InsetEditor } from './InsetEditor'
import { FrameOptionsEditor } from './FrameOptionsEditor'
import { frameLabel } from './frameOptions'
import { Notice } from '../ui'
import { PrintEdgeField } from '../PrintEdgeField'
import { useExternalLink } from '../useExternalLink'
import { MAT_COLORS, MAX_MAT_LENGTH } from './posterMat'
import {
  attachMats,
  fieldMatValue,
  inheritedMat,
  joinMat,
  listMatRows,
  matRowIndex,
  matValueInvalid,
  NO_MAT,
  setFieldMat,
  splitMat,
  unshownMatRows,
  type MatEditing,
} from './productMat'

interface ProductPanelProps {
  config: SeeOnWallProductConfig
  /** The server-rendered test button, to be moved into the status card. Null when none. */
  testMount: HTMLElement | null
  /** Draw only these sections: the quick edit on the Products tab. */
  only?: 'image' | 'sizes' | 'frame'
  /** Called with the draft after each change. */
  onDraft?: (draft: Draft) => void
}

type DetectNote = '' | 'detecting' | 'detected' | 'noBorder' | 'unavailable'

/** The mat colours the shopper's own mat editor offers, so the two read alike (ADR 250). */
const MAT_COLOR_PRESETS: { value: string; labelKey: string }[] = MAT_COLORS.map((value, i) => ({
  value,
  labelKey: ['colorWhite', 'colorOffWhite', 'colorCream', 'colorLightGrey', 'colorBlack'].map((k) => `product.mat.${k}`)[i],
}))

/** What "Follow store setting" means under each store mode. */
const FOLLOW_DETAILS: Record<SeeOnWallProductConfig['store']['attachmentMode'], string> = {
  all_with_dimensions: 'product.visibility.followAllDetail',
  custom_field: 'product.visibility.followOptInDetail',
  targeted: 'product.visibility.followTargetedDetail',
}

/** Longest side, in px, the detector reads. Enough for a border trim; cheap on a 4000px file. */
const DETECT_MAX_SIDE = 512

/** How long the size warnings wait for the typing to stop. */
const WARNING_DELAY_MS = 500

/**
 * The SeeOnWall tab (ADR 208).
 *
 * Owns the draft — the three per-product values as the merchant is editing them — and mirrors
 * every change into the plain form fields PHP printed underneath, so WooCommerce's own Update
 * button saves it. Everything on screen is derived from the draft and from the status the
 * server resolved for the saved product.
 */
export function ProductPanel({ config, testMount, only, onDraft }: ProductPanelProps) {
  const { t } = useTranslation()
  /**
   * The section a Products row sent the merchant here to use (ADR 208), or null.
   *
   * A row that says "Add a print size" links to `?seeonwall=size`. Without this, the link
   * opens the tab and the merchant must find the editor.
   */
  const [arrivedAt] = useState(() => new URLSearchParams(window.location.search).get('seeonwall'))

  const storeUnit = config.store.dimensionUnit
  const [initial] = useState(() => {
    const draft = initialDraft(config)
    // The row to type in is part of the initial state, not added by an effect. A merchant
    // sent here for a size arrives at an editor with a row.
    const sizes = arrivedAt === 'size' && draft.sizes.length === 0 ? [{ entry: '' }] : draft.sizes
    // The stored mats of the sizes of the list go onto their rows (ADR 250). draft.mat stays the
    // stored list until an edit, so a product opened and saved is not changed.
    const attached = attachMats(sizes, splitMat(config.meta.mat), storeUnit)
    return { draft: { ...draft, sizes: attached.sizes }, matEdit: attached.editing }
  })
  const [draft, setDraft] = useState<Draft>(initial.draft)
  const [urlDraft, setUrlDraft] = useState('')
  const [urlOpen, setUrlOpen] = useState(false)
  const [detectNote, setDetectNote] = useState<DetectNote>('')
  // Open while the merchant types a first list, which is still '' then.
  const [matOn, setMatOn] = useState(() => config.meta.mat !== '')

  const unit = displayUnit(config.store.dimensionUnit)
  const derived = useMemo(() => deriveStatus(config, draft), [config, draft])
  const dirty = isDirty(config, draft)
  const image = derived.image
  const declared = declaredSizeCm(config.status)
  const inset = parsePosterInset(draft.inset)
  // A set (ADR 297) has no editor yet. The panel keeps it and offers only to clear it.
  const pieces = inset ? null : parsePosterPieces(draft.inset)
  const depthInvalid = printDepthInvalid(draft.printDepth, storeUnit)

  // Mirror the draft into the form fields WooCommerce submits (ADR 208). The fields are
  // the contract; this component is one way of filling them in.
  useEffect(() => {
    setField(config.fields.enabled, draft.enabled)
    setField(config.fields.imageId, draft.image?.kind === 'library' ? String(draft.image.id) : '')
    setField(config.fields.imageUrl, draft.image?.kind === 'url' ? draft.image.url : '')
    setField(config.fields.inset, draft.inset)
    setField(config.fields.sizes, serializeDraftSizes(draft.sizes))
    setField(config.fields.mat, draft.mat)
    setField(config.fields.matColor, draft.mat ? draft.matColor : '')
    setField(config.fields.frameOptions, draft.frameOptions)
    setField(config.fields.frameFit, draft.frameFit)
    setField(config.fields.galleryWall, draft.galleryWall)
    setField(config.fields.ar, draft.ar)
    setField(config.fields.printDepth, printDepthText(draft.printDepth))
    setField(config.fields.printEdge, draft.printEdge)
    onDraft?.(draft)
  }, [config.fields, draft, onDraft])

  const setEnabled = (enabled: PreviewState) => setDraft((d) => ({ ...d, enabled }))

  // Which image a detection was started for, so a result that arrives after the merchant
  // swapped the image is dropped rather than stamped onto the new one — the rectangle is
  // only meaningful against the image it was measured on (ADR 092), and setImage() clears
  // the inset for exactly that reason. A ref, not state: the check runs after an await.
  const detectingFor = useRef<string | null>(null)

  // A different image invalidates the rectangle measured on the previous one (ADR 092).
  const setImage = (next: DraftImage | null) => {
    detectingFor.current = null
    setDraft((d) => {
      const same =
        (next === null && d.image === null) ||
        (next?.kind === 'library' && d.image?.kind === 'library' && next.id === d.image.id) ||
        (next?.kind === 'url' && d.image?.kind === 'url' && next.url === d.image.url)
      return same ? d : { ...d, image: next, inset: '' }
    })
    setDetectNote('')
  }

  const setInset = useCallback((next: PosterInset | null) => {
    setDraft((d) => ({ ...d, inset: next ? serializePosterInset(next) : '' }))
  }, [])

  const choose = async () => {
    const picked = await pickImage({ title: t('product.image.pickerTitle'), button: t('product.image.pickerButton') })
    if (picked) setImage(picked)
  }

  const pinGallery = () => {
    if (!config.gallery) return
    const { id, url, thumb, width, height, title } = config.gallery
    setImage({ kind: 'library', id, url, thumb, width, height, title })
  }

  const applyUrl = () => {
    const url = urlDraft.trim()
    if (!/^https?:\/\/\S+/i.test(url)) return
    setImage({ kind: 'url', url })
    setUrlOpen(false)
    setUrlDraft('')
  }

  const detect = async () => {
    if (!image?.declared) return
    const target = image.url
    detectingFor.current = target
    setDetectNote('detecting')
    const bitmap = await loadBitmap(target, DETECT_MAX_SIDE)
    if (detectingFor.current !== target) return
    detectingFor.current = null
    // Only for the image the detection was started on: the draft is read at this moment.
    const apply = (inset: PosterInset | null, note: DetectNote) => {
      setDraft((d) => {
        const current = d.image?.kind === 'url' || d.image?.kind === 'library' ? d.image.url : null
        if (current !== target) return d
        return { ...d, inset: inset ? serializePosterInset(inset) : '' }
      })
      setDetectNote(note)
    }
    if (!bitmap) {
      apply(defaultInset(), 'unavailable')
      return
    }
    const result = detectArtworkInset(bitmap)
    if (result.quality === 'detected') apply(result.inset, 'detected')
    else apply(defaultInset(), 'noBorder')
  }

  // The mat list, edited as a default width, a mat on each row of the sizes list, and a mat
  // beside each other size (ADR 250). Each edit writes the whole list again.
  const [matEdit, setMatEdit] = useState<MatEditing>(initial.matEdit)
  const setSizes = (sizes: DraftSize[]) => setDraft((d) => ({ ...d, sizes, mat: matOn ? joinMat(matEdit, sizes) : '' }))
  const editMat = (next: MatEditing) => {
    setMatEdit(next)
    setDraft((d) => ({ ...d, mat: joinMat(next, d.sizes) }))
  }
  // Off clears the list and the colour, which is what "no mat" is in the meta, so a product with
  // no mat is not changed by turning it on and off again. On starts white, as the visualizer does
  // without a colour.
  const toggleMat = (on: boolean) => {
    setMatOn(on)
    if (on) {
      setDraft((d) => ({ ...d, matColor: d.matColor || '#FFFFFF' }))
      return
    }
    setMatEdit(NO_MAT)
    setDraft((d) => ({ ...d, sizes: d.sizes.map(({ entry }) => ({ entry })), mat: '', matColor: '' }))
  }
  const sizesNow = effectiveSize(config, draft.sizes)
  // Only the sizes that are not rows of the list have a field of their own in matEdit.
  const fieldSizes = sizesNow.source === 'variations' ? sizesNow.sizes : []
  const matIssue = matOn ? matProblem(draft.mat, storeUnit, sizesNow.sizes) : null
  // The PHP save drops a list longer than this whole, so the typed list is measured too.
  const matTooLong = matIssue === 'tooLong' || draft.mat.length > MAX_MAT_LENGTH
  const unshown = unshownMatRows(matEdit.rows, storeUnit, fieldSizes)
  const dropUnshown = () => editMat({ ...matEdit, rows: matEdit.rows.filter((r) => !unshown.includes(r)) })
  const allMatRows = [...listMatRows(draft.sizes), ...matEdit.rows]
  const defaultProblem =
    matEdit.allSizes.trim() === ''
      ? null
      : matProblem(
          joinMat({ allSizes: matEdit.allSizes, rows: [] }, []),
          storeUnit,
          sizesNow.sizes.filter((s) => !matRowIndex(allMatRows, s, storeUnit)),
        )
  const matFields: MatFields | null = matOn
    ? {
        editing: matEdit,
        unit: storeUnit,
        fieldSizes,
        setRow: (index, value) =>
          setDraft((d) => {
            const sizes = d.sizes.map((row, i) => (i === index ? { ...row, mat: value } : row))
            return { ...d, sizes, mat: joinMat(matEdit, sizes) }
          }),
        setField: (size, value) => editMat({ ...matEdit, rows: setFieldMat(matEdit.rows, size, value, storeUnit, fieldSizes) }),
      }
    : null

  /**
   * Add a row to the sizes list and put the cursor in it.
   *
   * The checklist says a product has no size. The editor is several sections below. Focus on
   * the new row scrolls it into view and puts the merchant where the typing happens.
   */
  const focusSize = useRef<number | null>(null)
  useEffect(() => {
    if (focusSize.current === null) return
    document.getElementById(`sow-size-${focusSize.current}`)?.focus()
    focusSize.current = null
  })
  const addSize = () => {
    focusSize.current = draft.sizes.length
    setSizes([...draft.sizes, { entry: '' }])
  }

  /**
   * Put the cursor on that section's control once, on arrival. After that the merchant owns
   * the focus. The image picker gets focus and is not opened. A media modal that opens by
   * itself on page load is a surprise, and the row named the button.
   */
  useEffect(() => {
    if (arrivedAt === 'size') document.getElementById('sow-size-0')?.focus()
    else if (arrivedAt === 'image') document.getElementById('sow-image-choose')?.focus()
  }, [arrivedAt])

  const goToTab = (selector: string) => {
    const link = document.querySelector<HTMLAnchorElement>(selector)
    link?.click()
  }

  return (
    <div className="sow-panel">
      {!only && <>
      <StatusCard derived={derived} dirty={dirty} testMount={testMount} config={config} />

      <ul className="sow-checks" aria-label={t('product.checks.title')}>
        {derived.checks.map((check) => (
          <CheckRow
            key={check.id}
            check={check}
            config={config}
            draft={draft}
            unit={unit}
            onEnable={() => setEnabled('yes')}
            onAddSize={addSize}
            onChooseImage={mediaAvailable() ? choose : null}
          />
        ))}
      </ul>

      <section className="sow-section">
        <h4>{t('product.visibility.title')}</h4>
        <div className="sow-radios" role="radiogroup" aria-label={t('product.visibility.title')}>
          <RadioOption
            name="sow-visibility"
            value=""
            current={draft.enabled}
            onChange={setEnabled}
            label={t('product.visibility.follow')}
            detail={t(FOLLOW_DETAILS[config.store.attachmentMode])}
          />
          <RadioOption name="sow-visibility" value="yes" current={draft.enabled} onChange={setEnabled} label={t('product.visibility.always')} />
          <RadioOption name="sow-visibility" value="no" current={draft.enabled} onChange={setEnabled} label={t('product.visibility.never')} />
        </div>
        <p className="description">
          <a href={config.rulesUrl ?? config.settingsUrl}>{t('product.visibility.storeLink')}</a>
        </p>
      </section>
      </>}

      {(!only || only === 'sizes') && <>
      <section className="sow-section sow-mat">
        <h4>{t('product.mat.title')}</h4>
        <p>
          <label>
            <input type="checkbox" checked={matOn} onChange={(e) => toggleMat(e.target.checked)} aria-describedby="sow-mat-enable-hint" /> {t('product.mat.enable')}
          </label>
        </p>
        <p className="description" id="sow-mat-enable-hint">{t('product.mat.enableHelp')}</p>
        {matOn && (
          <>
            <p>
              <label htmlFor="sow-mat">{t('product.mat.defaultLabel', { unit: storeUnit || 'cm' })}</label>
              <br />
              <input
                id="sow-mat"
                type="text"
                className="small-text"
                value={matEdit.allSizes}
                onChange={(e) => editMat({ ...matEdit, allSizes: e.target.value })}
                aria-invalid={defaultProblem !== null || undefined}
                aria-describedby="sow-mat-hint"
              />
              {defaultProblem && (
                <span className="sow-warn"> {t(defaultProblem === 'unreadable' ? 'product.mat.invalidDefaultUnreadable' : 'product.mat.invalidDefault')}</span>
              )}
            </p>
            <p className="description" id="sow-mat-hint">{t('product.mat.defaultHelp')}</p>
            {(matIssue === 'noOpening' || matIssue === 'unreadable') && <p className="sow-warn">{t('product.mat.unusable')}</p>}
            {matTooLong && <p className="sow-warn">{t('product.mat.tooLong')}</p>}
            {unshown.length > 0 && (
              <p className="sow-warn">
                {t('product.mat.notShown', { list: unshown.map((r) => (r.size === '' ? r.value : `${r.size}:${r.value}`)).join(', ') })}{' '}
                <button type="button" className="button-link" onClick={dropUnshown}>{t('product.mat.dropUnknown')}</button>
              </p>
            )}
            <fieldset className="sow-mat-colors">
              <legend>{t('product.mat.colorLabel')}</legend>
              {MAT_COLOR_PRESETS.map(({ value, labelKey }) => (
                <button
                  key={value}
                  type="button"
                  className="sow-mat-swatch"
                  style={{ background: value }}
                  aria-pressed={draft.matColor.toUpperCase() === value}
                  aria-label={t(labelKey)}
                  title={t(labelKey)}
                  onClick={() => setDraft((d) => ({ ...d, matColor: value }))}
                />
              ))}
              <input
                type="color"
                value={draft.matColor || '#FFFFFF'}
                onChange={(e) => setDraft((d) => ({ ...d, matColor: e.target.value.toUpperCase() }))}
                aria-label={t('product.mat.colorCustom')}
                title={t('product.mat.colorCustom')}
              />
            </fieldset>
          </>
        )}
      </section>

      <section className="sow-section">
        <h4>{t('product.sizes.title')}</h4>
        <SizesSection config={config} sizes={draft.sizes} unit={unit} onChange={setSizes} mat={matFields} onGoToSizes={only || config.productType !== 'variable' ? null : () => goToTab('.variations_options a')} />
      </section>
      </>}

      {(!only || only === 'image') && <>
      <section className="sow-section">
        <h4>{t('product.image.title')}</h4>
        <p className="description">{t('product.image.intro')}</p>

        <div className="sow-image">
          <div className="sow-image__thumb" aria-hidden="true">
            {image ? <img src={thumbOf(draft.image, image.url)} alt="" /> : <span className="sow-image__empty" />}
          </div>
          <div className="sow-image__body">
            <p className="sow-image__state">
              {config.meta.imageMissing && draft.image === null && (
                <span className="sow-warn">{t('product.image.missing')} </span>
              )}
              {image?.source === 'library' && (
                <>
                  {t('product.image.usingLibrary')}
                  {titleOf(draft.image) && <> — <em>{titleOf(draft.image)}</em></>}
                </>
              )}
              {image?.source === 'url' && (
                <>
                  {t('product.image.usingUrl')} <code className="sow-image__url">{image.url}</code>
                </>
              )}
              {image?.source === 'gallery' && t('product.image.usingGallery')}
              {image === null && t(config.store.imageSource === 'custom_field' ? 'product.image.customFieldOnly' : 'product.image.usingGalleryNone')}
            </p>
            <p className="sow-actions">
              <button id="sow-image-choose" type="button" className="button" onClick={choose} disabled={!mediaAvailable()}>
                {image?.declared ? t('product.image.replace') : t('product.image.choose')}
              </button>
              {image?.source === 'gallery' && (
                <button type="button" className="button" onClick={pinGallery}>
                  {t('product.image.pinGallery')}
                </button>
              )}
              {!urlOpen && (
                <button type="button" className="button-link" onClick={() => setUrlOpen(true)}>
                  {t('product.image.useUrl')}
                </button>
              )}
              {image?.declared && (
                <button type="button" className="button-link" onClick={() => setImage(null)}>
                  {t(config.store.imageSource === 'custom_field' ? 'product.image.remove' : 'product.image.clear')}
                </button>
              )}
            </p>
            {image?.source === 'gallery' && <p className="description">{t('product.image.pinGalleryHint')}</p>}
            {!mediaAvailable() && <p className="description">{t('product.image.noMedia')}</p>}
            {urlOpen && (
              <p className="sow-urlform">
                <label className="screen-reader-text" htmlFor="sow-image-url">{t('product.image.urlLabel')}</label>
                <input
                  id="sow-image-url"
                  type="url"
                  className="regular-text"
                  placeholder={t('product.image.urlPlaceholder')}
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      applyUrl()
                    }
                  }}
                />
                <button type="button" className="button" onClick={applyUrl} disabled={!/^https?:\/\/\S+/i.test(urlDraft.trim())}>
                  {t('product.image.urlApply')}
                </button>
                <button type="button" className="button-link" onClick={() => { setUrlOpen(false); setUrlDraft('') }}>
                  {t('common.cancel')}
                </button>
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="sow-section">
        <h4>{t('product.inset.title')}</h4>
        <p className="description">{t('product.inset.intro')}</p>

        {!image?.declared && <p className="sow-muted">{t('product.inset.needsImage')}</p>}

        {image?.declared && pieces && (
          <p className="sow-actions">
            <span className="sow-muted">{t('product.inset.set', { count: pieces.length })}</span>
            <button type="button" className="button-link" onClick={() => { setInset(null); setDetectNote('') }}>
              {t('product.inset.clear')}
            </button>
          </p>
        )}

        {image?.declared && !inset && !pieces && (
          <p className="sow-actions">
            <span className="sow-muted">{t('product.inset.whole')}</span>
            <button type="button" className="button" onClick={detect} disabled={detectNote === 'detecting'}>
              {detectNote === 'detecting' ? t('product.inset.detecting') : t('product.inset.mark')}
            </button>
          </p>
        )}

        {image?.declared && inset && (
          <>
            {detectNote === 'detected' && <p className="description">{t('product.inset.detected')}</p>}
            {detectNote === 'noBorder' && <p className="description">{t('product.inset.noBorder')}</p>}
            {detectNote === 'unavailable' && <p className="description">{t('product.inset.unavailable')}</p>}
            <InsetEditor
              imageUrl={image.url}
              imageWidth={image.width}
              imageHeight={image.height}
              value={inset}
              onChange={(next) => setInset(toStorableInset(next) ?? next)}
              posterWidthCm={declared?.widthCm ?? null}
              posterHeightCm={declared?.heightCm ?? null}
              unit={unit}
            />
            <p className="sow-actions">
              <button type="button" className="button" onClick={detect} disabled={detectNote === 'detecting'}>
                {t('product.inset.detectAgain')}
              </button>
              <button type="button" className="button-link" onClick={() => { setInset(null); setDetectNote('') }}>
                {t('product.inset.clear')}
              </button>
            </p>
          </>
        )}
      </section>
      </>}

      {(!only || only === 'frame') && (
      <section className="sow-section">
        <h4>{t('product.frame.title')}</h4>
        <FrameSummary config={config} />
        {!only && (
          <FrameOptionsEditor
            catalogue={config.status.frame.catalogue}
            value={draft.frameOptions}
            fit={draft.frameFit}
            onChange={(frameOptions, frameFit) => setDraft((d) => ({ ...d, frameOptions, frameFit }))}
          />
        )}
      </section>
      )}

      {!only && <>

      <section className="sow-section sow-gallery-wall">
        <h4>{t('product.galleryWall.title')}</h4>
        <label>
          <input
            type="checkbox"
            checked={draft.galleryWall === 'off'}
            onChange={(e) => setDraft((d) => ({ ...d, galleryWall: e.target.checked ? 'off' : '' }))}
          />{' '}
          {t('product.galleryWall.alone')}
        </label>
        <p className="description">{t('product.galleryWall.help')}</p>
      </section>

      <section className="sow-section sow-ar">
        <h4>{t('product.ar.title')}</h4>
        <div className="sow-radios" role="radiogroup" aria-label={t('product.ar.title')}>
          {(['', 'on', 'off'] as const).map((value) => (
            <label key={value} className="sow-radio">
              <input
                type="radio"
                name="seeonwall-product-ar"
                checked={draft.ar === value}
                onChange={() => setDraft((d) => ({ ...d, ar: value }))}
              />{' '}
              {t(`product.ar.${value || 'default'}`)}
            </label>
          ))}
        </div>
        <p className="description">{t('product.ar.help')}</p>
        {/* The depth and the sides of the print (ADR 341 section 14). 3D and AR show them. */}
        <p>
          <label htmlFor="sow-print-depth">{t('product.print.depth')} ({storeUnit || 'cm'})</label>
          <br />
          <input
            id="sow-print-depth"
            type="text"
            inputMode="decimal"
            className="small-text"
            value={draft.printDepth}
            onChange={(e) => setDraft((d) => ({ ...d, printDepth: e.target.value }))}
            aria-invalid={depthInvalid || undefined}
            aria-describedby="sow-print-depth-hint"
          />
          {depthInvalid && <span className="sow-warn"> {t('product.print.depthInvalid')}</span>}
        </p>
        <p className="description" id="sow-print-depth-hint">{t('product.print.depthHelp')}</p>
        <p>
          <label htmlFor="sow-print-edge">{t('product.print.edge')}</label>
          <br />
          <PrintEdgeField
            id="sow-print-edge"
            value={draft.printEdge}
            shopDefault
            live
            onChange={(printEdge) => setDraft((d) => ({ ...d, printEdge }))}
          />
        </p>
        <p className="description">{t('product.print.edgeHelp')}</p>
      </section>

      <section className="sow-section">
        <h4>{t('product.offers.title')}</h4>
        <OffersSummary config={config} />
      </section>

      <p className="description sow-footer">{t('product.footer')}</p>
      </>}
    </div>
  )
}

function StatusCard({
  derived,
  dirty,
  testMount,
  config,
}: {
  derived: ReturnType<typeof deriveStatus>
  dirty: boolean
  testMount: HTMLElement | null
  config: SeeOnWallProductConfig
}) {
  const { t } = useTranslation()
  const live = derived.verdict === 'live'
  // Whether the saved product is live decides whether a test button exists at all; the
  // draft decides what the card says.
  const savedLive = config.status.verdict === 'live'

  /**
   * The card reads the draft, so it must say which side of Update it describes. The storefront
   * prints the saved product. A draft that changes the verdict gets its own title. "Live" for
   * an unsaved change is a false statement.
   */
  const state = !dirty || live === savedLive ? (live ? 'live' : 'blocked') : live ? 'willGoLive' : 'willHide'
  // Only the two titles that do not already name Update need the sentence about it.
  const pending = dirty && (state === 'live' || state === 'blocked')
  const updateButton = document.getElementById('publish')

  const attachTest = (el: HTMLDivElement | null) => {
    if (el && testMount && testMount.parentElement !== el) {
      el.appendChild(testMount)
    }
  }

  return (
    <div className={`sow-status sow-status--${state === 'live' ? 'live' : 'blocked'}`} role="status">
      <div className="sow-status__text">
        <p className="sow-status__title">
          <span className="sow-dot" aria-hidden="true" />
          {t(`product.status.${state}.title`)}
        </p>
        <p className="sow-status__body">
          {state === 'live'
            ? t('product.status.live.body')
            : state === 'willGoLive'
              ? t('product.status.willGoLive.body')
              : t(`product.status.reason.${derived.reason}`)}
          {pending && <> {t('product.status.pending')}</>}
        </p>
        {/* The footer says the same, but it is at the end of a long tab. An unsaved change
            needs the Update button in view from here. */}
        {dirty && updateButton && (
          <p className="sow-status__update">
            <button
              type="button"
              className="button button-small"
              onClick={() => {
                updateButton.scrollIntoView?.({ block: 'center' })
                updateButton.focus()
              }}
            >
              {t('product.status.goToUpdate')}
            </button>
          </p>
        )}
      </div>
      {savedLive && testMount && config.status.size.source !== 'page' && (
        <div className="sow-status__test">
          <div ref={attachTest} />
          <p className="description">{t('product.test.hint')}</p>
        </div>
      )}
    </div>
  )
}

function CheckRow({
  check,
  config,
  draft,
  unit,
  onEnable,
  onAddSize,
  onChooseImage,
}: {
  check: Check
  config: SeeOnWallProductConfig
  draft: Draft
  unit: ReturnType<typeof displayUnit>
  onEnable: () => void
  onAddSize: () => void
  /** Opens the media picker, or null where wp.media is not on the page to open. */
  onChooseImage: (() => void) | null
}) {
  const { t } = useTranslation()

  let detail: React.ReactNode = null
  let action: React.ReactNode = null

  switch (check.id) {
    case 'connected':
      detail = check.ok ? t('product.checks.connected.ok') : t('product.checks.connected.fail')
      if (!check.ok) action = <a className="button button-small" href={config.settingsUrl}>{t('product.checks.connected.action')}</a>
      break
    case 'enabled':
      if (draft.enabled === 'yes') detail = t('product.checks.enabled.always')
      else if (draft.enabled === 'no') detail = t('product.checks.enabled.never')
      else if (config.store.attachmentMode === 'custom_field') detail = t('product.checks.enabled.followOptIn')
      else if (config.store.attachmentMode === 'targeted') detail = t(config.status.targeted ? 'product.checks.enabled.followTargeted' : 'product.checks.enabled.followNotTargeted')
      else detail = t('product.checks.enabled.followAll')
      if (!check.ok) action = <button type="button" className="button button-small" onClick={onEnable}>{t('product.checks.enabled.action')}</button>
      break
    case 'image': {
      const image = effectiveImage(config, draft.image)
      if (image?.source === 'gallery') detail = t('product.checks.image.gallery')
      else if (image?.source === 'library') detail = t('product.checks.image.library')
      else if (image?.source === 'url') detail = t('product.checks.image.url')
      else detail = t(config.store.imageSource === 'custom_field' ? 'product.checks.image.noneCustomField' : 'product.checks.image.none')
      if (!check.ok && onChooseImage) {
        action = <button type="button" className="button button-small" onClick={onChooseImage}>{t('fix.image')}</button>
      }
      break
    }
    case 'size': {
      const size = effectiveSize(config, draft.sizes)
      const list = size.sizes.map((s) => formatSizeName(s, unit)).join(', ')
      if (size.source === 'variations' && size.sizes.length === 1) {
        detail = t('product.checks.size.variationsOne', { size: list })
      } else if (size.source === 'variations') {
        detail = t('product.checks.size.variations', { count: size.sizes.length, sizes: list })
      } else if (size.source === 'declared' && size.sizes.length === 1) {
        detail = t('product.checks.size.declaredOne', { size: list })
      } else if (size.source === 'declared') {
        detail = t('product.checks.size.declared', { count: size.sizes.length, sizes: list })
      } else {
        // The product states no size, so the button reads the size field on its page (ADR 303).
        detail = t('product.checks.size.page')
        action = (
          <button type="button" className="button button-small" onClick={onAddSize}>
            {t('fix.size')}
          </button>
        )
      }
      break
    }
  }

  return (
    <li className={`sow-check sow-check--${check.ok ? 'ok' : 'fail'}`}>
      <span className="sow-check__icon" aria-hidden="true">{check.ok ? '✓' : '!'}</span>
      <span className="sow-check__label">
        {t(`product.checks.${check.id}.label`)}
        <span className="screen-reader-text">: {check.ok ? t('product.checks.ok') : t('product.checks.fail')}</span>
      </span>
      <span className="sow-check__detail">{detail}</span>
      {action && <span className="sow-check__action">{action}</span>}
    </li>
  )
}

/**
 * The sizes editor (ADR 208): what the product carries now, and a list to declare instead.
 *
 * Reads back exactly what the storefront reads: the list here, else the sizes the variations
 * name, else the size field on the product page (ADR 303).
 */
function SizesSection({
  config,
  sizes,
  unit,
  onChange,
  mat,
  onGoToSizes,
}: {
  config: SeeOnWallProductConfig
  sizes: DraftSize[]
  unit: ReturnType<typeof displayUnit>
  onChange: (sizes: DraftSize[]) => void
  /** The Mat fields beside the sizes, or null when the product is sold without a mat. */
  mat: MatFields | null
  /** Opens the product's Variations tab. Null off the product screen, or for a product with no variations. */
  onGoToSizes: (() => void) | null
}) {
  const { t } = useTranslation()
  const server = config.status.size
  const storeUnit = config.store.dimensionUnit || 'cm'
  const fromVariations = server.source === 'variations'
  const effective = effectiveSize(config, sizes)
  const sizeWarningKey = sizeWarnings(effective.sizes, null, config.store.posterFit).join(',')
  // Shown when the typing stops, so a half-typed size does not flash a warning.
  const [shownSizeWarnings, setShownSizeWarnings] = useState(sizeWarningKey)
  useEffect(() => {
    const id = setTimeout(() => setShownSizeWarnings(sizeWarningKey), WARNING_DELAY_MS)
    return () => clearTimeout(id)
  }, [sizeWarningKey])

  // The mat is on the row, so it stays with the row as the merchant retypes the size.
  const update = (index: number, value: string) =>
    onChange(sizes.map((row, i) => (i === index ? { ...row, entry: value } : row)))
  const remove = (index: number) => onChange(sizes.filter((_, i) => i !== index))
  const clear = () => onChange([])
  const add = () => onChange([...sizes, { entry: '' }])
  // The variations give cm and no typed text. The unit in the entry keeps the size exact in a store set to inches.
  const cmEntry = (n: number) => String(Math.round(n * 100) / 100)
  const copyVariations = () => onChange(server.variations.map((s) => ({ entry: `${cmEntry(s.w)}x${cmEntry(s.h)}cm` })))

  return (
    <>
      <p className="description">{t('product.sizes.intro')}</p>

      <dl className="sow-current">
        <dt>{t('product.sizes.currentLabel')}</dt>
        <dd>
          {fromVariations && (
            <>
              {server.sizes.length === 1
                ? t('product.checks.size.variationsOne', { size: formatSizeName(server.sizes[0], unit) })
                : t('product.checks.size.variations', { count: server.sizes.length, sizes: server.sizes.map((s) => formatSizeName(s, unit)).join(', ') })}
            </>
          )}
          {!fromVariations && effective.source === 'declared' && t('product.sizes.currentFromList')}
          {!fromVariations && effective.source === 'page' && t('product.checks.size.page')}
          {!fromVariations && onGoToSizes && (
            <>
              {' '}
              <button type="button" className="button-link" onClick={onGoToSizes}>
                {t('product.checks.size.goVariations')}
              </button>
            </>
          )}
        </dd>
      </dl>

      <>
          {mat && effective.source === 'variations' && (
            <ul className="sow-sizes" aria-label={t('product.mat.column')}>
              {effective.sizes.map((size, index) => (
                <li key={index} className="sow-sizes__row">
                  <span className="sow-sizes__name">{formatSizeName(size, unit)}</span>
                  <MatInput
                    id={`sow-current-mat-${index}`}
                    sizeName={formatSizeName(size, unit)}
                    value={fieldMatValue(mat.editing.rows, size, mat.unit, mat.fieldSizes)}
                    placeholder={inheritedMat(mat.editing.rows, size, mat.unit, mat.editing.allSizes)}
                    invalid={matValueInvalid(size, fieldMatValue(mat.editing.rows, size, mat.unit, mat.fieldSizes), mat.unit)}
                    onChange={(value) => mat.setField(size, value)}
                  />
                </li>
              ))}
            </ul>
          )}
          {fromVariations && <p className="sow-muted">{t('product.sizes.variationsRule')}</p>}
          <p className="description">{t('product.sizes.listIntro')}</p>
          <p className="description">{t('product.sizes.entryHelp', { unit: storeUnit })}</p>
          {sizes.length > 0 && (
            <ol className="sow-sizes" aria-label={t('product.sizes.listLabel')}>
              {sizes.map((row, index) => {
                const invalid = row.entry.trim() !== '' && !isValidDraftSize(row)
                const cm = draftSizeCm(row, storeUnit)
                return (
                  <li key={index} className={`sow-sizes__row${invalid ? ' is-invalid' : ''}`}>
                    <label className="screen-reader-text" htmlFor={`sow-size-${index}`}>{t('product.sizes.entryLabel', { n: index + 1 })}</label>
                    <input
                      id={`sow-size-${index}`}
                      type="text"
                      className="regular-text"
                      value={row.entry}
                      placeholder={t('product.sizes.entryPlaceholder')}
                      onChange={(e) => update(index, e.target.value)}
                    />
                    {cm && <span className="sow-sizes__resolved">{formatSize(cm.w, cm.h, unit)}</span>}
                    {invalid && <span className="sow-warn">{t(splitsTheList(row.entry) ? 'product.sizes.invalidComma' : 'product.sizes.invalidRow')}</span>}
                    {mat && (
                      <MatInput
                        id={`sow-size-mat-${index}`}
                        sizeName={row.entry}
                        value={row.mat ?? ''}
                        placeholder={cm ? inheritedMat([...listMatRows(sizes.filter((_, i) => i !== index)), ...mat.editing.rows], cm, mat.unit, mat.editing.allSizes) : ''}
                        invalid={cm !== null && matValueInvalid(cm, row.mat ?? '', mat.unit)}
                        onChange={(value) => mat.setRow(index, value)}
                      />
                    )}
                    <button type="button" className="button-link sow-sizes__remove" onClick={() => remove(index)}>
                      {t('product.sizes.remove')}
                    </button>
                  </li>
                )
              })}
            </ol>
          )}
          <p className="sow-actions">
            {/* Not `fromVariations`: after Clear the list, the variations are in force before the product is saved. */}
            {sizes.length === 0 && server.variations.length > 0 && (
              <button type="button" className="button" onClick={copyVariations}>
                {t('product.sizes.fromVariations')}
              </button>
            )}
            <button type="button" className="button" onClick={add}>
              {t(sizes.length === 0 ? 'product.sizes.addFirst' : 'product.sizes.add')}
            </button>
            {sizes.length > 0 && (
              <button type="button" className="button-link" onClick={clear}>
                {t('product.sizes.clear')}
              </button>
            )}
          </p>
          {mat && effective.sizes.length > 0 && <p className="description">{t('product.mat.columnHelp')}</p>}
          {effective.source === 'declared' && (
            <p className="description">
              {t('product.sizes.previewList', { sizes: effective.sizes.map((s) => formatSizeName(s, unit)).join(', ') })}
            </p>
          )}
          {shownSizeWarnings.split(',').filter(Boolean).map((key) => (
            <Notice key={key} kind="warning">
              <p>{t(`products.ratio.${key}`)}</p>
            </Notice>
          ))}
      </>
    </>
  )
}

/** The Mat fields beside the sizes (ADR 250). */
interface MatFields {
  editing: MatEditing
  /** The store's dimension unit. */
  unit: string
  /** The sizes, not rows of the sizes list, that have a Mat field. */
  fieldSizes: ProductSize[]
  setRow: (index: number, value: string) => void
  setField: (size: ProductSize, value: string) => void
}

/** The Mat field of one size. The placeholder is the mat the size gets when the field is empty. */
function MatInput({ id, sizeName, value, placeholder, invalid, onChange }: {
  id: string
  sizeName: string
  value: string
  placeholder: string
  invalid: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  return (
    <>
      <label htmlFor={id} className="sow-sizes__mat-label">{t('product.mat.column')}</label>
      <input
        id={id}
        type="text"
        className="small-text"
        value={value}
        placeholder={placeholder}
        aria-label={t('product.mat.fieldLabel', { size: sizeName })}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {invalid && <span className="sow-warn">{t('product.mat.invalidValue')}</span>}
    </>
  )
}

function FrameSummary({ config }: { config: SeeOnWallProductConfig }) {
  const { t } = useTranslation()
  const { frame } = config.status

  const text =
    frame.source === 'fixed' ? t('product.frame.fixed', { name: frameLabel(frame.catalogue, frame.name) })
      : frame.source === 'varies' ? t('product.frame.varies', { names: frame.names.map((key) => frameLabel(frame.catalogue, key)).join(', ') })
        : frame.catalogue.length === 0 ? t('product.frame.noCatalogue')
          : t('product.frame.none', { names: frame.catalogue.map((preset) => preset.name).join(', ') })
  return (
    <p className={frame.source === 'none' ? 'sow-muted' : undefined}>
      {text} <ManageFramesButton />
    </p>
  )
}

/** Opens the frame catalogue in the dashboard, through the single sign-on bridge (ADR 070, ADR 162). */
function ManageFramesButton() {
  const { t } = useTranslation()
  const link = useExternalLink()
  return (
    <>
      <button type="button" className="button-link" onClick={() => link.openDashboard('/frames')} disabled={link.opening !== null}>
        {link.opening ? t('common.opening') : t('product.frame.manage')}
      </button>
      {link.error && <span className="sow-warn" role="alert"> {link.error}</span>}
    </>
  )
}

/** The catalogue key of each verdict. Camel case, because `_many` reads as a plural form to i18next. */
const VERDICT_KEYS: Record<OfferVerdict, string> = {
  offer: 'offer',
  unavailable: 'unavailable',
  no_size: 'noSize',
  page_sized: 'pageSized',
  unknown_frame: 'unknownFrame',
  custom_frame: 'customFrame',
  any_attribute: 'anyAttribute',
  ambiguous: 'ambiguous',
  too_many: 'tooMany',
}

/**
 * What the finished preview can add to the cart (ADR 235): one verdict per product or
 * variation, so a merchant sees which size and frame get "Add to cart" and why the others get
 * "View product" instead.
 */
function OffersSummary({ config }: { config: SeeOnWallProductConfig }) {
  const { t } = useTranslation()
  const { offers } = config

  if (config.status.verdict !== 'live') return <p className="sow-muted">{t('product.offers.blocked')}</p>
  if (offers.reason === 'page_sized') return <p className="sow-muted">{t('product.offers.pageSized')}</p>
  if (offers.reason === 'too_many') return <p className="sow-muted">{t('product.offers.tooMany')}</p>
  if (offers.verdicts.length === 0) return <p className="sow-muted">{t('product.offers.none')}</p>

  // Only the rows that get "Add to cart". The offer list also carries the ambiguous pairs —
  // written so the snippet sees two candidates and refuses — and those add nothing.
  const produced = offers.verdicts.filter(row => row.verdict === 'offer').length
  return (
    <>
      <p>{produced > 0 ? t('product.offers.count', { count: produced }) : t('product.offers.noneProduced')}</p>
      <ul className="sow-offers">
        {offers.verdicts.map(row => (
          <li key={row.id} className={row.verdict === 'offer' ? 'sow-offer sow-offer--ok' : 'sow-offer'}>
            <span className="sow-offer__label">{row.label}</span>
            {' — '}
            <span className="sow-offer__verdict">{t(`product.offers.verdict.${VERDICT_KEYS[row.verdict]}`)}</span>
          </li>
        ))}
      </ul>
      <p className="description">{t('product.offers.help')}</p>
    </>
  )
}

function RadioOption({
  name,
  value,
  current,
  onChange,
  label,
  detail,
}: {
  name: string
  value: PreviewState
  current: PreviewState
  onChange: (value: PreviewState) => void
  label: string
  detail?: string
}) {
  const id = `${name}-${value || 'follow'}`
  return (
    <label className="sow-radio" htmlFor={id}>
      <input id={id} type="radio" name={name} value={value} checked={current === value} onChange={() => onChange(value)} />
      <span>
        {label}
        {detail && <span className="sow-radio__detail"> {detail}</span>}
      </span>
    </label>
  )
}

function setField(id: string, value: string) {
  const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null
  if (el && el.value !== value) el.value = value
}

function thumbOf(image: DraftImage | null, fallback: string): string {
  return image?.kind === 'library' ? image.thumb : fallback
}

function titleOf(image: DraftImage | null): string {
  return image?.kind === 'library' ? image.title : ''
}
