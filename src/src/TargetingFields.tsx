import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getProductTerms } from './api'
import { inTreeOrder } from './targeting'
import type { ProductTerm } from './types'
import { LoadFailed, Loading } from './ui'
import { useAsync } from './useAsync'
import { validateTargets } from './validation'

/**
 * The categories and tags of the `targeted` mode (ADR 361). The settings page and the setup
 * wizard both show it.
 */
export function TargetingFields({ categories, tags, onChange }: {
  categories: number[]
  tags: number[]
  onChange: (change: { targetCategories?: number[]; targetTags?: number[] }) => void
}) {
  const { t } = useTranslation()
  const { state, data, retry } = useAsync(getProductTerms)
  const error = validateTargets(categories, tags)

  if (state.status === 'failed') return <LoadFailed message={t('targeting.loadFailed')} onRetry={retry} />
  if (!data) return <Loading />

  return (
    <div className="seeonwall-targeting">
      <TermList
        label={t('targeting.categories')}
        help={t('targeting.categoriesHelp')}
        search={t('targeting.searchCategories')}
        empty={t('targeting.noCategories')}
        terms={inTreeOrder(data.categories)}
        selected={categories}
        onChange={(targetCategories) => onChange({ targetCategories })}
      />
      <TermList
        label={t('targeting.tags')}
        help={t('targeting.tagsHelp')}
        search={t('targeting.searchTags')}
        empty={t('targeting.noTags')}
        terms={data.tags.map((term) => ({ term, depth: 0 }))}
        selected={tags}
        onChange={(targetTags) => onChange({ targetTags })}
      />
      {error && <p className="seeonwall-targeting__error" role="alert">{t(error)}</p>}
    </div>
  )
}

function TermList({ label, help, search, empty, terms, selected, onChange }: {
  label: string
  help: string
  search: string
  empty: string
  terms: { term: ProductTerm; depth: number }[]
  selected: number[]
  onChange: (ids: number[]) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = q ? terms.filter(({ term }) => term.name.toLowerCase().includes(q)) : terms

  return (
    <fieldset className="seeonwall-targeting__list">
      <legend>{label}</legend>
      <p className="description">{help}</p>
      {terms.length === 0 ? <p className="description">{empty}</p> : (
        <>
          {terms.length > 10 && (
            <input type="search" className="regular-text" aria-label={search} placeholder={search} value={query} onChange={(e) => setQuery(e.target.value)} />
          )}
          <ul>
            {shown.map(({ term, depth }) => (
              <li key={term.id} style={{ paddingInlineStart: `${depth * 1.5}em` }}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.includes(term.id)}
                    onChange={(e) => onChange(e.target.checked ? [...selected, term.id] : selected.filter((id) => id !== term.id))}
                  />{' '}
                  {term.name} <span className="seeonwall-targeting__count">({term.count})</span>
                </label>
              </li>
            ))}
          </ul>
          {selected.length > 0 && <p className="description">{t('targeting.selected', { count: selected.length })}</p>}
        </>
      )}
    </fieldset>
  )
}
