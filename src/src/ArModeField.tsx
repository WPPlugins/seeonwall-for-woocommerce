import { useTranslation } from 'react-i18next'
import type { ArMode, ArModeState } from './api'
import { arTrial } from './trial'

const AR_MODES: ArMode[] = ['2d', 'auto', 'ar', 'chosen']

/**
 * The trial text and the three choices of the 3D and AR setting (ADR 341 sections 3 and 4). The
 * Settings tab and the setup wizard show it. A choice saves at once through [onChange].
 */
export function ArModeField({ value, disabled, error, onChange }: {
  value: ArModeState
  disabled: boolean
  error: string | null
  onChange: (mode: ArMode) => void
}) {
  const { t, i18n } = useTranslation()
  const { planUrl } = window.seeonwallSettings
  const trial = arTrial(value)
  return (
    <>
      {trial === 'offer' && <p className="description">{t('ar.trialOffer')}</p>}
      {trial instanceof Date && (
        <p className="description">{t('ar.trialEnds', { date: trial.toLocaleDateString(i18n.language) })}</p>
      )}
      {trial === 'ended' && (
        <p className="description">
          {t('ar.paidOnly')}{planUrl && <>{' '}<a href={planUrl}>{t('ar.upgrade')}</a></>}
        </p>
      )}
      <fieldset>
        <legend className="screen-reader-text">{t('ar.title')}</legend>
        {AR_MODES.map((mode) => (
          <p key={mode}>
            <label>
              <input type="radio" name="seeonwall-ar-mode" checked={value.mode === mode} disabled={disabled}
                onChange={() => { if (value.mode !== mode) onChange(mode) }} />{' '}
              {t(`ar.mode.${mode}`)}
            </label>
            <br />
            <span className="description">{t(`ar.modeHelp.${mode}`)}</span>
          </p>
        ))}
      </fieldset>
      {error && <p className="description" role="alert">{error}</p>}
    </>
  )
}
