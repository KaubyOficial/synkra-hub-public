/**
 * EPIC 07 · 07.10 — regras puras do board leve: «Feito» fechado, as mais recentes, paginação, rótulo do filho.
 */
import type { HubProject, HubTask } from './types.ts'
import { labelOf } from './grupos.ts'

export const DONE_PAGE = 20
/** Título maior que isso é cortado no DOM do card (o texto inteiro vai no `title` do card). */
export const TITULO_MAX = 280

/**
 * «Mais recente» de uma task feita. As tasks NÃO têm data de conclusão, então a ordem é a do próprio bloco:
 * quem entra depois fica mais abaixo no `hub:` (`addTask` acrescenta no fim) → índice maior = mais novo.
 * Entre projetos, desempata pelo mtime do arquivo de memória (`lastTouched`): projeto mexido por último vem antes.
 * Nada aqui inventa data.
 */
export function recentDone(tasks: HubTask[], projects: HubProject[]): HubTask[] {
  const touched = new Map(projects.map((p) => [p.id, p.lastTouched]))
  const idx = (t: HubTask) => Number(t.id.split(':task:')[1]) || 0
  return tasks
    .filter((t) => t.status === 'done')
    .sort((a, b) => (touched.get(b.projectId) ?? 0) - (touched.get(a.projectId) ?? 0) || idx(b) - idx(a))
}

/** Rótulo de origem do card: «Pai › filho» (subprojeto), «Projeto › sub» (rótulo lógico) ou o nome do projeto. */
export function origemDaTask(projects: HubProject[], t: HubTask): string {
  const p = projects.find((x) => x.id === t.projectId)
  const pai = p?.pai ? projects.find((x) => x.id === p.pai) : undefined
  if (p && pai) return `${pai.name} › ${labelOf(p)}`
  if (t.sub) return `${t.projectName} › ${t.sub}`
  return t.projectName
}

export function clampTitulo(title: string, max: number = TITULO_MAX): string {
  return title.length > max ? `${title.slice(0, max).trimEnd()}…` : title
}
