import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useHubStore, selectProject } from '../store/useHubStore.ts'
import { StatusBadge } from '../components/StatusBadge.tsx'
import { ProgressBar } from '../components/ProgressBar.tsx'
import { Tag } from '../components/Tag.tsx'
import { LinkRow } from '../components/LinkRow.tsx'
import { TaskList } from '../components/TaskList.tsx'
import { Kanban } from '../components/Kanban.tsx'
import { AddTaskForm, AddLinkForm } from '../components/AddForms.tsx'
import { effectiveStatus, relativeTime } from '../lib/format.ts'
import {
  childrenOf,
  isOpen,
  labelOf,
  oficinasQueUsa,
  parentOf,
  rolledProgress,
  rolledTasks,
  taskGroups,
  usadaPorProjetos,
} from '../lib/grupos.ts'

export default function ProjectDetail() {
  const { id } = useParams()
  const data = useHubStore((s) => s.data)
  const apiAvailable = useHubStore((s) => s.apiAvailable)
  const project = useMemo(() => (id ? selectProject(data, id) : undefined), [data, id])
  const [view, setView] = useState<'list' | 'board'>('list')
  const [copied, setCopied] = useState(false)

  if (!project) {
    return (
      <div className="p-10 text-center">
        <p className="text-muted">Projeto não encontrado.</p>
        <Link to="/" className="mt-2 inline-block text-accent hover:underline">
          ← voltar
        </Link>
      </div>
    )
  }

  const all = data.projects
  const pai = parentOf(all, project)
  const filhos = childrenOf(all, project)
  const tasks = rolledTasks(all, project)
  const groups = taskGroups(all, project)
  const openTasks = tasks.filter(isOpen).length
  const usa = project.tipo !== 'oficina' && !project.pai ? oficinasQueUsa(all, project) : []
  const usadaPor = project.tipo === 'oficina' ? usadaPorProjetos(all, project) : []
  const agrupado = groups.length > 1 || groups.some((g) => g.childId)
  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(project.file)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      /* noop */
    }
  }

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-6">
      <Link to={pai ? `/p/${pai.id}` : '/'} className="text-sm text-muted hover:text-accent">
        {pai ? `← ${pai.name}` : '← projetos'}
      </Link>

      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold">{project.name}</h1>
            <StatusBadge status={effectiveStatus(project)} />
          </div>
          {project.owner && <p className="mt-1 text-sm text-muted">Responsável: {project.owner}</p>}
        </div>
        <div className="text-right text-xs text-muted">
          <div>atualizado {relativeTime(project.lastTouched)}</div>
          <button onClick={copyPath} className="mt-1 rounded-md border border-border px-2 py-1 hover:text-text" title={project.file}>
            {copied ? '✓ path copiado' : '📋 copiar path da memória'}
          </button>
        </div>
      </div>

      {project.status === 'paused' && (
        <div
          className="mt-4 rounded-lg border border-border bg-surface-2/60 p-3 text-sm text-muted"
          data-testid="faixa-pausado"
        >
          ⏸ Pausado{project.pausadoDesde ? ` desde ${project.pausadoDesde}` : ''}. As tasks abaixo não entram no board nem
          nas contagens.
          {project.docRetomada && (
            <>
              {' '}
              Para retomar: <code>{project.docRetomada}</code>
            </>
          )}
        </div>
      )}

      {project.description && <p className="mt-4 max-w-2xl text-[15px] leading-relaxed">{project.description}</p>}

      {(usa.length > 0 || usadaPor.length > 0) && (
        <p className="mt-3 text-sm text-muted" data-testid="oficina-relacao">
          {usa.length > 0 && (
            <>
              usa:{' '}
              {usa.map((o, i) => (
                <span key={o.id}>
                  {i > 0 && ', '}
                  <Link to={`/p/${o.id}`} className="text-accent hover:underline">
                    {labelOf(o)}
                  </Link>
                </span>
              ))}
            </>
          )}
          {usadaPor.length > 0 && (
            <>
              usada por:{' '}
              {usadaPor.map((o, i) => (
                <span key={o.id}>
                  {i > 0 && ', '}
                  <Link to={`/p/${o.id}`} className="text-accent hover:underline">
                    {labelOf(o)}
                  </Link>
                </span>
              ))}
            </>
          )}
        </p>
      )}

      <div className="mt-4 max-w-sm">
        <ProgressBar value={rolledProgress(all, project)} mode={project.progressMode} />
      </div>

      {project.tags.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {project.tags.map((t) => (
            <Link key={t} to={`/?tag=${encodeURIComponent(t)}`}>
              <Tag>{t}</Tag>
            </Link>
          ))}
        </div>
      )}

      {project.warnings.length > 0 && (
        <div className="mt-4 rounded-lg border border-[color-mix(in_srgb,var(--color-st-wip)_40%,var(--border))] bg-[color-mix(in_srgb,var(--color-st-wip)_10%,transparent)] p-3 text-xs text-muted">
          {project.warnings.map((w, i) => (
            <div key={i}>⚠️ {w}</div>
          ))}
        </div>
      )}

      {filhos.length > 0 && (
        <section className="mt-8" data-testid="subprojetos">
          <h2 className="mb-3 text-lg font-semibold">
            Subprojetos <span className="text-sm font-normal text-muted">{filhos.length}</span>
          </h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {filhos.map((c) => {
              const open = c.tasks.filter(isOpen).length
              return (
                <Link
                  key={c.id}
                  to={`/p/${c.id}`}
                  data-testid={`filho-${c.id}`}
                  className={`rounded-lg border border-border bg-surface p-3 text-sm transition-colors hover:border-accent/60 ${
                    c.status === 'paused' ? 'opacity-70' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{labelOf(c)}</span>
                    <StatusBadge status={effectiveStatus(c)} />
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    📋 {open} aberta{open !== 1 ? 's' : ''} · 🔗 {c.links.length}
                  </div>
                </Link>
              )
            })}
          </div>
        </section>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-[1.4fr_1fr]">
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">
              Tasks <span className="text-sm font-normal text-muted">{openTasks} abertas</span>
            </h2>
            <div className="flex rounded-lg border border-border p-0.5 text-xs">
              <button
                onClick={() => setView('list')}
                className={`rounded px-2 py-1 ${view === 'list' ? 'bg-accent-soft text-accent' : 'text-muted'}`}
              >
                Lista
              </button>
              <button
                onClick={() => setView('board')}
                className={`rounded px-2 py-1 ${view === 'board' ? 'bg-accent-soft text-accent' : 'text-muted'}`}
              >
                Board
              </button>
            </div>
          </div>

          {tasks.length === 0 ? (
            <p className="text-sm text-muted">Sem tasks neste projeto.</p>
          ) : view === 'list' ? (
            agrupado ? (
              <div className="space-y-5">
                {groups.map((g) => (
                  <div key={g.key} data-testid={`grupo-${g.key}`}>
                    <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-muted">
                      {g.childId ? (
                        <Link to={`/p/${g.childId}`} className="hover:text-accent">
                          {g.label}
                        </Link>
                      ) : (
                        g.label
                      )}
                      <span className="font-normal">{g.tasks.filter(isOpen).length} abertas</span>
                    </h3>
                    <TaskList tasks={g.tasks} />
                  </div>
                ))}
              </div>
            ) : (
              <TaskList tasks={tasks} />
            )
          ) : (
            <Kanban tasks={tasks} compact showProject={filhos.length > 0} />
          )}

          <AddTaskForm projectId={project.id} disabled={!apiAvailable} />
        </section>

        <section>
          <h2 className="mb-3 text-lg font-semibold">
            Links <span className="text-sm font-normal text-muted">{project.links.length}</span>
          </h2>
          {project.links.length === 0 ? (
            <p className="text-sm text-muted">Sem links cadastrados.</p>
          ) : (
            <div className="space-y-2">
              {project.links.map((l) => (
                <LinkRow key={l.id} link={l} />
              ))}
            </div>
          )}
          <AddLinkForm projectId={project.id} disabled={!apiAvailable} />
        </section>
      </div>
    </div>
  )
}
