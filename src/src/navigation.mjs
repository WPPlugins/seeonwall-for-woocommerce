/** Opens synchronously from the click handler so popup blockers retain the user gesture. */
export function openExternalPopup() {
  const popup = window.open('', '_blank')
  if (popup) popup.opener = null
  return popup
}

export function navigatePopup(popup, url) {
  if (popup.closed) throw new Error('popupClosed')
  popup.location.href = url
}
