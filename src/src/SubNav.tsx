function viewUrl(base: string | undefined, view: string): string {
  const url = new URL(base ?? window.location.href, window.location.href)
  if (view) url.searchParams.set('view', view)
  else url.searchParams.delete('view')
  return url.toString()
}

/**
 * The views inside one tab, in wp-admin's own sub-navigation: the `subsubsub` list that the
 * Posts and Plugins screens use above their tables. [base] is the URL of the tab.
 */
export function SubNav({ items, base, current, label }: {
  items: Array<{ key: string; label: string }>
  base: string | undefined
  current: string
  label: string
}) {
  return (
    <nav aria-label={label} className="seeonwall-subnav">
      <ul className="subsubsub">
        {items.map((item, i) => (
          <li key={item.key}>
            <a href={viewUrl(base, item.key)} className={item.key === current ? 'current' : undefined} aria-current={item.key === current ? 'page' : undefined}>
              {item.label}
            </a>
            {i < items.length - 1 && ' |'}
          </li>
        ))}
      </ul>
    </nav>
  )
}
