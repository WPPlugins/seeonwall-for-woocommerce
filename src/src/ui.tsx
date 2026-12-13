import { useState } from 'react'
import type React from 'react'
import { Trans, useTranslation } from 'react-i18next'

/**
 * One row of a WordPress settings table: the label in the header cell, the control and its
 * description in the body cell. wp-admin styles `.form-table`, so no CSS of ours is involved.
 */
export function Row({ label, htmlFor, hidden, children }: { label?: string; htmlFor?: string; hidden?: boolean; children: React.ReactNode }) {
  return (
    <tr hidden={hidden}>
      <th scope="row">{label && (htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label)}</th>
      <td>{children}</td>
    </tr>
  )
}

/** A settings section: the `<h2>` + `.form-table` pair every WordPress settings screen uses. */
export function Section({ title, description, children }: { title: string; description?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <h2>{title}</h2>
      {description && <p className="description">{description}</p>}
      <table className="form-table" role="presentation">
        <tbody>{children}</tbody>
      </table>
    </>
  )
}

/** A feature in a card of `.seeonwall-features`. A feature that is on gets the accent border. */
export function Card({ title, level = 3, on, wide, children }: { title: string; level?: 2 | 3; on?: boolean; wide?: boolean; children: React.ReactNode }) {
  const Heading = level === 2 ? 'h2' : 'h3'
  return (
    <section className={`seeonwall-feature${wide ? ' seeonwall-feature--wide' : ''}${on ? ' is-on' : ''}`}>
      <Heading>{title}</Heading>
      {children}
    </section>
  )
}

/** A wp-admin notice. `inline` keeps it where it is written instead of at the top of the page. */
export function Notice({ kind, className, children }: { kind: 'error' | 'warning' | 'success' | 'info'; className?: string; children: React.ReactNode }) {
  return <div className={`notice notice-${kind} inline${className ? ` ${className}` : ''}`}>{children}</div>
}

/** An error notice that a screen reader reads out. */
export function ErrorNotice({ children }: { children: React.ReactNode }) {
  return <Notice kind="error"><p role="alert">{children}</p></Notice>
}

/** A failed load, with the Retry that starts it again. */
export function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <ErrorNotice>
      {message}{' '}
      <button type="button" className="button-link" onClick={onRetry}>{t('common.retry')}</button>
    </ErrorNotice>
  )
}

export function Loading({ className }: { className?: string }) {
  const { t } = useTranslation()
  return <p role="status" className={`seeonwall-loading${className ? ` ${className}` : ''}`}><span className="spinner is-active" aria-hidden="true" />{t('common.loading')}</p>
}

/**
 * A field's help: the first sentence, and the rest behind More. Most merchants need only the
 * first sentence, and the rest pushed the fields of a form apart.
 */
export function Hint({ text }: { text: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const parts = text.match(/^(.+?[.!?])\s+(\S[\s\S]*)$/)
  if (!parts) return <p className="description">{text}</p>
  return (
    <p className="description">
      {parts[1]}{' '}
      {open && <>{parts[2]}{' '}</>}
      <button type="button" className="button-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('common.less') : t('common.more')}
      </button>
    </p>
  )
}

/** A select over a table of options, each with the catalogue key of its label. */
export function OptionSelect<T extends string>({ id, value, options, disabled, onChange }: {
  id: string
  value: T
  options: readonly { value: T; labelKey: string }[]
  disabled?: boolean
  onChange: (value: T) => void
}) {
  const { t } = useTranslation()
  return (
    <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
      ))}
    </select>
  )
}

/**
 * The page links of a list. Nothing for a list of one page.
 *
 * aria-disabled, not disabled: a disabled button loses the focus, and in a dialog the focus
 * would leave the dialog.
 */
export function PaginationLinks({ page, pages, busy = false, onPage }: { page: number; pages: number; busy?: boolean; onPage: (page: number) => void }) {
  const { t } = useTranslation()
  if (pages <= 1) return null
  const link = (target: number, blocked: boolean, labelKey: string, mark: string) => (
    <button
      type="button"
      className={`button${blocked ? ' disabled' : ''}`}
      aria-disabled={blocked}
      aria-label={t(labelKey)}
      onClick={() => { if (!blocked) onPage(target) }}
    >
      {mark}
    </button>
  )
  return (
    <span className="pagination-links">
      {link(page - 1, page <= 1 || busy, 'products.prevPage', '‹')}
      <span className="paging-input"> {t('products.pageOf', { page, pages })} </span>
      {link(page + 1, page >= pages || busy, 'products.nextPage', '›')}
    </span>
  )
}

/**
 * A catalogue text with the privacy policy link.
 *
 * The catalogues name the link `<a>`. `<Trans>` parses the text as HTML, and `<link>` is a void
 * element there, so `<link>Privacy policy</link>` gives an empty link and bare text. The child is
 * necessary too: `<Trans>` keeps a self-closing element empty.
 */
export function PrivacyNote({ i18nKey }: { i18nKey: string }) {
  return (
    <p className="description">
      <Trans
        i18nKey={i18nKey}
        components={{ a: <a href="https://seeonwall.com/privacy" target="_blank" rel="noopener noreferrer">Privacy policy</a> }}
      />
    </p>
  )
}
