import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useHubStore, selectAllTasks } from '../store/useHubStore.ts'
import { Kanban } from '../components/Kanban.tsx'
import { dueState } from '../lib/format.ts'
import { isPaused, labelOf, rolledProjects } from '../lib/grupos.ts'

export default function BoardView() {
  const data = useHubStore((s) => s.data)
  const [params, setParams] = useSearchParams()

  const projectFilter = params.get('project')
  const tagFilter = params.get('tag')
  const dueFilter = params.get('due') // 'week' | 'overdue'
  const blockedOnly = params.get('blocked') === '1'

  const allTasks = useMemo(() => selectAllTasks(data), [data])

  const tasks = useMemo(() => {
    let list = allTasks
    if (projectFilter) {
      // filtrar por um projeto-pai traz também as tasks dos subprojetos (rolledProjects)
      const root = data.projects.find((p) => p.id === projectFilter)
      const ids = new Set(root ? rolledProjects(data.projects, root).map((p) => p.id) : [projectFilter])
      list = list.filter((t) => ids.has(t.projectId))
    }
    if (tagFilter) {
      const ids = new Set(data.projects.filter((p) => p.tags.includes(tagFilter)).map((p) => p.id))
      list = list.filter((t) => ids.has(t.projectId))
    }
    if (dueFilter === 'overdue') list = list.filter((t) => dueState(t.due) === 'overdue' && t.status !== 'done')
    if (dueFilter === 'week') list = list.filter((t) => ['overdue', 'soon'].includes(dueState(t.due) ?? '') && t.status !== 'done')
    if (blockedOnly) list = list.filter((t) => t.status === 'blocked')
    return list
  }, [allTasks, data.projects, projectFilter, tagFilter, dueFilter, blockedOnly])

  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value == null || next.get(key) === value) next.delete(key)
    else next.set(key, value)
    setParams(next)
  }

  const anyFilter = projectFilter || tagFilter || dueFilter || blockedOnly
  const chip = (active: boolean) =>
    `rounded-lg border px-2.5 py-1 text-xs transition-colors ${
      active ? 'border-accent bg-accent-soft text-accent' : 'border-border text-muted hover:text-text'
    }`

  return (
    <div className="mx-auto max-w-[1500px] px-5 py-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-xl font-bold">Board global</h1>
        <span className="text-sm text-muted">{tasks.length} tasks</span>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select
            value={projectFilter ?? ''}
            onChange={(e) => set('project', e.target.value || null)}
            className="rounded-lg border border-border bg-surface px-2 py-1 text-xs"
          >
            <option value="">Todos os projetos</option>
            {[...data.projects]
              .filter((p) => !isPaused(p))
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.pai ? `↳ ${labelOf(p)}` : p.name}
                </option>
              ))}
          </select>
          <button onClick={() => set('due', 'week')} className={chip(dueFilter === 'week')}>
            ⏰ Esta semana
          </button>
          <button onClick={() => set('due', 'overdue')} className={chip(dueFilter === 'overdue')}>
            🔴 Atrasadas
          </button>
          <button onClick={() => set('blocked', blockedOnly ? null : '1')} className={chip(blockedOnly)}>
            ✕ Bloqueadas
          </button>
          {anyFilter && (
            <button onClick={() => setParams(new URLSearchParams())} className="text-xs text-accent hover:underline">
              limpar
            </button>
          )}
        </div>
      </div>

      {tagFilter && (
        <div className="mb-3 text-xs text-muted">
          Filtrando por tag <span className="text-accent">#{tagFilter}</span> ·{' '}
          <button onClick={() => set('tag', null)} className="underline">
            remover
          </button>
        </div>
      )}

      <Kanban tasks={tasks} showProject />
    </div>
  )
}
