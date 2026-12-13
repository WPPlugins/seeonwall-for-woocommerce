import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StartInRoomState, StartRoom } from './api'
import { Loading, LoadFailed } from './ui'

const OPTIONS = [['choice', false], ['room', true]] as const
const ROOM_TYPES = ['living_room', 'bedroom', 'office', 'hallway', 'dining_room', 'kids_room']

/**
 * The two choices of the first screen of the preview and, for a sample room, the room (ADR 422).
 * A choice saves at once through [onChange].
 */
export function StartInRoomField({ value, rooms, disabled, error, onChange, onRetryRooms }: {
  value: StartInRoomState
  /** Null until the list answers. */
  rooms: StartRoom[] | 'failed' | null
  disabled: boolean
  error: string | null
  onChange: (next: StartInRoomState) => void
  onRetryRooms: () => void
}) {
  const { t } = useTranslation()
  return (
    <>
      <fieldset>
        <legend className="screen-reader-text">{t('startInRoom.title')}</legend>
        {OPTIONS.map(([key, enabled]) => (
          <p key={key}>
            <label>
              <input type="radio" name="seeonwall-start-in-room" checked={value.enabled === enabled} disabled={disabled}
                onChange={() => { if (value.enabled !== enabled) onChange({ ...value, enabled }) }} />{' '}
              {t(`startInRoom.option.${key}`)}
            </label>
            <br />
            <span className="description">{t(`startInRoom.optionHelp.${key}`)}</span>
          </p>
        ))}
      </fieldset>
      {value.enabled && (
        <RoomPicker value={value.roomId} rooms={rooms} disabled={disabled} onRetry={onRetryRooms}
          onChange={(roomId) => { if (roomId !== value.roomId) onChange({ enabled: true, roomId }) }} />
      )}
      {error && <p className="description" role="alert">{error}</p>}
    </>
  )
}

/** The best room for each artwork, then the photo rooms of the shop. */
/** The rooms that show at first and after each Show more rooms: with the first tile, two rows of six. */
const ROOMS_PAGE = 11

function RoomPicker({ value, rooms, disabled, onChange, onRetry }: {
  value: string | null
  rooms: StartRoom[] | 'failed' | null
  disabled: boolean
  onChange: (roomId: string | null) => void
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const gone = value !== null && Array.isArray(rooms) && !rooms.some((room) => room.id === value)
  const [shown, setShown] = useState(ROOMS_PAGE)
  // The chosen room always shows, also when it is after the first rooms.
  const visible = Array.isArray(rooms) ? rooms.filter((room, i) => i < shown || room.id === value) : []
  return (
    <fieldset className="seeonwall-rooms">
      <legend className="screen-reader-text">{t('startInRoom.roomPick')}</legend>
      <p className="description">{t('startInRoom.pickHelp')}</p>
      {gone && <div className="notice notice-warning inline"><p>{t('startInRoom.roomGone')}</p></div>}
      {rooms === null && <Loading />}
      {rooms === 'failed' && <LoadFailed message={t('startInRoom.roomsLoadError')} onRetry={onRetry} />}
      <div className="seeonwall-rooms__grid">
        <label className={`seeonwall-rooms__tile${value === null ? ' is-selected' : ''}`}>
          <input type="radio" name="seeonwall-start-room" checked={value === null} disabled={disabled} onChange={() => onChange(null)} />
          <span className="seeonwall-rooms__auto" aria-hidden="true" />
          <span>{t('startInRoom.auto')}</span>
        </label>
        {visible.map((room) => (
          <label key={room.id} className={`seeonwall-rooms__tile${value === room.id ? ' is-selected' : ''}`}>
            <input type="radio" name="seeonwall-start-room" checked={value === room.id} disabled={disabled} onChange={() => onChange(room.id)} />
            <span className="seeonwall-rooms__media">
              <img src={room.thumbnailUrl} alt="" loading="lazy" className="seeonwall-rooms__thumb" />
              {room.wallColour && <span className="seeonwall-rooms__swatch" title={t('startInRoom.wallColour')} />}
            </span>
            <span>
              {room.name || t(`startInRoom.type.${ROOM_TYPES.includes(room.type) ? room.type : 'other'}`)}
              {room.wallColour && <span className="screen-reader-text">, {t('startInRoom.wallColour')}</span>}
            </span>
          </label>
        ))}
      </div>
      {Array.isArray(rooms) && rooms.length > shown && (
        <p><button type="button" className="button" onClick={() => setShown(shown + ROOMS_PAGE)}>{t('startInRoom.moreRooms')}</button></p>
      )}
    </fieldset>
  )
}
