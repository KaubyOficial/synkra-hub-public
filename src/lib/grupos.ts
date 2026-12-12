/**
 * EPIC 07 · 07.1/07.2 — funções puras de agrupamento (pai → filhos), pausa e rollup.
 * Fonte: o bloco `hub:` de cada projeto (`pai`, `tipo`, `usada_por`, `status: paused`, `task.sub`).
 * Nada aqui toca I/O; HomeView, ProjectDetail, BoardView, Cmd-K e Busca usam as mesmas regras.
 */
import type { HubProject, HubTask, ProjectKind } from './types.ts'

export const isPaused = (p: Pick<HubProject, 'status'>): boolean => p.status === 'paused'
export const isOpen = (t: Pick<HubTask, 'status'>): boolean => t.status !== 'done'
export const isRoot = (p: Pick<HubProject, 'pai'>): boolean => !p.pai

/** Rótulo curto de um projeto (subprojeto/oficina/negócio); cai no nome. */
export const labelOf = (p: Pick<HubProject, 'name' | 'rotulo'>): string => p.rotulo ?? p.name

/** Subprojetos de `p`, na ordem de `p.filhos`. */
export function childrenOf(projects: HubProject[], p: Pick<HubProject, 'filhos'>): HubProject[] {
  const byId = new Map(projects.map((x) => [x.id, x]))
  return (p.filhos ?? []).map((id) => byId.get(id)).filter((x): x is HubProject => !!x)
}

export function parentOf(projects: HubProject[], p: Pick<HubProject, 'pai'>): HubProject | undefined {
  return p.pai ? projects.find((x) => x.id === p.pai) : undefined
}

/**
 * Projetos que entram nas tasks/contagens de `p`: ele mesmo + os subprojetos NÃO pausados.
 * Cada task tem UM dono (nada tem 2 pais), então somar aqui nunca conta uma task duas vezes.
 */
export function rolledProjects(projects: HubProject[], p: HubProject): HubProject[] {
  return [p, ...childrenOf(projects, p).filter((c) => !isPaused(c))]
}

export function rolledTasks(projects: HubProject[], p: HubProject): HubTask[] {
  return rolledProjects(projects, p).flatMap((x) => x.tasks)
}

export function openTaskCount(projects: HubProject[], p: HubProject): number {
  return rolledTasks(projects, p).filter(isOpen).length
}

/** Progresso do card: explícito vence; senão done/total das tasks do pai + filhos (sem task = o do próprio). */
export function rolledProgress(projects: HubProject[], p: HubProject): number {
  if (p.progressMode === 'explicit' || !(p.filhos ?? []).length) return p.progress
  const tasks = rolledTasks(projects, p)
  if (!tasks.length) return p.progress
  return Math.round((tasks.filter((t) => t.status === 'done').length / tasks.length) * 100)
}

/** Uma seção de tasks no detalhe do pai. `childId` = abre o subprojeto; `sub` = rótulo lógico (sem arquivo). */
export interface TaskGroup {
  key: string
  label: string
  childId?: string
  tasks: HubTask[]
}

/**
 * Tasks do pai agrupadas: as próprias sem `sub` ("Próprias"), as próprias com `sub` (uma seção por rótulo,
 * ex.: "Produto 2") e uma seção por subprojeto não pausado. Grupo vazio não aparece.
 */
export function taskGroups(projects: HubProject[], p: HubProject): TaskGroup[] {
  const out: TaskGroup[] = []
  const own = p.tasks.filter((t) => !t.sub)
  if (own.length) out.push({ key: `${p.id}:own`, label: 'Próprias', tasks: own })
  const subs = new Map<string, HubTask[]>()
  for (const t of p.tasks) if (t.sub) subs.set(t.sub, [...(subs.get(t.sub) ?? []), t])
  for (const [sub, tasks] of subs) out.push({ key: `${p.id}:sub:${sub}`, label: sub, tasks })
  for (const c of childrenOf(projects, p)) {
    if (isPaused(c) || !c.tasks.length) continue
    out.push({ key: c.id, label: labelOf(c), childId: c.id, tasks: c.tasks })
  }
  return out
}

/** Nomes (rótulos) das oficinas que o negócio `p` usa — oficinas cujo `usada_por` o lista. */
export function oficinasQueUsa(projects: HubProject[], p: Pick<HubProject, 'id'>): HubProject[] {
  return projects.filter((x) => x.tipo === 'oficina' && !isPaused(x) && (x.usadaPor ?? []).includes(p.id))
}

/** Negócios que usam a oficina `p`, na ordem de `usada_por`. */
export function usadaPorProjetos(projects: HubProject[], p: Pick<HubProject, 'usadaPor'>): HubProject[] {
  const byId = new Map(projects.map((x) => [x.id, x]))
  return (p.usadaPor ?? []).map((id) => byId.get(id)).filter((x): x is HubProject => !!x)
}

export interface GridSections {
  /** Negócios e Oficina: a linha "3 negócios + Oficina". */
  negocios: HubProject[]
  oficinas: HubProject[]
  softwares: HubProject[]
  maquina: HubProject[]
  /** Raiz sem `tipo` (arquivo novo ainda sem classificar) — a UI mostra só se existir. */
  semTipo: HubProject[]
  pausados: HubProject[]
}

/** Quebra a lista de projetos RAIZ nas faixas do Início. Pausado vai só para `pausados`, qualquer que seja o tipo. */
export function gridSections(roots: HubProject[]): GridSections {
  const s: GridSections = { negocios: [], oficinas: [], softwares: [], maquina: [], semTipo: [], pausados: [] }
  const bucket: Record<ProjectKind, keyof GridSections> = {
    negocio: 'negocios',
    oficina: 'oficinas',
    software: 'softwares',
    maquina: 'maquina',
  }
  for (const p of roots) {
    if (isPaused(p)) s.pausados.push(p)
    else s[p.tipo ? bucket[p.tipo] : 'semTipo'].push(p)
  }
  return s
}

/** Projetos que aparecem na grade do Início: só raiz (subprojeto vive dentro do pai). */
export function gridRoots(projects: HubProject[]): HubProject[] {
  return projects.filter(isRoot)
}

/** Tags de um card raiz: as dele + as dos subprojetos (filtro `?tag=` acha o pai pela tag do filho). */
export function rolledTags(projects: HubProject[], p: HubProject): string[] {
  return [...new Set([...p.tags, ...childrenOf(projects, p).flatMap((c) => c.tags)])]
}
