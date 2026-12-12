import { useMemo, useState } from 'react'
import { useHubStore, selectAllLinks } from '../store/useHubStore.ts'
import { useLocalStore } from '../store/useLocalStore.ts'
import { LinkRow } from '../components/LinkRow.tsx'
import { LINK_TYPES } from '../lib/types.ts'
import { LINK_ICON, LINK_LABEL } from '../lib/format.ts'
import { ganchos } from '../lib/nuvem/ganchos.ts'

type GroupMode = 'project' | 'type'

export default function LinksView() {
  const data = useHubStore((s) => s.data)
  const pinned = useLocalStore((s) => s.pinnedLinks)
  // modo nuvem: o endereço de cada link vem da tabela `links` (o dado chega com url ""); local: o do dado
  const enderecoDe = ganchos.useEnderecoDeLink()
  const allLinks = useMemo(() => selectAllLinks(data).map((l) => ({ ...l, url: enderecoDe(l) })), [data, enderecoDe])
  const [group, setGroup] = useState<GroupMode>('project')
  const [q, setQ] = useState('')
  const [typeFilter, setTypeFilter] = useState<string>('')

  const filtered = useMemo(() => {
    let list = allLinks
    if (typeFilter) list = list.filter((l) => l.type === typeFilter)
    if (q.trim()) {
      const s = q.toLowerCase()
      list = list.filter(
        (l) =>
          l.label.toLowerCase().includes(s) ||
          l.projectName.toLowerCase().includes(s) ||
          (l.paiName ?? '').toLowerCase().includes(s) ||
          l.url.toLowerCase().includes(s),
      )
    }
    return list
  }, [allLinks, q, typeFilter])

  const pinnedLinks = filtered.filter((l) => pinned.includes(l.id))

  const groups = useMemo(() => {
    const m = new Map<string, typeof filtered>()
    for (const l of filtered) {
      const key = group === 'project' ? (l.paiName ? `${l.paiName} › ${l.projectName}` : l.projectName) : LINK_LABEL[l.type]
      if (!m.has(key)) m.set(key, [])
      m.get(key)!.push(l)
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length)
  }, [filtered, group])

  const openAll = (links: typeof filtered) => {
    links
      .filter((l) => l.url) // modo nuvem: link sem endereço não abre uma aba em branco
      .slice(0, 12)
      .forEach((l) => window.open(l.url, '_blank', 'noopener'))
  }

  const typeCounts = useMemo(() => {
    const m: Record<string, number> = {}
    for (const l of allLinks) m[l.type] = (m[l.type] ?? 0) + 1
    return m
  }, [allLinks])

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold">Links</h1>
        <span className="text-sm text-muted">{allLinks.length} no total</span>
        <div className="ml-auto flex items-center gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filtrar links…"
            className="rounded-lg border border-border bg-surface px-3 py-1.5 text-sm"
          />
          <div className="flex rounded-lg border border-border p-0.5 text-xs">
            <button
              onClick={() => setGroup('project')}
              className={`rounded px-2 py-1 ${group === 'project' ? 'bg-accent-soft text-accent' : 'text-muted'}`}
            >
              por projeto
            </button>
            <button
              onClick={() => setGroup('type')}
              className={`rounded px-2 py-1 ${group === 'type' ? 'bg-accent-soft text-accent' : 'text-muted'}`}
            >
              por tipo
            </button>
          </div>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap gap-1.5">
        <button
          onClick={() => setTypeFilter('')}
          className={`rounded-md px-2 py-1 text-xs ${!typeFilter ? 'bg-accent text-white' : 'bg-surface-2 text-muted'}`}
        >
          todos
        </button>
        {LINK_TYPES.filter((t) => typeCounts[t]).map((t) => (
          <button
            key={t}
            onClick={() => setTypeFilter(typeFilter === t ? '' : t)}
            className={`rounded-md px-2 py-1 text-xs ${typeFilter === t ? 'bg-accent text-white' : 'bg-surface-2 text-muted'}`}
          >
            {LINK_ICON[t]} {LINK_LABEL[t]} {typeCounts[t]}
          </button>
        ))}
      </div>

      {pinnedLinks.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold text-muted">📌 Favoritos</h2>
          <div className="space-y-2">
            {pinnedLinks.map((l) => (
              <LinkRow key={l.id} link={l} showProject />
            ))}
          </div>
        </section>
      )}

      <div className="space-y-6">
        {groups.map(([name, links]) => (
          <section key={name}>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                {name} <span className="font-normal text-muted">{links.length}</span>
              </h2>
              <button onClick={() => openAll(links)} className="text-xs text-accent hover:underline">
                abrir todos ↗
              </button>
            </div>
            <div className="space-y-2">
              {links.map((l) => (
                <LinkRow key={l.id} link={l} showProject={group === 'type'} />
              ))}
            </div>
          </section>
        ))}
        {groups.length === 0 && <p className="py-10 text-center text-sm text-muted">Nenhum link encontrado.</p>}
      </div>
    </div>
  )
}
