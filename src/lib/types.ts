/**
 * Contrato de saída do parser (hub-data.json) e do bloco `hub:` de cada
 * arquivo de memória. Estes tipos são a fonte da verdade compartilhada entre
 * `tools/sync.ts` (escreve) e o app React (lê). Mantenha em sincronia com
 * `docs/hub-schema.md`.
 */

export type ProjectStatus = 'active' | 'wip' | 'blocked' | 'done' | 'idea' | 'paused'
export const PROJECT_STATUSES: ProjectStatus[] = ['active', 'wip', 'blocked', 'done', 'idea', 'paused']

/**
 * Papel do projeto raiz na grade do Início (EPIC 07 · 07.1, Opção 2 «Negócios + Oficina»):
 * negocio = projeto de negócio · oficina = ferramenta usada por 2+ negócios ·
 * software = produto paralelo (DEMO-FIN, Fatura Hub…) · maquina = infra da máquina (launchers…).
 * Subprojeto (tem `pai`) não usa `tipo`.
 */
export type ProjectKind = 'negocio' | 'oficina' | 'software' | 'maquina'
export const PROJECT_KINDS: ProjectKind[] = ['negocio', 'oficina', 'software', 'maquina']

export type TaskStatus = 'todo' | 'doing' | 'done' | 'blocked'
export const TASK_STATUSES: TaskStatus[] = ['todo', 'doing', 'done', 'blocked']

export type LinkType =
  | 'youtube'
  | 'doc'
  | 'sheet'
  | 'form'
  | 'drive'
  | 'ac'
  | 'site'
  | 'repo'
  | 'other'
export const LINK_TYPES: LinkType[] = [
  'youtube',
  'doc',
  'sheet',
  'form',
  'drive',
  'ac',
  'site',
  'repo',
  'other',
]

/** Um link já agregado, carregando referência ao projeto de origem. */
export interface HubLink {
  id: string
  label: string
  url: string
  type: LinkType
  projectId: string
  projectName: string
  /** Nome do projeto pai quando o dono do link é subprojeto (preenchido por resolveHierarchy). */
  paiName?: string
}

/** Uma task já agregada, carregando referência ao projeto de origem. */
export interface HubTask {
  id: string
  title: string
  status: TaskStatus
  /** ISO date (YYYY-MM-DD) quando definido. */
  due?: string
  /** Rótulo do subprojeto "lógico" (sem arquivo próprio) a que a task pertence — ex.: "Produto 2". */
  sub?: string
  /** 08.5: só na nuvem — o PC marca a task cujo título muda ao passar pela saída (link → «‹link›», segredo → «‹oculto›»). */
  tituloAlterado?: boolean
  projectId: string
  projectName: string
}

/** Lembrete extraído da seção "Lembretes" do MEMORY.md. */
export interface HubReminder {
  id: string
  /** ISO date (YYYY-MM-DD) quando o bullet começa com [AAAA-MM-DD]. */
  date?: string
  text: string
  /** Projeto inferido por link [[...]] ou path projects/x.md, quando houver. */
  projectId?: string
  raw: string
}

export interface HubProject {
  /** slug derivado do nome do arquivo (ex.: omega). */
  id: string
  /** Nome humano (do bloco hub: ou título do arquivo). */
  name: string
  /** Path absoluto do arquivo de memória de origem. */
  file: string
  /** Descrição em prosa puxada do arquivo (primeiro parágrafo significativo). */
  description: string
  status: ProjectStatus
  /** 0–100 resolvido (auto derivado de tasks ou explícito). */
  progress: number
  progressMode: 'auto' | 'explicit'
  owner?: string
  tags: string[]
  links: HubLink[]
  tasks: HubTask[]
  /** false → projeto sem bloco hub: (status efetivo "needs-hub"). */
  hasHubBlock: boolean
  /** mtime do arquivo (epoch ms) — "last touched". */
  lastTouched: number
  /** Avisos não-fatais do parser (ex.: link sem type). */
  warnings: string[]
  /** id do projeto pai (bloco `pai:`) — este projeto é um subprojeto e não aparece na grade. */
  pai?: string
  /** Papel na grade (só projetos raiz). */
  tipo?: ProjectKind
  /** Rótulo curto do subprojeto no pai (ex.: GAMMA, ALPHA). */
  rotulo?: string
  /** Só oficina: ids dos negócios que a usam. */
  usadaPor?: string[]
  /** Só `status: paused`: desde quando (ISO) e o doc que diz como retomar. */
  pausadoDesde?: string
  docRetomada?: string
  /** ids dos subprojetos (calculado por resolveHierarchy, ordem do sync). */
  filhos: string[]
}

export interface HubData {
  /** ISO timestamp de geração. */
  generatedAt: string
  /** Diretório memory/ usado como fonte. */
  memoryDir: string
  /** mtime (epoch ms) do arquivo de memória mais recente — para detectar stale. */
  sourceMtime: number
  /** Versão do schema do contrato. */
  schemaVersion: number
  projects: HubProject[]
  reminders: HubReminder[]
}

/** 2 = EPIC 07: `pai`/`tipo`/`filhos`, `paused`, `task.sub`. */
export const SCHEMA_VERSION = 2

/** Shape cru do bloco `hub:` após parse YAML, antes de normalizar. */
export interface RawHubBlock {
  status?: string
  progress?: number | 'auto'
  owner?: string
  tags?: string[]
  links?: Array<{ label?: string; url?: string; type?: string }>
  tasks?: Array<{ title?: string; status?: string; due?: string; sub?: string }>
  name?: string
  pai?: string
  tipo?: string
  rotulo?: string
  usada_por?: string[]
  pausado_desde?: string
  doc_retomada?: string
  /** `true` = o arquivo existe na memória mas fica FORA do hub (sync pula; não vira needs-hub). */
  fora_do_hub?: boolean
}
