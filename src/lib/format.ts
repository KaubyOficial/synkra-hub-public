import type { LinkType, ProjectStatus, TaskStatus } from './types.ts'

export const STATUS_META: Record<
  ProjectStatus | 'needs-hub',
  { label: string; color: string; dot: string }
> = {
  active: { label: 'Ativo', color: 'var(--color-st-active)', dot: '🟢' },
  wip: { label: 'Em progresso', color: 'var(--color-st-wip)', dot: '🟡' },
  blocked: { label: 'Bloqueado', color: 'var(--color-st-blocked)', dot: '🔴' },
  done: { label: 'Concluído', color: 'var(--color-st-done)', dot: '🔵' },
  idea: { label: 'Ideia', color: 'var(--color-st-idea)', dot: '🟣' },
  paused: { label: 'Pausado', color: 'var(--color-st-paused)', dot: '⏸' },
  'needs-hub': { label: 'Sem bloco', color: 'var(--color-st-needs)', dot: '⚪' },
}

export const TASK_META: Record<TaskStatus, { label: string; color: string }> = {
  todo: { label: 'A fazer', color: 'var(--color-muted)' },
  doing: { label: 'Fazendo', color: 'var(--color-st-wip)' },
  done: { label: 'Feito', color: 'var(--color-st-done)' },
  blocked: { label: 'Bloqueado', color: 'var(--color-st-blocked)' },
}

export const LINK_ICON: Record<LinkType, string> = {
  youtube: '▶️',
  doc: '📄',
  sheet: '📊',
  form: '📝',
  drive: '📁',
  ac: '✉️',
  site: '🌐',
  repo: '🐙',
  other: '🔗',
}

export const LINK_LABEL: Record<LinkType, string> = {
  youtube: 'YouTube',
  doc: 'Documento',
  sheet: 'Planilha',
  form: 'Formulário',
  drive: 'Drive',
  ac: 'E-mail/AC',
  site: 'Site',
  repo: 'Repositório',
  other: 'Link',
}

export function effectiveStatus(p: { status: ProjectStatus; hasHubBlock: boolean }): ProjectStatus | 'needs-hub' {
  return p.hasHubBlock ? p.status : 'needs-hub'
}

/** Relativo curto pt-BR a partir de epoch ms. */
export function relativeTime(ms: number): string {
  const diff = Date.now() - ms
  const min = Math.round(diff / 60000)
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `há ${h} h`
  const d = Math.round(h / 24)
  if (d < 30) return `há ${d} d`
  const mo = Math.round(d / 30)
  if (mo < 12) return `há ${mo} mês${mo > 1 ? 'es' : ''}`
  return `há ${Math.round(mo / 12)} ano(s)`
}

export type DueState = 'overdue' | 'soon' | 'later' | null

/** Classifica um due ISO contra hoje. */
export function dueState(due: string | undefined): DueState {
  if (!due) return null
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const d = new Date(due + 'T00:00:00')
  const days = Math.round((d.getTime() - today.getTime()) / 86400000)
  if (days < 0) return 'overdue'
  if (days <= 7) return 'soon'
  return 'later'
}

/** Tarefa vencida há MAIS que isso ganha «venceu há N dias — ainda vale?» (EPIC 07 · 07.3). */
export const VENCIDA_LIMITE_DIAS = 14

/** Dias inteiros desde o vencimento (0 = hoje ou futuro). Calendário local, como `dueState`. */
export function diasVencida(due: string | undefined, now: Date = new Date()): number {
  if (!due) return 0
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const d = new Date(due + 'T00:00:00')
  return Math.max(0, Math.round((today.getTime() - d.getTime()) / 86400000))
}

/** «venceu há N dias — ainda vale?» quando passou de 14 dias; senão null. */
export function rotuloVencida(due: string | undefined, now: Date = new Date()): string | null {
  const n = diasVencida(due, now)
  if (n <= VENCIDA_LIMITE_DIAS) return null
  return `venceu há ${n} dias — ainda vale?`
}

export function formatDue(due: string): string {
  const d = new Date(due + 'T00:00:00')
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
}

export const DUE_COLOR: Record<NonNullable<DueState>, string> = {
  overdue: 'var(--color-st-blocked)',
  soon: 'var(--color-st-wip)',
  later: 'var(--color-muted)',
}
