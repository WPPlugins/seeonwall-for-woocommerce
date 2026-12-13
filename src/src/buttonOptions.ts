import type {
  AttachmentMode,
  ButtonPosition,
  ButtonSettings,
  ButtonStyle,
  ButtonVariant,
  CatalogueIconPosition,
  CataloguePlacement,
  ImageSource,
} from './types'
import type { PosterFit } from './product/shared/insetGeometry'

/**
 * Where the button goes on the product page (ADR 199). Listed in the order the places
 * appear down the page, so the list reads as one route through the template rather than
 * nine unrelated names. 'manual' is last because it leaves the page and hands the choice
 * to the shortcode.
 */
export const POSITION_OPTIONS: { value: ButtonPosition; labelKey: string }[] = [
  { value: 'after_title', labelKey: 'button.optionAfterTitle' },
  { value: 'after_price', labelKey: 'button.optionAfterPrice' },
  { value: 'after_excerpt', labelKey: 'button.optionAfterExcerpt' },
  { value: 'before_add_to_cart', labelKey: 'button.optionBeforeAddToCart' },
  { value: 'after_add_to_cart', labelKey: 'button.optionAfterAddToCart' },
  { value: 'after_summary', labelKey: 'button.optionAfterSummary' },
  { value: 'after_meta', labelKey: 'button.optionAfterMeta' },
  { value: 'before_tabs', labelKey: 'button.optionBeforeTabs' },
  { value: 'after_tabs', labelKey: 'button.optionAfterTabs' },
  { value: 'manual', labelKey: 'button.optionManual' },
]

export const ATTACHMENT_MODE_OPTIONS: { value: AttachmentMode; labelKey: string }[] = [
  { value: 'all_with_dimensions', labelKey: 'visibility.optionAllWithSize' },
  { value: 'custom_field', labelKey: 'visibility.optionCustomField' },
  { value: 'targeted', labelKey: 'visibility.optionTargeted' },
]

/** The most categories, and the most tags, of the `targeted` mode (SeeOnWall_Button_Settings::MAX_TARGET_TERMS). */
export const MAX_TARGET_TERMS = 100

export const BUTTON_STYLE_OPTIONS: { value: ButtonStyle; labelKey: string }[] = [
  { value: 'brand', labelKey: 'button.styleBrand' },
  { value: 'match', labelKey: 'button.styleMatch' },
]

/**
 * The shapes the storefront button can take (ADR 184). Ordered from the most painted
 * to the least, so the list reads as one scale rather than four unrelated choices.
 */
export const BUTTON_VARIANT_OPTIONS: { value: ButtonVariant; labelKey: string }[] = [
  { value: 'solid', labelKey: 'button.shapeSolid' },
  { value: 'outline', labelKey: 'button.shapeOutline' },
  { value: 'glyph', labelKey: 'button.shapeGlyph' },
  { value: 'icon', labelKey: 'button.shapeIcon' },
]

/**
 * Which of the colour settings each shape can actually use (ADR 184).
 *
 * A shape says which parts of the button are painted, so it also decides which colours have
 * somewhere to land. The three chrome-free shapes paint no fill, so the background colour
 * reaches nothing in any of them; `glyph` draws no box at all, so its border and its corners
 * are not there to be coloured or rounded either.
 *
 * The fields and the preview read this one table. A picker a merchant can move while nothing on
 * the button changes is worse than a picker they cannot find. The plugin's PHP drops the same
 * attributes, and the admin portal's markup builder emits from the same table.
 *
 * The text colour has no column, because every shape uses it: it paints the label, the mark, and
 * (where no border colour is set) the outline's border via currentColor.
 */
const COLOR_REACH: Record<ButtonVariant, { background: boolean; border: boolean; radius: boolean }> = {
  solid: { background: true, border: true, radius: true },
  outline: { background: false, border: true, radius: true },
  glyph: { background: false, border: false, radius: false },
  icon: { background: false, border: true, radius: true },
}

/**
 * The colour fields of a shape. An unknown value gets the filled shape, which is what the snippet
 * reads it as, so a settings row written by an older plugin shows the pickers and does not crash.
 */
export function colorReach(variant: ButtonVariant) {
  return COLOR_REACH[variant] ?? COLOR_REACH.solid
}

/**
 * The listings that can carry the fast wall preview icon (ADR 176), in the order a shopper
 * meets them: the rails under the product they are on, then the shop, then a search, then
 * whatever else lists products.
 */
export const CATALOGUE_PLACEMENT_OPTIONS: { value: CataloguePlacement; labelKey: string }[] = [
  { value: 'recommendations', labelKey: 'cataloguePreview.recommendations' },
  { value: 'archives', labelKey: 'cataloguePreview.archives' },
  { value: 'search', labelKey: 'cataloguePreview.search' },
  { value: 'pages', labelKey: 'cataloguePreview.pages' },
]

/** The corners of a product card, plus the two centres for a card whose corners are taken (ADR 186). */
export const CATALOGUE_ICON_POSITION_OPTIONS: { value: CatalogueIconPosition; labelKey: string }[] = [
  { value: 'top_right', labelKey: 'cataloguePreview.positionTopRight' },
  { value: 'top_left', labelKey: 'cataloguePreview.positionTopLeft' },
  { value: 'bottom_right', labelKey: 'cataloguePreview.positionBottomRight' },
  { value: 'bottom_left', labelKey: 'cataloguePreview.positionBottomLeft' },
  { value: 'top_center', labelKey: 'cataloguePreview.positionTopCenter' },
  { value: 'bottom_center', labelKey: 'cataloguePreview.positionBottomCenter' },
]

export const IMAGE_SOURCE_OPTIONS: { value: ImageSource; labelKey: string }[] = [
  { value: 'first_image', labelKey: 'image.optionFirstImage' },
  { value: 'custom_field', labelKey: 'image.optionCustomField' },
]

export const POSTER_FIT_OPTIONS: { value: PosterFit; labelKey: string }[] = [
  { value: 'auto', labelKey: 'image.fitAuto' },
  { value: 'cover', labelKey: 'image.fitCover' },
  { value: 'stretch', labelKey: 'image.fitStretch' },
]

/** Mirrors MAX_FRAME_WIDTH_CM in the visualizer and the plugin's PHP sanitiser. */
export const MAX_FRAME_WIDTH_CM = 10

export const MAX_BUTTON_TEXT_LENGTH = 120

/**
 * The per-language button labels are the storefront button's own text, so each field is
 * labelled in the language it holds rather than in the admin's language — a Polish-speaking
 * merchant still needs to know which box is the German one.
 *
 * The placeholder is what the button actually says in that language while the field is empty,
 * so an untouched row shows the default instead of an empty box. Mirrors TRANSLATIONS in
 * integration-snippet/src/i18n.ts, which is the code that paints the label.
 */
export const BUTTON_TEXT_FIELDS = [
  { key: 'textEn', labelKey: 'button.textEn', placeholder: 'See on wall' },
  { key: 'textPl', labelKey: 'button.textPl', placeholder: 'Zobacz na ścianie' },
  { key: 'textDe', labelKey: 'button.textDe', placeholder: 'An der Wand sehen' },
  { key: 'textEs', labelKey: 'button.textEs', placeholder: 'Ver en la pared' },
  { key: 'textFr', labelKey: 'button.textFr', placeholder: 'Voir sur le mur' },
  { key: 'textIt', labelKey: 'button.textIt', placeholder: 'Vedi sulla parete' },
  { key: 'textPt', labelKey: 'button.textPt', placeholder: 'Ver na parede' },
  { key: 'textNl', labelKey: 'button.textNl', placeholder: 'Bekijk aan de muur' },
  { key: 'textSv', labelKey: 'button.textSv', placeholder: 'Se på väggen' },
  { key: 'textNb', labelKey: 'button.textNb', placeholder: 'Se på veggen' },
  { key: 'textDa', labelKey: 'button.textDa', placeholder: 'Se på væggen' },
  { key: 'textFi', labelKey: 'button.textFi', placeholder: 'Katso seinällä' },
  { key: 'textCs', labelKey: 'button.textCs', placeholder: 'Zobrazit na zdi' },
  { key: 'textSk', labelKey: 'button.textSk', placeholder: 'Zobraziť na stene' },
  { key: 'textUk', labelKey: 'button.textUk', placeholder: 'Переглянути на стіні' },
  { key: 'textRu', labelKey: 'button.textRu', placeholder: 'Посмотреть на стене' },
] as const

/** Whether the storefront writes `data-button-width="full"`, as SeeOnWall_Storefront::button_html() decides. */
export function fullWidth(look: Pick<ButtonSettings, 'buttonWidth' | 'buttonStyle' | 'buttonVariant'>): boolean {
  return look.buttonWidth === 'full' && look.buttonStyle === 'brand' && look.buttonVariant !== 'icon'
}

/** The button text of each language, by the language code of `data-button-text-<code>`. */
export function buttonTexts(settings: ButtonSettings): Record<string, string> {
  return Object.fromEntries(BUTTON_TEXT_FIELDS.map(({ key }) => [key.slice(4).toLowerCase(), settings[key]]))
}
