import { Link } from 'react-router-dom'
import type { HubTask, TaskStatus } from '../lib/types.ts'
import { TASK_META, dueState, formatDue, DUE_COLOR } from '../lib/format.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { api } from '../lib/api.ts'
import { somenteNoPc } from '../lib/tarefa.ts'
import { SoNoPc } from './nuvem/SoNoPc.tsx'
import { VencidaAcoes } from './VencidaAcoes.tsx'

const NEXT: Record<TaskStatus, TaskStatus> = {
  todo: 'doing',
  doing: 'done',
  done: 'todo',
  blocked: 'todo',
}

export function TaskList({ tasks, showProject = false }: { tasks: HubTask[]; showProject?: boolean }) {
  const setLocal = useHubStore((s) => s.setTaskStatusLocal)
  const apiAvailable = useHubStore((s) => s.apiAvailable)
  const refresh = useHubStore((s) => s.refresh)

  const cycle = async (t: HubTask) => {
    if (somenteNoPc(t)) return
    const next = NEXT[t.status]
    setLocal(t.projectId, t.id, next) // otimista
    if (apiAvailable) {
      try {
        await api.patchTask({ projectId: t.projectId, taskId: t.id, tituloEsperado: t.title, status: next })
        await refresh()
      } catch {
        /* mantém otimista */
      }
    }
  }

  const ordered = [...tasks].sort((a, b) => {
    const w = { blocked: 0, doing: 1, todo: 2, done: 3 }
    return w[a.status] - w[b.status]
  })

  return (
    <ul className="space-y-1.5">
      {ordered.map((t) => {
        const ds = dueState(t.due)
        const done = t.status === 'done'
        return (
          <li
            key={t.id}
            className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2"
          >
            <button
              onClick={() => cycle(t)}
              disabled={somenteNoPc(t)}
              className="grid size-5 shrink-0 place-items-center rounded-md border text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                borderColor: TASK_META[t.status].color,
                background: done ? TASK_META[t.status].color : 'transparent',
                color: done ? '#fff' : TASK_META[t.status].color,
              }}
              title={
                somenteNoPc(t) ? 'Só dá para mudar no PC (o título tem um link ou um dado protegido)' : `${TASK_META[t.status].label} — clique para avançar`
              }
              aria-label={`Status: ${TASK_META[t.status].label}`}
            >
              {done ? '✓' : t.status === 'doing' ? '◐' : t.status === 'blocked' ? '✕' : ''}
            </button>
            <div className="min-w-0 flex-1">
              <span className={`text-sm ${done ? 'text-muted line-through' : ''}`}>
                {t.title}
                {showProject && (
                  <Link to={`/p/${t.projectId}`} className="ml-2 text-xs text-accent hover:underline">
                    {t.projectName}
                  </Link>
                )}
              </span>
              {somenteNoPc(t) && <SoNoPc className="ml-2">esta tarefa só se muda no PC (o título tem um link ou um dado protegido)</SoNoPc>}
              <VencidaAcoes task={t} className="mt-1" />
            </div>
            {t.due && (
              <span className="shrink-0 text-xs tabular-nums" style={{ color: ds ? DUE_COLOR[ds] : undefined }}>
                {formatDue(t.due)}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
