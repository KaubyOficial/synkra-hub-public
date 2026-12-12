import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import type { HubProject } from '../lib/types.ts'
import { StatusBadge } from './StatusBadge.tsx'
import { ProgressBar } from './ProgressBar.tsx'
import { Tag } from './Tag.tsx'
import { effectiveStatus, relativeTime, dueState } from '../lib/format.ts'
import type { ApPendenciasProjeto } from '../lib/autopilot.ts'
import {
  childrenOf,
  isOpen,
  labelOf,
  oficinasQueUsa,
  parentOf,
  rolledProgress,
  rolledTasks,
  usadaPorProjetos,
} from '../lib/grupos.ts'

export function ProjectCard({
  project,
  compact = false,
  pendencias,
  all,
}: {
  project: HubProject
  compact?: boolean
  /**
   * EPIC 07 · 07.1: todos os projetos do hub. Com isto o card soma as tasks dos subprojetos («N subprojetos»),
   * mostra «usa: …» (negócio) / «usada por: …» (oficina) e «em <pai>» (subprojeto). Sem isto, card simples.
   */
  all?: HubProject[]
  /** Épico 05 · 05.5: as pendências abertas deste projeto no PENDENCIAS.md (só leitura) */
  pendencias?: ApPendenciasProjeto | null
}) {
  const filhos = all ? childrenOf(all, project) : []
  const tasks = all ? rolledTasks(all, project) : project.tasks
  const openTasks = tasks.filter(isOpen).length
  const overdue = tasks.filter((t) => isOpen(t) && dueState(t.due) === 'overdue').length
  const progress = all ? rolledProgress(all, project) : project.progress
  const pai = all ? parentOf(all, project) : undefined
  const usa = all && project.tipo !== 'oficina' && !project.pai ? oficinasQueUsa(all, project) : []
  const usadaPor = all && project.tipo === 'oficina' ? usadaPorProjetos(all, project) : []
  const paused = project.status === 'paused'

  return (
    <motion.div layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
      <Link
        to={`/p/${project.id}`}
        className={`block h-full rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow)] transition-all hover:-translate-y-0.5 hover:border-accent/60 ${
          paused ? 'opacity-70' : ''
        }`}
        data-testid={`card-${project.id}`}
      >
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 flex-1 truncate font-semibold leading-tight">{pai ? labelOf(project) : project.name}</h3>
          <StatusBadge status={effectiveStatus(project)} />
        </div>

        {pai && (
          <p className="mt-0.5 text-xs text-muted" data-testid={`pai-${project.id}`}>
            ↳ em {pai.name}
          </p>
        )}

        {paused && (
          <p className="mt-1 text-xs text-muted" data-testid={`pausado-${project.id}`}>
            ⏸ pausado{project.pausadoDesde ? ` desde ${project.pausadoDesde}` : ''}
            {project.docRetomada ? ` · retomar: ${project.docRetomada}` : ''}
          </p>
        )}

        {!compact && project.description && (
          <p className="mt-1.5 line-clamp-2 text-sm text-muted">{project.description}</p>
        )}

        <div className="mt-3">
          <ProgressBar value={progress} mode={project.progressMode} />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted">
          <span title="tasks em aberto">📋 {openTasks} aberta{openTasks !== 1 ? 's' : ''}</span>
          {filhos.length > 0 && (
            <span title="subprojetos dentro deste projeto" data-testid={`filhos-${project.id}`}>
              🗂 {filhos.length} subprojeto{filhos.length !== 1 ? 's' : ''}
            </span>
          )}
          <span title="links">🔗 {project.links.length}</span>
          {overdue > 0 && (
            <span style={{ color: 'var(--color-st-blocked)' }} title="tasks atrasadas">
              ⏰ {overdue} atrasada{overdue !== 1 ? 's' : ''}
            </span>
          )}
          <span className="ml-auto">{relativeTime(project.lastTouched)}</span>
        </div>

        {usa.length > 0 && (
          <p className="mt-2 text-xs text-muted" data-testid={`usa-${project.id}`}>
            usa: {usa.map(labelOf).join(', ')}
          </p>
        )}
        {usadaPor.length > 0 && (
          <p className="mt-2 text-xs text-muted" data-testid={`usada-por-${project.id}`}>
            usada por: {usadaPor.map(labelOf).join(', ')}
          </p>
        )}

        {pendencias && pendencias.itens > 0 && (
          <div
            className="mt-2 border-t border-border pt-2 text-xs"
            style={{ color: 'var(--ator-humano)' }}
            title={pendencias.fonte ? `detalhe em ${pendencias.fonte}` : 'PENDENCIAS.md'}
            data-testid={`pendencias-${project.id}`}
          >
            ⬜ {pendencias.itens} pendência{pendencias.itens !== 1 ? 's' : ''} sua{pendencias.itens !== 1 ? 's' : ''}
            {pendencias.fonte && <span className="ml-1 text-muted">· {pendencias.fonte}</span>}
          </div>
        )}

        {!compact && project.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1">
            {project.tags.slice(0, 4).map((t) => (
              <Tag key={t}>{t}</Tag>
            ))}
            {project.tags.length > 4 && <span className="text-xs text-muted">+{project.tags.length - 4}</span>}
          </div>
        )}
      </Link>
    </motion.div>
  )
}
