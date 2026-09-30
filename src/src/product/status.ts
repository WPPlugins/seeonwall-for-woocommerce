import type { BlockReason, Draft, DraftImage, DraftSize, ProductSize, SeeOnWallProductConfig, ServerStatus } from './types'
import { declaresUnit, splitsTheList } from './format'
import { parseLength, parseSizeEntry } from './sizeParser'
import { checkMatList } from './posterMat'

/**
 * The storefront's verdict, re-derived for what the merchant has typed but not yet saved
 * (ADR 208).
 *
 * The server resolves the saved product — that is the verdict the storefront prints from,
 * and the one the tab shows on load. Two of the five facts change in this tab before Update
 * is pressed: whether the product opts in, and which image it previews. This mirrors the
 * server's order for those two and takes the rest as given, so a merchant who flips the
 * switch sees the card answer at once, marked as what the product *will* be once saved.
 *
 * Deliberately a port and not a second opinion: every branch below has a line in
 * SeeOnWall_Product_Status::resolve(), in the same order. If the two disagree, the PHP is
 * right, and this file has a bug.
 */

export type CheckId = 'connected' | 'enabled' | 'image' | 'size'

export interface Check {
  id: CheckId
  ok: boolean
  /** The storefront reason when the check fails; '' when it passes. */
  reason: BlockReason | ''
}

export interface DerivedStatus {
  verdict: 'live' | 'blocked'
  reason: BlockReason | ''
  checks: Check[]
  /** The image the storefront would preview, or null. */
  image: EffectiveImage | null
}

export type EffectiveImage =
  | { source: 'library' | 'url'; url: string; declared: true; width: number; height: number }
  | { source: 'gallery'; url: string; declared: false; width: number; height: number }

/** Which image the storefront previews for a given draft — SeeOnWall_Product_Status::resolve_image(). */
export function effectiveImage(config: SeeOnWallProductConfig, image: DraftImage | null): EffectiveImage | null {
  if (image?.kind === 'library') {
    return { source: 'library', url: image.url, declared: true, width: image.width, height: image.height }
  }
  if (image?.kind === 'url') {
    return { source: 'url', url: image.url, declared: true, width: 0, height: 0 }
  }
  if (config.store.imageSource !== 'custom_field' && config.gallery) {
    return {
      source: 'gallery',
      url: config.gallery.url,
      declared: false,
      width: config.gallery.width,
      height: config.gallery.height,
    }
  }
  return null
}

/**
 * The sizes the storefront would preview for a given draft — SeeOnWall_Product_Status::resolve_size().
 *
 * What the product states about itself first — its variations, then the list on this tab — and
 * only then whatever the store setting reads (ADR 231). Only the list is edited here, so only it
 * comes from the draft.
 *
 * The variations are not re-asked: the PHP has already applied the store setting to them, and
 * the strict page mode keeps them out of the status altogether (ADR 239).
 */
export interface EffectiveSize {
  source: 'variations' | 'declared' | 'dimensions' | 'page' | 'none'
  /** In cm. Empty for 'page' and 'none'. */
  sizes: ProductSize[]
}

export function effectiveSize(config: SeeOnWallProductConfig, sizes: DraftSize[]): EffectiveSize {
  const { size } = config.status
  // The list on this tab outranks the variations: it is the size a merchant set by hand for
  // the preview, and it exists for the product whose other measurements are not the print.
  const declared = parseDraftSizes(sizes, config.store.dimensionUnit)
  if (declared.length > 0) return { source: 'declared', sizes: declared }
  if (size.source === 'variations') return { source: 'variations', sizes: size.sizes }

  // Then the setting, re-asked from scratch the way the PHP re-asks it: a list the merchant
  // clears here falls to whatever the store reads, not to "no size". The Dimensions stand
  // behind the control only while the store keeps them.
  const readsPage = config.store.sizeSource === 'page_field' || config.store.sizeSource === 'page_field_only'
  if (readsPage && (config.store.sizeSource === 'page_field_only' || !size.dimensions)) {
    return { source: 'page', sizes: [] }
  }
  if (size.dimensions) return { source: 'dimensions', sizes: [{ w: size.dimensions.widthCm, h: size.dimensions.heightCm }] }
  return { source: 'none', sizes: [] }
}

/** Whether a row reads as a size at all — the rule SeeOnWall_Size_Parser applies. */
export function isValidDraftSize(row: DraftSize): boolean {
  return row.entry.trim() !== '' && !splitsTheList(row.entry) && parseSizeEntry(row.entry, 'cm') !== null
}

/**
 * A row in centimetres, or null.
 *
 * A bare pair means the store's dimension unit, so the store's own conversion does it — the
 * store may be set to yards, which the ADR 094 grammar has no spelling for. An entry that
 * declares itself is already absolute and is taken as it stands.
 */
export function draftSizeCm(row: DraftSize, unit: string): ProductSize | null {
  if (splitsTheList(row.entry)) return null
  const parsed = parseSizeEntry(row.entry, 'cm')
  if (!parsed) return null
  const named = parsed.label ? { label: parsed.label } : {}
  if (declaresUnit(row.entry)) return { w: parsed.widthCm, h: parsed.heightCm, ...named }
  return { w: toCm(parsed.widthCm, unit), h: toCm(parsed.heightCm, unit), ...named }
}

/** The editor's rows as centimetre pairs, skipping rows that do not read as a size. */
export function parseDraftSizes(sizes: DraftSize[], unit: string): ProductSize[] {
  return sizes.map((row) => draftSizeCm(row, unit)).filter((size): size is ProductSize => size !== null)
}

/** The editor's rows as the list the form submits, each entry exactly as typed. */
export function serializeDraftSizes(sizes: DraftSize[]): string {
  return sizes.filter(isValidDraftSize).map((row) => sizeKey(row.entry)).join(',')
}

/** A row of the sizes list as the form submits it. */
export function sizeKey(entry: string): string {
  return entry.trim().toLowerCase().replace(/\s+/g, '')
}

/**
 * One size of a mat list in centimetres, or null. A named format (`A4`) is a size in centimetres
 * whatever the store's unit, as the visualizer reads it; any other size as a row of the sizes list.
 * As SeeOnWall_Product_Meta::read_mat_size().
 */
export function matSizeCm(entry: string, unit: string): ProductSize | null {
  const parsed = parseSizeEntry(entry, 'cm')
  if (parsed?.label) return { w: parsed.widthCm, h: parsed.heightCm }
  return draftSizeCm({ entry }, unit)
}

/**
 * One mat width in centimetres, or null. A number without a unit is in the store's unit, as
 * SeeOnWall_Product_Meta::mat_length_cm() reads it.
 */
function matWidthCm(raw: string, unit: string): number | null {
  const asCm = parseLength(raw, 'width', 'cm')
  if (!asCm || asCm.label) return null
  const declared = parseLength(raw, 'width', 'in')?.cm === asCm.cm
  return declared ? asCm.cm : toCm(asCm.cm, unit)
}

const cmText = (value: number) => `${Number(value.toFixed(2))}cm`

/**
 * The mat list as the storefront button carries it (ADR 250): every size and width in
 * centimetres with the unit written out. A port of SeeOnWall_Product_Meta::snippet_mat() — the
 * merchant types in the store's unit, which may be mm, m or yd, and the preview reads cm or in.
 *
 * Returns the list and the number of entries that did not read, or null when the list refuses:
 * two widths without a size are a decimal comma.
 */
export function canonicalMat(raw: string, unit: string): { mat: string; unread: number } | null {
  const entries: string[] = []
  let unread = 0
  let defaults = 0
  for (const piece of raw.split(',')) {
    const entry = piece.trim()
    if (entry === '') continue
    const colon = entry.lastIndexOf(':')
    if (colon < 0) {
      if (++defaults > 1) return null
      const width = matWidthCm(entry, unit)
      if (width === null) unread++
      else entries.unshift(cmText(width))
      continue
    }
    const key = matSizeCm(entry.slice(0, colon).trim(), unit)
    const valueRaw = entry.slice(colon + 1).trim()
    const size = matSizeCm(valueRaw, unit)
    const width = size ? null : matWidthCm(valueRaw, unit)
    if (!key || (!size && width === null)) {
      unread++
      continue
    }
    entries.push(`${cmText(key.w)}x${cmText(key.h)}:${size ? `${cmText(size.w)}x${cmText(size.h)}` : cmText(width!)}`)
  }
  return { mat: entries.join(','), unread }
}

export type MatProblem = 'unreadable' | 'sizeNotOffered' | 'noOpening' | 'tooLong'

/**
 * What is wrong with a mat list against the sizes in force, or null. The rules of
 * frontend-admin's buildPosterMat: the tab cannot stop WooCommerce's Update, so it warns instead
 * of refusing. With no sizes known (the page control holds them) only the reading is checked.
 */
export function matProblem(raw: string, unit: string, sizes: ProductSize[]): MatProblem | null {
  if (raw.trim() === '') return null
  const canonical = canonicalMat(raw, unit)
  if (!canonical || canonical.unread > 0 || canonical.mat === '') return 'unreadable'
  // The shared checks, on the list the button sends. With no sizes yet, only the list is read.
  const offered = sizes.map((s) => ({ widthCm: s.w, heightCm: s.h }))
  const check = checkMatList(canonical.mat, 'cm', offered)
  if (check.problem) return check.problem
  return offered.length > 0 && check.unknownSizes.length > 0 ? 'sizeNotOffered' : null
}

/** WooCommerce's dimension unit → centimetres, as SeeOnWall_Storefront::convert_to_cm(). */
export function toCm(value: number, unit: string): number {
  switch (unit) {
    case 'm':
      return value * 100
    case 'mm':
      return value / 10
    case 'in':
      return value * 2.54
    case 'yd':
      return value * 91.44
    default:
      return value
  }
}

export function deriveStatus(config: SeeOnWallProductConfig, draft: Draft): DerivedStatus {
  const server: ServerStatus = config.status
  const image = effectiveImage(config, draft.image)
  const size = effectiveSize(config, draft.sizes)

  const enabledReason: BlockReason | '' =
    draft.enabled === 'no'
      ? 'disabled'
      : draft.enabled === '' && config.store.attachmentMode === 'custom_field'
        ? 'not_opted_in'
        : ''

  const checks: Check[] = [
    { id: 'connected', ok: server.connected, reason: server.connected ? '' : 'not_connected' },
    { id: 'enabled', ok: enabledReason === '', reason: enabledReason },
    { id: 'image', ok: image !== null, reason: image ? '' : 'no_image' },
    { id: 'size', ok: size.source !== 'none', reason: size.source === 'none' ? 'no_size' : '' },
  ]

  const failing = checks.find((check) => !check.ok)
  return {
    verdict: failing ? 'blocked' : 'live',
    reason: failing ? failing.reason : '',
    checks,
    image,
  }
}

/** Whether the draft differs from what the server last saved — the "after you update" signal. */
export function isDirty(config: SeeOnWallProductConfig, draft: Draft): boolean {
  if (draft.enabled !== config.meta.enabled) return true
  if (draft.inset !== config.meta.inset) return true
  // The colour counts only with a list: with none, nothing is saved (ADR 250).
  if (draft.mat !== config.meta.mat || (draft.mat !== '' && draft.matColor !== config.meta.matColor)) return true
  if (serializeDraftSizes(draft.sizes) !== serializeDraftSizes(savedDraftSizes(config))) return true
  const savedImage = savedDraftImage(config)
  if ((draft.image === null) !== (savedImage === null)) return true
  if (draft.image && savedImage) {
    if (draft.image.kind !== savedImage.kind) return true
    if (draft.image.kind === 'library' && savedImage.kind === 'library' && draft.image.id !== savedImage.id) return true
    if (draft.image.kind === 'url' && savedImage.kind === 'url' && draft.image.url !== savedImage.url) return true
  }
  return false
}

/** The draft the tab opens with: what the server has saved, in the tab's own shape. */
export function savedDraftImage(config: SeeOnWallProductConfig): DraftImage | null {
  if (config.library) {
    const { id, url, thumb, width, height, title } = config.library
    return { kind: 'library', id, url, thumb, width, height, title }
  }
  if (config.meta.imageUrl) {
    return { kind: 'url', url: config.meta.imageUrl }
  }
  return null
}

export function savedDraftSizes(config: SeeOnWallProductConfig): DraftSize[] {
  return (config.meta.sizes ?? []).map((pair) => ({ entry: pair.written ?? `${pair.w}x${pair.h}` }))
}

export function initialDraft(config: SeeOnWallProductConfig): Draft {
  return {
    enabled: config.meta.enabled,
    image: savedDraftImage(config),
    inset: config.meta.inset,
    sizes: savedDraftSizes(config),
    mat: config.meta.mat,
    matColor: config.meta.matColor,
  }
}

/**
 * The print size the artwork editor checks proportions against, in centimetres.
 *
 * One size, or several that all share a shape: a poster sold as 30×40 and 60×80 has one aspect
 * to check. Sizes that disagree with each other give the editor nothing to check against,
 * which is honest — a box cannot match two shapes.
 */
export function declaredSizeCm(status: ServerStatus): { widthCm: number; heightCm: number } | null {
  const { size } = status
  if (size.widthCm && size.heightCm) return { widthCm: size.widthCm, heightCm: size.heightCm }
  if (size.sizes.length === 0) return null
  const first = size.sizes[0]
  const aspect = first.w / first.h
  const agree = size.sizes.every((s) => Math.abs(s.w / s.h / aspect - 1) < 0.01)
  return agree ? { widthCm: first.w, heightCm: first.h } : null
}
