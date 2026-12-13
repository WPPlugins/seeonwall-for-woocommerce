import type { ArModeState } from './api'

/** The trial text of ADR 341 section 3: none, the offer, the end date of a running trial, or ended. 3D rooms use it too (ADR 344). */
export function arTrial({ includedInPlan, trialEndsAt }: Pick<ArModeState, 'includedInPlan' | 'trialEndsAt'>, now = Date.now()): null | 'offer' | Date | 'ended' {
  if (includedInPlan) return null
  if (trialEndsAt === null) return 'offer'
  const end = new Date(trialEndsAt)
  return end.getTime() > now ? end : 'ended'
}

/**
 * The light and the state of one feature on the Overview tab. Gallery walls have no trial.
 * A setting that is off is red before its trial is looked at.
 */
export function featureLight(on: boolean, trial: ReturnType<typeof arTrial> = null): ['red', 'off' | 'ended'] | ['yellow', Date] | ['green', 'on'] {
  if (!on) return ['red', 'off']
  if (trial === 'ended') return ['red', 'ended']
  if (trial instanceof Date) return ['yellow', trial]
  return ['green', 'on']
}
