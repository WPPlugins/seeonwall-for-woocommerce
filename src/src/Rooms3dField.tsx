import { useTranslation } from 'react-i18next'
import type { Rooms3dState } from './api'
import { arTrial } from './trial'

/**
 * The trial text and the switch of the 3D rooms setting (ADR 344 sections 3 and 4). The Settings
 * tab and the setup wizard show it. A change saves at once through [onChange].
 */
export function Rooms3dField({ value, disabled, error, onChange }: {
  value: Rooms3dState
  disabled: boolean
  error: string | null
  onChange: (enabled: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const { planUrl } = window.seeonwallSettings
  const trial = arTrial(value)
  return (
    <>
      {trial === 'offer' && <p className="description">{t('rooms3d.trialOffer')}</p>}
      {trial instanceof Date && (
        <p className="description">{t('rooms3d.trialEnds', { date: trial.toLocaleDateString(i18n.language) })}</p>
      )}
      {trial === 'ended' && (
        <p className="description">
          {t('rooms3d.premiumOnly')}{planUrl && <>{' '}<a href={planUrl}>{t('rooms3d.upgrade')}</a></>}
        </p>
      )}
      <p>
        <label>
          <input type="checkbox" checked={value.enabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{' '}
          {t('rooms3d.toggle')}
        </label>
      </p>
      {error && <p className="description" role="alert">{error}</p>}
    </>
  )
}
