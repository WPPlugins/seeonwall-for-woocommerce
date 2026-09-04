/** Client-side guardrails; the API remains the final authority. */
export function validateButtonSettings(settings) {
  const radius = Number(settings.borderRadius)
  if (settings.borderRadius !== '' && (!Number.isFinite(radius) || radius < 0)) {
    return 'errors.invalidRadius'
  }

  const frame = Number(settings.frameDefaultCm)
  if (settings.frameDefaultCm !== '' && (!Number.isFinite(frame) || frame < 0 || frame > 10)) {
    return 'errors.invalidFrameWidth'
  }

  const textFields = [settings.textEn, settings.textPl, settings.textDe, settings.textEs, settings.textFr, settings.textIt, settings.textPt, settings.textNl, settings.textSv]
  if (textFields.some((text) => text.length > 120)) return 'errors.invalidButtonText'
  return null
}
