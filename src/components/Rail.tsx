import { useMemo } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useHubStore, selectByStatus, selectAllTags } from '../store/useHubStore.ts'
import { PROJECT_STATUSES } from '../lib/types.ts'
import { STATUS_META } from '../lib/format.ts'
import { gridRoots } from '../lib/grupos.ts'

/** Telas que usam a largura toda: o mapa do loop cabe inteiro a 1280 px só sem o trilho (04.3). */
export function semTrilho(pathname: string): boolean {
  return pathname.startsWith('/a/') || pathname === '/mapa'
}

export function Rail() {
  const { pathname } = useLocation()
  const data = useHubStore((s) => s.data)
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const activeStatus = params.get('status')
  const activeTag = params.get('tag')

  const byStatus = useMemo(() => selectByStatus(data), [data])
  const tags = useMemo(() => selectAllTags(data), [data])

  const go = (next: URLSearchParams) => navigate(`/?${next.toString()}`)
  const setFilter = (key: 'status' | 'tag', value: string | null) => {
    const next = new URLSearchParams(params)
    if (value == null || next.get(key) === value) next.delete(key)
    else next.set(key, value)
    go(next)
  }

  if (semTrilho(pathname)) return null

  const itemCls = (active: boolean) =>
    `flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-sm transition-colors ${
      active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-text'
    }`

  return (
    <aside className="hidden w-56 shrink-0 overflow-y-auto border-r border-border px-3 py-4 lg:block">
      <button onClick={() => navigate('/')} className={itemCls(!activeStatus && !activeTag)}>
        <span>Todos os projetos</span>
        <span className="text-xs opacity-60">{gridRoots(data.projects).length}</span>
      </button>

      <p className="mt-5 mb-1 px-2.5 text-xs font-semibold uppercase tracking-wide text-muted">Status</p>
      {PROJECT_STATUSES.map((st) => {
        const count = byStatus[st].length
        if (!count) return null
        return (
          <button key={st} onClick={() => setFilter('status', st)} className={itemCls(activeStatus === st)}>
            <span className="flex items-center gap-2">
              <span className="size-2 rounded-full" style={{ background: STATUS_META[st].color }} />
              {STATUS_META[st].label}
            </span>
            <span className="text-xs opacity-60">{count}</span>
          </button>
        )
      })}

      <p className="mt-5 mb-1 px-2.5 text-xs font-semibold uppercase tracking-wide text-muted">Tags</p>
      <div className="space-y-0.5">
        {tags.slice(0, 18).map(({ tag, count }) => (
          <button key={tag} onClick={() => setFilter('tag', tag)} className={itemCls(activeTag === tag)}>
            <span className="truncate">#{tag}</span>
            <span className="text-xs opacity-60">{count}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}
