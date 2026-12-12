import type { HubData, TaskStatus } from '../types.ts'
import type { Comando } from './tipos.ts'

/**
 * Edição «otimista» do modo nuvem (arrastar no Kanban, marcar tarefa).
 *
 * Online o clique vira um pedido na fila e só aparece no `/api/data` DEPOIS que o PC executa e sobe a
 * leitura nova (até alguns minutos). Para o clique não «voltar para trás» enquanto isso, a mudança fica
 * guardada aqui e é reposta por cima de cada leitura nova, até:
 *   · o pedido dar erro  → some, e a tela volta ao valor do servidor (a frase do erro aparece na fila de pedidos);
 *   · a leitura já trazer o valor novo → some (o servidor alcançou);
 *   · passar `SOBRA_DEPOIS_DE_FEITO_MS` depois de «feito» → some (a leitura nova não veio: vale o servidor).
 */

export interface EdicaoLocal {
  projectId: string
  taskId: string
  status?: TaskStatus
  due?: string | null
  /** null = o envio ainda está em andamento */
  comandoId: number | null
  criadaEm: number
}

export const ENVIO_MAX_MS = 45_000
export const SOBRA_DEPOIS_DE_FEITO_MS = 3 * 60_000

export function aplicarEdicoes(d: HubData, edicoes: EdicaoLocal[]): HubData {
  if (!edicoes.length) return d
  return {
    ...d,
    projects: d.projects.map((p) => {
      const minhas = edicoes.filter((e) => e.projectId === p.id)
      if (!minhas.length) return p
      return {
        ...p,
        tasks: p.tasks.map((t) => {
          const e = minhas.find((x) => x.taskId === t.id)
          if (!e) return t
          const novo = { ...t }
          if (e.status !== undefined) novo.status = e.status
          if (e.due !== undefined) novo.due = e.due ?? undefined
          return novo
        }),
      }
    }),
  }
}

function servidorAlcancou(d: HubData, e: EdicaoLocal): boolean {
  const t = d.projects.find((p) => p.id === e.projectId)?.tasks.find((x) => x.id === e.taskId)
  if (!t) return false
  const okStatus = e.status === undefined || t.status === e.status
  const okDue = e.due === undefined || (t.due ?? null) === e.due
  return okStatus && okDue
}

/** Só as edições que ainda valem. `servidor` = o que o PC subiu (sem as edições por cima). */
export function edicoesVivas(
  edicoes: EdicaoLocal[],
  comandos: Record<number, Comando>,
  servidor: HubData,
  agora = Date.now(),
): EdicaoLocal[] {
  return edicoes.filter((e) => {
    if (servidorAlcancou(servidor, e)) return false
    if (e.comandoId === null) return agora - e.criadaEm < ENVIO_MAX_MS
    const c = comandos[e.comandoId]
    if (!c) return agora - e.criadaEm < ENVIO_MAX_MS // o pedido ainda não apareceu na leitura do banco
    if (c.status === 'erro') return false
    if (c.status === 'feito') {
      const t = Date.parse(c.executado_em ?? c.criado_em)
      return Number.isNaN(t) ? false : agora - t < SOBRA_DEPOIS_DE_FEITO_MS
    }
    return true
  })
}
