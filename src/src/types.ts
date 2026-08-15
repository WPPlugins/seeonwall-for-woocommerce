// Mirrors the DTOs returned by WooCommerceAccountController / WooCommerceConnectController
// in the seeonwall backend (backend/src/main/kotlin/com/seeonwall/controller/).

export interface SeeOnWallSettingsConfig {
  restUrl: string
  nonce: string
  connected: boolean
  needsRebind: boolean
  shopId: string | null
  siteUrl: string
  preferredLanguage: string
}

export interface WooCommerceSubscriptionResponse {
  tier: string
  status: string
  source: string
  currentPeriodEnd: string | null
}

// Mirrors RateLimitsResponse in SubscriptionController.kt. Null limits mean "unlimited".
export interface RateLimitsResponse {
  limits: {
    sessionsPerHour: number
    photosPerHour: number
    viewsPerHour: number | null
    downloadsPerHour: number | null
  }
  usage: {
    sessionsThisHour: number
    photosThisHour: number
    viewsThisHour: number
    downloadsThisHour: number
  }
}

export interface CheckoutSessionResponse {
  checkoutUrl: string
  checkoutId: string
  clientSecret: string | null
}

export interface AdminSsoResponse {
  ssoUrl: string
}

// Mirrors PortalSessionResponse in SubscriptionController.kt.
export interface PortalSessionResponse {
  portalUrl: string
}

// Mirrors SeeOnWall_Button_Settings::defaults() in class-seeonwall-button-settings.php.
// Empty string color/text fields mean "use the integration snippet's built-in default".
export type ButtonPosition = 'before_add_to_cart' | 'after_add_to_cart' | 'after_summary'

export type AttachmentMode = 'all_with_dimensions' | 'custom_field'

export type ImageSource = 'first_image' | 'custom_field'

export interface ButtonSettings {
  position: ButtonPosition
  attachmentMode: AttachmentMode
  imageSource: ImageSource
  bgColor: string
  textColor: string
  borderColor: string
  borderRadius: string
  textEn: string
  textPl: string
  textDe: string
  textEs: string
  textFr: string
  textIt: string
  /**
   * Frame the wall preview opens with, in centimetres (ADR 087). Empty string —
   * the default — previews the bare print, which is what most shops sell.
   */
  frameDefaultCm: string
  /** Colour of that frame. Ignored unless frameDefaultCm is set. */
  frameDefaultColor: string
}

declare global {
  interface Window {
    seeonwallSettings: SeeOnWallSettingsConfig
  }
}
