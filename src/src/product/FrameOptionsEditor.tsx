import { useTranslation } from 'react-i18next'
import { frameLabel, parseFrameOptions } from './frameOptions'
import type { FramePreset } from './types'

/**
 * The frames that the shopper can pick (ADR 282). One box for each frame of the catalogue, and
 * one for no frame. The list keeps the order of the catalogue, with no frame last.
 *
 * The boxes show the names and store the keys. A stored key that the catalogue does not have stays in the list until the merchant clears its
 * box. The visualizer ignores such a key, so the box only says so.
 */
export function FrameOptionsEditor({ catalogue, value, fit, onChange }: {
  catalogue: FramePreset[]
  value: string
  fit: '' | 'yes'
  onChange: (value: string, fit: '' | 'yes') => void
}) {
  const { t } = useTranslation()
  const stored = parseFrameOptions(value)
  // Keys match without case, as in the visualizer. A stored "black" is the catalogue's "Black".
  const same = (a: string | null, b: string | null) =>
    a === null || b === null ? a === b : a.toLowerCase() === b.toLowerCase()
  const inCatalogue = (key: string) => catalogue.some((c) => same(c.key, key))
  const isStored = (key: string | null) => stored.some((s) => same(s, key))
  const names = [...catalogue.map((c) => c.key), ...stored.filter((n): n is string => n !== null && !inCatalogue(n))]
  const namesAFrame = stored.some((n) => n !== null)
  // The server drops the flag when no frame is left, so the draft does the same.
  const toggle = (entry: string | null, on: boolean) => {
    const next = [...names, null].filter((n) => (n === entry ? on : isStored(n)))
    onChange(next.length === 0 ? '' : JSON.stringify(next), next.some((n) => n !== null) ? fit : '')
  }
  return (
    <fieldset className="sow-frame-options">
      <legend>{t('product.frame.optionsTitle')}</legend>
      {names.map((name) => (
        <label key={name}>
          <input type="checkbox" checked={isStored(name)} onChange={(e) => toggle(name, e.target.checked)} />{' '}
          {inCatalogue(name) ? frameLabel(catalogue, name) : t('product.frame.optionsUnknown', { name })}
        </label>
      ))}
      <label>
        <input type="checkbox" checked={isStored(null)} onChange={(e) => toggle(null, e.target.checked)} />{' '}
        {t('product.frame.optionsNone')}
      </label>
      <p className="description">{t('product.frame.optionsHelp')}</p>
      {namesAFrame && (
        <>
          <label>
            <input type="checkbox" checked={fit === 'yes'} onChange={(e) => onChange(value, e.target.checked ? 'yes' : '')} />{' '}
            {t('product.frame.sizeIncluded')}
          </label>
          <p className="description">{t('product.frame.sizeIncludedHelp')}</p>
        </>
      )}
    </fieldset>
  )
}
