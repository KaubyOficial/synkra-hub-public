import { create } from 'zustand'
import type { HubData, HubLink, HubProject, HubTask, ProjectStatus, TaskStatus } from '../lib/types.ts'
import staticData from '../data/hub-data.json'
import { api, ping } from '../lib/api.ts'
import { MODO_NUVEM } from '../lib/modo.ts'
import { aplicarEdicoes, edicoesVivas, type EdicaoLocal } from '../lib/nuvem/edicoes.ts'
import { ApErro } from '../lib/autopilot.ts'
import { gridRoots, isPaused, rolledProgress, rolledTags } from '../lib/grupos.ts'

interface HubState {
  data: HubData
  loading: boolean
  error: string | null
  apiAvailable: boolean
  /** mtime do arquivo de memória vs geração — true se a memória mudou depois. */
  stale: boolean
  load: () => Promise<void>
  refresh: () => Promise<void>
  /** Mutação otimista local de status de task (write-back confirma depois). */
  setTaskStatusLocal: (projectId: string, taskId: string, status: TaskStatus) => void
  /** Modo nuvem: o `/api/data` como o PC subiu (sem as edições otimistas por cima). */
  servidor: HubData
  /** Modo nuvem: mudanças feitas aqui que ainda esperam o PC (ver lib/nuvem/edicoes.ts). */
  edicoes: EdicaoLocal[]
  /** Modo nuvem: liga a edição ao pedido que a levou para a fila. */
  vincularEdicao: (projectId: string, taskId: string, comandoId: number) => void
  /** Modo nuvem: o envio falhou — a tela volta ao valor do servidor. */
  descartarEdicao: (projectId: string, taskId: string) => void
  /** Modo nuvem: repõe as edições que ainda valem por cima do servidor (chamado a cada mudança nos pedidos). */
  reaplicar: () => void
  /** Ao sair da conta: volta ao conjunto vazio (nada da leitura fica na memória). */
  reiniciar: () => void
}

const seed = staticData as unknown as HubData

/** Modo nuvem: o PC ainda não enviou o `hub-data` (ou saiu-se da conta): tela vazia, nunca dado velho. */
const sem = (): HubData => ({ generatedAt: new Date(0).toISOString(), memoryDir: '', sourceMtime: 0, schemaVersion: seed.schemaVersion, projects: [], reminders: [] })

/** Modo nuvem: a fila de pedidos, carregada no 1º `load` (import dinâmico: o pacote local nunca a inclui). */
let pedidos: typeof import('../lib/nuvem/comandos.ts') | null = null

export const useHubStore = create<HubState>((set, get) => ({
  data: seed,
  loading: false,
  error: null,
  apiAvailable: false,
  stale: false,
  servidor: seed,
  edicoes: [],
  async load() {
    if (MODO_NUVEM) return carregarNuvem(set, get)
    set({ loading: true, error: null })
    try {
      const available = await ping()
      let data = seed
      if (available) {
        const res = await fetch('/api/data')
        if (res.ok) data = (await res.json()) as HubData
      }
      set({
        data,
        apiAvailable: available,
        stale: data.sourceMtime > new Date(data.generatedAt).getTime(),
        loading: false,
      })
    } catch (e) {
      set({ error: (e as Error).message, loading: false })
    }
  },
  async refresh() {
    if (MODO_NUVEM) return carregarNuvem(set, get, true)
    const { apiAvailable } = get()
    if (!apiAvailable) return
    try {
      const res = await fetch('/api/data')
      if (res.ok) {
        const data = (await res.json()) as HubData
        set({ data, stale: data.sourceMtime > new Date(data.generatedAt).getTime() })
      }
    } catch {
      /* mantém dados atuais */
    }
  },
  setTaskStatusLocal(projectId, taskId, status) {
    if (MODO_NUVEM) {
      set((s) => ({
        edicoes: [
          ...s.edicoes.filter((e) => !(e.projectId === projectId && e.taskId === taskId)),
          { projectId, taskId, status, comandoId: null, criadaEm: Date.now() },
        ],
      }))
      get().reaplicar()
      return
    }
    set((s) => ({
      data: {
        ...s.data,
        projects: s.data.projects.map((p) =>
          p.id !== projectId
            ? p
            : {
                ...p,
                tasks: p.tasks.map((t) => (t.id === taskId ? { ...t, status } : t)),
              },
        ),
      },
    }))
  },
  vincularEdicao(projectId, taskId, comandoId) {
    set((s) => ({
      edicoes: s.edicoes.map((e) => (e.projectId === projectId && e.taskId === taskId && e.comandoId === null ? { ...e, comandoId } : e)),
    }))
    get().reaplicar()
  },
  descartarEdicao(projectId, taskId) {
    set((s) => ({ edicoes: s.edicoes.filter((e) => !(e.projectId === projectId && e.taskId === taskId)) }))
    get().reaplicar()
  },
  reaplicar() {
    if (!MODO_NUVEM || !pedidos) return
    const { servidor, edicoes } = get()
    const vivas = edicoesVivas(edicoes, pedidos.useComandosStore.getState().lista, servidor)
    set({ edicoes: vivas.length === edicoes.length ? edicoes : vivas, data: aplicarEdicoes(servidor, vivas) })
  },
  reiniciar() {
    const vazio = MODO_NUVEM ? sem() : seed
    set({ data: vazio, servidor: vazio, edicoes: [], loading: false, error: null, apiAvailable: false, stale: false })
  },
}))

type Set = (p: Partial<HubState>) => void

/** Modo nuvem: o `hub-data` vem da chave `/api/data` do snapshot; os pedidos mexem nele por cima, sem piscar. */
async function carregarNuvem(set: Set, get: () => HubState, silencioso = false) {
  if (!silencioso) set({ loading: true, error: null })
  try {
    if (!pedidos) {
      pedidos = await import('../lib/nuvem/comandos.ts')
      pedidos.useComandosStore.subscribe((novo, antigo) => {
        if (novo.lista !== antigo.lista) get().reaplicar()
      })
    }
    let servidor: HubData
    try {
      servidor = await api.getData()
    } catch (e) {
      if (e instanceof ApErro && e.status === 404) servidor = sem() // o PC ainda não subiu (ou subiu sem este arquivo)
      else throw e
    }
    set({ servidor, apiAvailable: true, stale: false, loading: false, error: null })
    get().reaplicar()
  } catch (e) {
    if (!silencioso) set({ error: (e as Error).message, loading: false })
  }
}

// ── Selectors (puros, memoizáveis no componente) ─────────────────────────────

export function selectProjects(d: HubData): HubProject[] {
  return d.projects
}

export function selectProject(d: HubData, id: string): HubProject | undefined {
  return d.projects.find((p) => p.id === id)
}

/**
 * Tasks que contam (board, atrasadas, próximas ações): as de projeto PAUSADO ficam de fora (EPIC 07 · 07.2).
 * Tasks de subprojeto já vivem no próprio projeto-filho, então aparecem uma vez só.
 */
export function selectAllTasks(d: HubData): HubTask[] {
  return d.projects.filter((p) => !isPaused(p)).flatMap((p) => p.tasks)
}

/** Todas as tasks, pausadas inclusas — só para BUSCA (Cmd-K/Busca): achar não é cobrar. */
export function selectSearchableTasks(d: HubData): HubTask[] {
  return d.projects.flatMap((p) => p.tasks)
}

export function selectAllLinks(d: HubData): HubLink[] {
  return d.projects.flatMap((p) => p.links)
}

/** Projetos da GRADE (raiz) por status; subprojeto vive dentro do pai e não entra na contagem. */
export function selectByStatus(d: HubData): Record<ProjectStatus, HubProject[]> {
  const out = { active: [], wip: [], blocked: [], done: [], idea: [], paused: [] } as Record<
    ProjectStatus,
    HubProject[]
  >
  for (const p of gridRoots(d.projects)) out[p.status].push(p)
  return out
}

/** Tags dos projetos raiz não pausados (a tag do filho conta para o pai). */
export function selectAllTags(d: HubData): { tag: string; count: number }[] {
  const m = new Map<string, number>()
  for (const p of gridRoots(d.projects)) {
    if (isPaused(p)) continue
    for (const t of rolledTags(d.projects, p)) m.set(t, (m.get(t) ?? 0) + 1)
  }
  return [...m.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count)
}

/** Progresso geral = média dos cards raiz com bloco, sem os pausados (progresso do pai inclui os filhos). */
export function selectOverallProgress(d: HubData): number {
  const tracked = gridRoots(d.projects).filter((p) => p.hasHubBlock && !isPaused(p))
  if (!tracked.length) return 0
  return Math.round(tracked.reduce((s, p) => s + rolledProgress(d.projects, p), 0) / tracked.length)
}
