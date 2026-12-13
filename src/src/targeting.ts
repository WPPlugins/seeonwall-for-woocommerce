import type { ProductTerm } from './types'

/** Each category after its parent, with its depth. A category whose parent is not listed goes to the top. */
export function inTreeOrder(terms: ProductTerm[]): { term: ProductTerm; depth: number }[] {
  const ids = new Set(terms.map((term) => term.id))
  const children = new Map<number, ProductTerm[]>()
  for (const term of terms) {
    const parent = ids.has(term.parent) ? term.parent : 0
    const siblings = children.get(parent)
    if (siblings) siblings.push(term)
    else children.set(parent, [term])
  }
  const out: { term: ProductTerm; depth: number }[] = []
  const walk = (parent: number, depth: number) => {
    for (const term of children.get(parent) ?? []) {
      out.push({ term, depth })
      walk(term.id, depth + 1)
    }
  }
  walk(0, 0)
  return out
}
