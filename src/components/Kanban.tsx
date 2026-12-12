import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import type { HubTask, TaskStatus } from '../lib/types.ts'
import { TASK_STATUSES } from '../lib/types.ts'
import { TASK_META, dueState, formatDue, DUE_COLOR } from '../lib/format.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { api } from '../lib/api.ts'
import { somenteNoPc } from '../lib/tarefa.ts'
import { DONE_PAGE, clampTitulo, origemDaTask, recentDone } from '../lib/board.ts'
import { VencidaAcoes } from './VencidaAcoes.tsx'

const COLUMN_LABEL: Record<TaskStatus, string> = {
  todo: 'A fazer',
  doing: 'Fazendo',
  done: 'Feito',
  blocked: 'Bloqueado',
}

function Card({ task, showProject, overlay }: { task: HubTask; showProject?: boolean; overlay?: boolean }) {
  const soPc = somenteNoPc(task)
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, disabled: soPc })
  const projects = useHubStore((s) => s.data.projects)
  const ds = dueState(task.due)
  const origem = origemDaTask(projects, task)
  // O rótulo do filho/sub aparece mesmo sem `showProject` (board do detalhe do pai).
  const isSub = origem !== task.projectName
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      data-testid={`card-task-${task.id}`}
      title={soPc ? 'Só dá para mudar no PC (o título tem um link ou um dado protegido)' : undefined}
      className={`${soPc ? '' : 'cursor-grab active:cursor-grabbing'} touch-none rounded-lg border border-border bg-surface p-2.5 text-sm shadow-[var(--shadow)] ${
        isDragging ? 'opacity-40' : ''
      }`}
      style={{ borderLeft: `3px solid ${TASK_META[task.status].color}` }}
    >
      {/* título longo (ex.: texto de diário) é cortado em 3 linhas e 280 caracteres; o texto inteiro está no hover */}
      <div className="line-clamp-3 break-words leading-snug" title={task.title}>
        {clampTitulo(task.title)}
      </div>
      <div className="mt-1.5 flex items-center gap-2 text-xs text-muted">
        {soPc && <span data-testid="so-no-pc-tarefa" className="rounded bg-surface-2 px-1.5 py-0.5 font-medium">só no PC</span>}
        {(showProject || isSub) && (
          <Link
            to={`/p/${task.projectId}`}
            className="truncate hover:text-accent"
            data-testid="card-origem"
            onClick={(e) => e.stopPropagation()}
          >
            {showProject ? origem : origem.slice(origem.lastIndexOf('› ') + 2)}
          </Link>
        )}
        {task.due && (
          <span className="ml-auto tabular-nums" style={{ color: ds ? DUE_COLOR[ds] : undefined }}>
            {formatDue(task.due)}
          </span>
        )}
      </div>
      {!overlay && <VencidaAcoes task={task} className="mt-1.5" />}
    </div>
  )
}

function Column({
  status,
  tasks,
  total,
  showProject,
  fechada,
  aberta,
  onToggle,
  onMais,
}: {
  status: TaskStatus
  /** Cards a desenhar (na coluna «Feito» fechada: nenhum; aberta: só a página atual). */
  tasks: HubTask[]
  /** Quantas tasks existem na coluna (o número do cabeçalho). */
  total: number
  showProject?: boolean
  /** Coluna «Feito» do board leve: cabeçalho clicável. */
  fechada?: boolean
  aberta?: boolean
  onToggle?: () => void
  onMais?: () => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status })
  const colapsavel = fechada !== undefined
  const restam = total - tasks.length
  return (
    <div
      ref={setNodeRef}
      data-testid={`coluna-${status}`}
      className={`flex flex-col gap-2 rounded-xl border p-2.5 transition-colors ${
        colapsavel && !aberta ? 'min-h-[44px]' : 'min-h-[120px]'
      } ${isOver ? 'border-accent bg-accent-soft/40' : 'border-border bg-surface-2/40'}`}
    >
      {colapsavel ? (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!!aberta}
          data-testid="feito-toggle"
          className="flex items-center justify-between px-1 text-left text-xs font-semibold uppercase tracking-wide hover:text-accent"
        >
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: TASK_META[status].color }} />
            {`${COLUMN_LABEL[status]} · ${total}`}
          </span>
          <span className="text-muted" aria-hidden="true">
            {aberta ? '▾' : '▸'}
          </span>
        </button>
      ) : (
        <div className="flex items-center justify-between px-1 text-xs font-semibold uppercase tracking-wide">
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: TASK_META[status].color }} />
            {COLUMN_LABEL[status]}
          </span>
          <span className="text-muted">{total}</span>
        </div>
      )}
      {tasks.map((t) => (
        <Card key={t.id} task={t} showProject={showProject} />
      ))}
      {colapsavel && aberta && restam > 0 && (
        <button
          type="button"
          onClick={onMais}
          data-testid="feito-mais"
          className="rounded-lg border border-border px-2 py-1 text-xs text-muted transition-colors hover:border-accent hover:text-accent"
        >
          mais {DONE_PAGE} <span className="text-muted">({restam} restam)</span>
        </button>
      )}
    </div>
  )
}

export function Kanban({
  tasks,
  showProject = false,
  compact = false,
  doneCollapsed = true,
}: {
  tasks: HubTask[]
  showProject?: boolean
  compact?: boolean
  /** «Feito» vem fechado (só o número); clicar abre as 20 mais recentes + «mais 20». Padrão: fechado. */
  doneCollapsed?: boolean
}) {
  const setLocal = useHubStore((s) => s.setTaskStatusLocal)
  const apiAvailable = useHubStore((s) => s.apiAvailable)
  const refresh = useHubStore((s) => s.refresh)
  const projects = useHubStore((s) => s.data.projects)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [doneOpen, setDoneOpen] = useState(false)
  const [doneShown, setDoneShown] = useState(DONE_PAGE)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  )

  const byCol = (st: TaskStatus) => tasks.filter((t) => t.status === st)
  const doneRecent = useMemo(() => recentDone(tasks, projects), [tasks, projects])
  const active = tasks.find((t) => t.id === activeId)

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id))
  const onDragEnd = async (e: DragEndEvent) => {
    setActiveId(null)
    const overId = e.over?.id
    if (!overId) return
    const next = String(overId) as TaskStatus
    if (!TASK_STATUSES.includes(next)) return
    const task = tasks.find((t) => t.id === e.active.id)
    if (!task || task.status === next || somenteNoPc(task)) return
    setLocal(task.projectId, task.id, next) // otimista (S5.3)
    if (apiAvailable) {
      try {
        await api.patchTask({ projectId: task.projectId, taskId: task.id, tituloEsperado: task.title, status: next })
        await refresh()
      } catch {
        /* mantém otimista */
      }
    }
  }

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className={`grid gap-3 ${compact ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'}`}>
        {TASK_STATUSES.map((st) =>
          st === 'done' && doneCollapsed ? (
            <Column
              key={st}
              status={st}
              total={doneRecent.length}
              tasks={doneOpen ? doneRecent.slice(0, doneShown) : []}
              showProject={showProject}
              fechada={!doneOpen}
              aberta={doneOpen}
              onToggle={() => {
                setDoneOpen((o) => !o)
                setDoneShown(DONE_PAGE)
              }}
              onMais={() => setDoneShown((n) => n + DONE_PAGE)}
            />
          ) : (
            <Column key={st} status={st} tasks={byCol(st)} total={byCol(st).length} showProject={showProject} />
          ),
        )}
      </div>
      <DragOverlay>{active ? <Card task={active} showProject={showProject} overlay /> : null}</DragOverlay>
    </DndContext>
  )
}
