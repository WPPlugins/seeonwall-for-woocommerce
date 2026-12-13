import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { choiceOf, WHITE_EDGE } from './product/status'

const CHOICES = ['white', 'wrap', 'mirror', 'colour'] as const

/**
 * The sides of a print (ADR 341 section 14): a select, and a colour input for the choice Colour.
 * The product tab and the Settings tab show it. [value] is `wrap`, `mirror`, a colour `#rrggbb`,
 * or '' for Shop default, the first choice of a product.
 */
export function PrintEdgeField({ id, value, shopDefault, live, disabled, onChange }: {
  id: string
  value: string
  /** Adds the choice Shop default, which gives ''. */
  shopDefault?: boolean
  /** [onChange] gets each colour while the colour picker is open. Without it, only the last one. */
  live?: boolean
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  // A state, because the choice Colour can hold white. The select must not go to White then.
  const [colourChosen, setColourChosen] = useState(() => choiceOf(value) === 'colour')
  // The other choices come from [value], so a save that failed shows the stored choice again.
  const choice = colourChosen && value.startsWith('#') ? 'colour' : choiceOf(value)
  const colourInput = useRef<HTMLInputElement>(null)
  const colour = value.startsWith('#') ? value : '#000000'

  // React has no event for the end of a colour choice. The `change` event of the browser is it.
  useEffect(() => {
    const input = colourInput.current
    if (!input || live) return
    const commit = () => onChange(input.value)
    input.addEventListener('change', commit)
    return () => input.removeEventListener('change', commit)
  })

  const choose = (next: string) => {
    setColourChosen(next === 'colour')
    onChange(next === 'white' ? WHITE_EDGE : next === 'colour' ? colour : next)
  }

  return (
    <>
      <select id={id} value={choice} disabled={disabled} onChange={(e) => choose(e.target.value)}>
        {shopDefault && <option value="">{t('printEdge.shopDefault')}</option>}
        {CHOICES.map((key) => (
          <option key={key} value={key}>{t(`printEdge.${key}`)}</option>
        ))}
      </select>
      {choice === 'colour' && (
        <>
          {' '}
          <input
            ref={colourInput}
            type="color"
            defaultValue={colour}
            disabled={disabled}
            aria-label={t('printEdge.colour')}
            onChange={live ? (e) => onChange(e.target.value) : undefined}
          />
        </>
      )}
    </>
  )
}
