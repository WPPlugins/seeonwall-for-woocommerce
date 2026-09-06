import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './en.json'
import pl from './pl.json'
import de from './de.json'
import es from './es.json'
import fr from './fr.json'
import it from './it.json'
import pt from './pt.json'

/**
 * Language resolution for the WooCommerce settings screen:
 * 1. `preferredLanguage` from `window.seeonwallSettings` (or `window.seeonwallProduct` on the
 *    product tab) — `substr( get_locale(), 0, 2 )`, set by the PHP that enqueues the bundle
 * 2. English fallback
 *
 * Deliberately no picker and no localStorage, unlike frontend-shopify. WordPress already owns
 * the admin language (Users → Profile → Language, falling back to Settings → General → Site
 * Language), and it is the same setting that decides which of the plugin's PHP `__()` strings
 * the surrounding admin chrome renders. A second control here would let the React panel drift
 * from the page it sits on — half the screen in one language, half in another.
 *
 * `get_locale()` returns a full WP locale (`de_DE`, `de_DE_formal`, `es_MX`), so the PHP side
 * truncates to the base language before handing it over; regional variants of a language we
 * ship all land on the same catalog, matching what the .mo fan-out in the Makefile does for
 * the PHP strings.
 */

const supportedLngs = ['en', 'pl', 'de', 'es', 'fr', 'it', 'pt']

function detectLanguage(): string {
  // Whichever screen this bundle is on: the settings page localizes `seeonwallSettings`, the
  // product tab (ADR 208) localizes `seeonwallProduct`. Both carry the same truncated locale.
  const preferred = (window.seeonwallSettings?.preferredLanguage ?? window.seeonwallProduct?.preferredLanguage)
    ?.slice(0, 2)
    .toLowerCase()
  return preferred && supportedLngs.includes(preferred) ? preferred : 'en'
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    pl: { translation: pl },
    de: { translation: de },
    es: { translation: es },
    fr: { translation: fr },
    it: { translation: it },
    pt: { translation: pt },
  },
  lng: detectLanguage(),
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
})

export default i18n
