import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getCartNote, saveCartNote } from '../api'
import { Hint, Loading, LoadFailed, Row } from '../ui'
import { useRemoteToggle } from '../useRemoteToggle'

/** The server keeps at most 500 characters (ADR 417). */
const MAX_CART_NOTE_LENGTH = 500

/**
 * The message that the preview shows when the shopper presses Add to cart (ADR 417). The backend
 * keeps it for the shop, so it saves with its own button, not with the button settings.
 */
export function CartNoteRow() {
  const { t } = useTranslation()
  const { value, saving, error, loadFailed, toggle, retry } = useRemoteToggle(getCartNote, saveCartNote, t('orders.saveError'))

  return (
    <Row label={t('button.cartNote')} htmlFor="seeonwall-cart-note">
      {loadFailed && <LoadFailed message={t('errors.loadCartNote')} onRetry={retry} />}
      {!loadFailed && value === null && <Loading />}
      {value && <NoteEditor key={value.note ?? ''} stored={value.note ?? ''} saving={saving} onSave={(note) => void toggle(note)} />}
      <Hint text={t('button.cartNoteHint')} />
      {error && <p className="description" role="alert">{error}</p>}
    </Row>
  )
}

/** Keyed by the stored note, so a save starts the draft again from what the server kept. */
function NoteEditor({ stored, saving, onSave }: { stored: string; saving: boolean; onSave: (note: string | null) => void }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(stored)
  return (
    <>
      <textarea
        id="seeonwall-cart-note"
        className="large-text"
        rows={3}
        maxLength={MAX_CART_NOTE_LENGTH}
        value={draft}
        disabled={saving}
        onChange={(e) => setDraft(e.target.value)}
      />
      <p>
        <button type="button" className="button" disabled={saving || draft.trim() === stored} onClick={() => onSave(draft.trim() || null)}>
          {saving ? t('common.saving') : t('button.cartNoteSave')}
        </button>
      </p>
    </>
  )
}
