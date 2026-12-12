/**
 * Funções puras de parse/validação/normalização (sem I/O).
 * Compartilhadas por tools/sync.ts e pelos testes unitários (Epic 9).
 * O bloco `hub:` é YAML cercado por marcadores HTML dentro da prosa:
 *
 *   <!-- hub:start -->
 *   status: active
 *   ...
 *   <!-- hub:end -->
 */
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import {
  LINK_TYPES,
  PROJECT_KINDS,
  PROJECT_STATUSES,
  TASK_STATUSES,
  type HubLink,
  type HubProject,
  type HubReminder,
  type HubTask,
  type LinkType,
  type ProjectKind,
  type ProjectStatus,
  type RawHubBlock,
  type TaskStatus,
} from '../src/lib/types.ts'

export const HUB_START = '<!-- hub:start -->'
export const HUB_END = '<!-- hub:end -->'

/** B-13: texto livre que vai para o bloco `hub:` não pode ter quebra de linha nem `<!--`/`-->` (uma linha `<!-- hub:end -->`
 *  dentro de um título cortava o bloco e corrompia a memória). Devolve a mensagem de recusa, ou `null` se o texto serve. */
export function textoNoBlocoInvalido(campo: string, v: unknown): string | null {
  if (typeof v !== 'string') return null
  if (/[\r\n]/.test(v)) return `${campo}: o texto não pode ter quebra de linha`
  if (v.includes('<!--') || v.includes('-->')) return `${campo}: o texto não pode ter os marcadores «<!--» ou «-->» (eles delimitam o bloco do projeto)`
  return null
}

export class HubParseError extends Error {
  file: string
  line: number
  constructor(message: string, file: string, line: number) {
    super(`${file}:${line} — ${message}`)
    this.name = 'HubParseError'
    this.file = file
    this.line = line
  }
}

/** Extrai o texto YAML entre os marcadores hub:, ou null se ausente. */
export function extractHubBlock(
  content: string,
): { yaml: string; startLine: number } | null {
  const startIdx = content.indexOf(HUB_START)
  if (startIdx === -1) return null
  const endIdx = content.indexOf(HUB_END, startIdx)
  if (endIdx === -1) return null
  const before = content.slice(0, startIdx)
  const startLine = before.split('\n').length
  const yaml = content.slice(startIdx + HUB_START.length, endIdx).trim()
  return { yaml, startLine }
}

/**
 * Reescreve APENAS o miolo entre os marcadores hub: com o YAML de `raw`,
 * preservando toda a prosa antes/depois. Pura (sem I/O) — base do write-back
 * cirúrgico (S7.2) e testável em round-trip (S9.2).
 */
export function replaceHubBlock(content: string, raw: RawHubBlock): string {
  const startIdx = content.indexOf(HUB_START)
  const endIdx = content.indexOf(HUB_END, startIdx)
  if (startIdx === -1 || endIdx === -1) {
    throw new Error('bloco hub: ausente — nada para reescrever')
  }
  const yaml = stringifyYaml(raw, { lineWidth: 0 }).trimEnd()
  const before = content.slice(0, startIdx + HUB_START.length)
  const after = content.slice(endIdx)
  return `${before}\n${yaml}\n${after}`
}

/** slug determinístico para ids estáveis. */
export function slugify(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function coerceLinkType(raw: string | undefined): LinkType {
  if (raw && (LINK_TYPES as string[]).includes(raw)) return raw as LinkType
  return 'other'
}

/** Infere o tipo de link a partir da URL quando o campo type falta. */
export function inferLinkType(url: string): LinkType {
  const u = url.toLowerCase()
  if (/youtube\.com|youtu\.be/.test(u)) return 'youtube'
  if (/docs\.google\.com\/document/.test(u)) return 'doc'
  if (/docs\.google\.com\/spreadsheets/.test(u)) return 'sheet'
  if (/docs\.google\.com\/forms|forms\.gle/.test(u)) return 'form'
  if (/drive\.google\.com/.test(u)) return 'drive'
  if (/activehosted\.com|\.ac-page\./.test(u)) return 'ac'
  if (/github\.com|gitlab\.com/.test(u)) return 'repo'
  if (/^https?:\/\//.test(u)) return 'site'
  return 'other'
}

function coerceStatus(raw: string | undefined): ProjectStatus | null {
  if (raw && (PROJECT_STATUSES as string[]).includes(raw)) return raw as ProjectStatus
  return null
}

function coerceKind(raw: string | undefined): ProjectKind | null {
  if (raw && (PROJECT_KINDS as string[]).includes(raw)) return raw as ProjectKind
  return null
}

function coerceTaskStatus(raw: string | undefined): TaskStatus | null {
  if (raw && (TASK_STATUSES as string[]).includes(raw)) return raw as TaskStatus
  return null
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Deriva progresso 0–100 a partir do ratio done/total das tasks. */
export function autoProgress(tasks: HubTask[]): number {
  if (tasks.length === 0) return 0
  const done = tasks.filter((t) => t.status === 'done').length
  return Math.round((done / tasks.length) * 100)
}

export interface NormalizeResult {
  project: HubProject
  warnings: string[]
}

/**
 * Valida + normaliza um bloco hub: cru em um HubProject.
 * Lança HubParseError em erros estruturais (status inválido, link sem url).
 */
export function normalizeProject(
  raw: RawHubBlock,
  ctx: { id: string; file: string; startLine: number; fallbackName: string; description: string; mtime: number },
): NormalizeResult {
  const warnings: string[] = []
  const { id, file, startLine, fallbackName, description, mtime } = ctx

  const status = coerceStatus(raw.status)
  if (raw.status && !status) {
    throw new HubParseError(
      `status inválido "${raw.status}" (use: ${PROJECT_STATUSES.join(', ')})`,
      file,
      startLine,
    )
  }

  const name = (raw.name ?? fallbackName).trim()

  const tags = Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).trim()).filter(Boolean) : []

  const links: HubLink[] = (raw.links ?? []).map((l, i) => {
    if (!l || typeof l !== 'object' || !l.url) {
      throw new HubParseError(`link #${i + 1} sem url`, file, startLine)
    }
    let type = coerceLinkType(l.type)
    if (!l.type) {
      type = inferLinkType(l.url)
      warnings.push(`link "${l.label ?? l.url}" sem type — inferido "${type}"`)
    }
    return {
      id: `${id}:link:${i}`,
      label: (l.label ?? l.url).trim(),
      url: l.url.trim(),
      type,
      projectId: id,
      projectName: name,
    }
  })

  const tasks: HubTask[] = (raw.tasks ?? []).map((t, i) => {
    if (!t || typeof t !== 'object' || !t.title) {
      throw new HubParseError(`task #${i + 1} sem title`, file, startLine)
    }
    const tstatus = coerceTaskStatus(t.status) ?? 'todo'
    if (t.status && !coerceTaskStatus(t.status)) {
      warnings.push(`task "${t.title}" com status inválido "${t.status}" — assumido "todo"`)
    }
    let due: string | undefined
    if (t.due != null) {
      const d = String(t.due).trim()
      if (ISO_DATE.test(d)) due = d
      else warnings.push(`task "${t.title}" com due não-ISO "${d}" — ignorado`)
    }
    const sub = typeof t.sub === 'string' && t.sub.trim() ? t.sub.trim() : undefined
    return {
      id: `${id}:task:${i}`,
      title: t.title.trim(),
      status: tstatus,
      due,
      ...(sub ? { sub } : {}),
      projectId: id,
      projectName: name,
    }
  })

  // ── EPIC 07 · 07.1/07.2: hierarquia e pausa ────────────────────────────────
  const tipo = coerceKind(raw.tipo)
  if (raw.tipo && !tipo) {
    throw new HubParseError(`tipo inválido "${raw.tipo}" (use: ${PROJECT_KINDS.join(', ')})`, file, startLine)
  }
  if (raw.pai != null && typeof raw.pai !== 'string') {
    throw new HubParseError('pai deve ser o id (texto) do projeto pai', file, startLine)
  }
  const pai = typeof raw.pai === 'string' && raw.pai.trim() ? slugify(raw.pai) : undefined
  const rotulo = typeof raw.rotulo === 'string' && raw.rotulo.trim() ? raw.rotulo.trim() : undefined
  let usadaPor: string[] | undefined
  if (raw.usada_por != null) {
    if (!Array.isArray(raw.usada_por)) {
      throw new HubParseError('usada_por deve ser uma lista de ids', file, startLine)
    }
    usadaPor = raw.usada_por.map((u) => slugify(String(u))).filter(Boolean)
    if (tipo !== 'oficina') {
      warnings.push('usada_por só vale para tipo: oficina — ignorado')
      usadaPor = undefined
    }
  }
  if (pai && tipo) warnings.push(`tipo "${tipo}" ignorado: subprojeto (pai: ${pai}) não aparece na grade`)
  let pausadoDesde: string | undefined
  if (raw.pausado_desde != null) {
    const d = String(raw.pausado_desde).trim()
    if (ISO_DATE.test(d)) pausadoDesde = d
    else warnings.push(`pausado_desde não-ISO "${d}" — ignorado`)
  }
  const docRetomada =
    typeof raw.doc_retomada === 'string' && raw.doc_retomada.trim() ? raw.doc_retomada.trim() : undefined
  if ((raw.pausado_desde != null || docRetomada) && status !== 'paused') {
    warnings.push('pausado_desde/doc_retomada só valem com status: paused — ignorados')
  }
  if (status === 'paused' && !docRetomada) {
    warnings.push('status paused sem doc_retomada — diga onde está o doc para retomar')
  }

  // Resolução de progresso: explícito vence; "auto" ou ausente deriva das tasks.
  let progress: number
  let progressMode: 'auto' | 'explicit'
  if (typeof raw.progress === 'number') {
    progress = Math.max(0, Math.min(100, Math.round(raw.progress)))
    progressMode = 'explicit'
  } else {
    progress = autoProgress(tasks)
    progressMode = 'auto'
  }

  const project: HubProject = {
    id,
    name,
    file,
    description,
    status: status ?? 'idea',
    progress,
    progressMode,
    owner: raw.owner?.trim() || undefined,
    tags,
    links,
    tasks,
    hasHubBlock: true,
    lastTouched: mtime,
    warnings,
    ...(pai ? { pai } : {}),
    ...(tipo ? { tipo } : {}),
    ...(rotulo ? { rotulo } : {}),
    ...(usadaPor ? { usadaPor } : {}),
    ...(status === 'paused' && pausadoDesde ? { pausadoDesde } : {}),
    ...(status === 'paused' && docRetomada ? { docRetomada } : {}),
    filhos: [],
  }
  return { project, warnings }
}

/** Parse seguro do YAML do bloco — lança HubParseError em YAML malformado. */
export function parseHubYaml(yaml: string, file: string, startLine: number): RawHubBlock {
  try {
    const parsed = parseYaml(yaml) as RawHubBlock | null
    return parsed ?? {}
  } catch (err) {
    throw new HubParseError(
      `YAML inválido no bloco hub: ${(err as Error).message}`,
      file,
      startLine,
    )
  }
}

/**
 * Opt-out explícito: `fora_do_hub: true` no bloco tira o arquivo do hub (o sync pula; não conta como needs-hub).
 * Só aceita booleano; qualquer outro tipo falha alto com arquivo:linha. Ausente = false.
 */
export function foraDoHub(raw: RawHubBlock, file: string, startLine: number): boolean {
  const v = raw.fora_do_hub
  if (v === undefined) return false
  if (typeof v !== 'boolean') {
    throw new HubParseError(`fora_do_hub deve ser true ou false (recebi ${JSON.stringify(v)})`, file, startLine)
  }
  return v
}

/**
 * Projeto-placeholder para arquivos sem bloco hub: — aparece marcado
 * "needs-hub" em vez de sumir (S1.4).
 */
export function needsHubProject(ctx: {
  id: string
  file: string
  fallbackName: string
  description: string
  mtime: number
}): HubProject {
  return {
    id: ctx.id,
    name: ctx.fallbackName,
    file: ctx.file,
    description: ctx.description,
    status: 'idea',
    progress: 0,
    progressMode: 'auto',
    tags: [],
    links: [],
    tasks: [],
    hasHubBlock: false,
    lastTouched: ctx.mtime,
    warnings: ['arquivo sem bloco hub: — adicione um para popular o hub'],
    filhos: [],
  }
}

// ── EPIC 07 · 07.1: hierarquia pai → filhos ──────────────────────────────────

export interface HierarchyResult {
  projects: HubProject[]
  errors: HubParseError[]
}

/**
 * Valida `pai` / `usada_por` e calcula `filhos` (+ `paiName` nos links dos filhos). Pura.
 * Regras (erro, não warning — o mapa de agrupamento não pode ser aproximado):
 *  - `pai` precisa existir; nada é pai de si mesmo; sem ciclo;
 *  - a hierarquia tem 1 nível: filho de filho é erro (a grade só mostra a raiz e ninguém tem 2 pais);
 *  - todo id de `usada_por` precisa existir.
 * `lines` (id -> linha do bloco) só melhora a mensagem; ausente = linha 1.
 */
export function resolveHierarchy(
  input: HubProject[],
  lines: Record<string, number> = {},
): HierarchyResult {
  const byId = new Map(input.map((p) => [p.id, p]))
  const errors: HubParseError[] = []
  const bad = (p: HubProject, msg: string) => errors.push(new HubParseError(msg, p.file, lines[p.id] ?? 1))
  const valid = new Set<string>() // ids cujo `pai` passou em todas as regras

  for (const p of input) {
    if (!p.pai) continue
    if (p.pai === p.id) {
      bad(p, `ciclo: "${p.id}" é pai de si mesmo`)
      continue
    }
    const pai = byId.get(p.pai)
    if (!pai) {
      bad(p, `pai "${p.pai}" não existe (id = nome do arquivo em projects/, "_" vira "-")`)
      continue
    }
    // ciclo: sobe pela cadeia de `pai`; voltar a `p` = ciclo
    const chain = [p.id]
    let cur: HubProject | undefined = pai
    let cyclic = false
    while (cur && chain.length <= input.length + 1) {
      chain.push(cur.id)
      if (cur.id === p.id) {
        cyclic = true
        break
      }
      cur = cur.pai ? byId.get(cur.pai) : undefined
    }
    if (cyclic) {
      bad(p, `ciclo de pai: ${chain.join(' -> ')}`)
      continue
    }
    if (pai.pai) {
      bad(
        p,
        `filho de filho: "${p.id}" tem pai "${pai.id}", que já é filho de "${pai.pai}" — a hierarquia tem 1 nível (aponte "${p.id}" direto para "${pai.pai}")`,
      )
      continue
    }
    valid.add(p.id)
  }

  for (const p of input) {
    for (const u of p.usadaPor ?? []) {
      if (!byId.has(u)) bad(p, `usada_por "${u}" não existe`)
    }
  }

  const filhos = new Map<string, string[]>()
  for (const p of input) {
    if (valid.has(p.id) && p.pai) filhos.set(p.pai, [...(filhos.get(p.pai) ?? []), p.id])
  }
  const projects = input.map((p) => {
    const paiProj = p.pai && valid.has(p.id) ? byId.get(p.pai) : undefined
    return {
      ...p,
      filhos: filhos.get(p.id) ?? [],
      links: paiProj ? p.links.map((l) => ({ ...l, paiName: paiProj.name })) : p.links,
    }
  })
  return { projects, errors }
}

// ── EPIC 07 · 07.2: pausado × registro do autopilot ──────────────────────────

/**
 * loop do autopilot (chave de `loops/_global.yaml > modos`) -> id do projeto no hub.
 * Mesma correspondência que `autopilot/pendencias.py > PROJETOS` já usa (palavra do título -> id do hub);
 * o teste de `parse.test.ts` lê o `_global.yaml` real e falha se um loop novo ficar sem entrada aqui.
 */
export const LOOP_PARA_PROJETO: Record<string, string> = {
  artigos: 'demo-artigos',
  tarefas: 'demo-tarefas',
}

export function projetoDoLoop(loop: string): string | null {
  return LOOP_PARA_PROJETO[loop] ?? null
}

/**
 * Compara `modos` do registro do autopilot com `status: paused` do bloco. A fonte única segue sendo o
 * bloco; isto só devolve o aviso (por id de projeto) quando os dois divergem, nos dois sentidos:
 *  - loop `pausado` e o bloco diz outra coisa;
 *  - bloco `paused` e o loop segue `observar`/`autonomo`.
 * `semMapa` lista os loops sem projeto conhecido (o sync imprime; o teste de deriva pega).
 */
export function modoWarnings(
  projects: Pick<HubProject, 'id' | 'status'>[],
  modos: Record<string, string>,
): { avisos: Map<string, string[]>; semMapa: string[] } {
  const byId = new Map(projects.map((p) => [p.id, p]))
  const avisos = new Map<string, string[]>()
  const semMapa: string[] = []
  const add = (id: string, msg: string) => {
    const l = avisos.get(id) ?? []
    if (!l.includes(msg)) l.push(msg)
    avisos.set(id, l)
  }
  for (const [loop, modo] of Object.entries(modos)) {
    const pid = projetoDoLoop(loop)
    if (!pid) {
      semMapa.push(loop)
      continue
    }
    const p = byId.get(pid)
    if (!p) continue
    if (modo === 'pausado' && p.status !== 'paused') {
      add(pid, `autopilot: o loop "${loop}" está em modo pausado (loops/_global.yaml), mas o bloco hub: diz status "${p.status}" — alinhe um dos dois`)
    } else if (modo !== 'pausado' && p.status === 'paused') {
      add(pid, `autopilot: o bloco hub: diz status "paused", mas o loop "${loop}" está em modo "${modo}" (loops/_global.yaml) — alinhe um dos dois`)
    }
  }
  return { avisos, semMapa }
}

// ── MEMORY.md: nome humano + descrição + reminders ───────────────────────────

/**
 * Separa o frontmatter YAML (--- … ---) do corpo. Retorna os pares top-level
 * simples (key: value) e o corpo sem o frontmatter.
 */
export function splitFrontmatter(content: string): { data: Record<string, string>; body: string } {
  const m = content.match(/^---\n([\s\S]*?)\n---\n?/)
  if (!m) return { data: {}, body: content }
  const data: Record<string, string> = {}
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-zA-Z_][\w-]*):\s*(.+)$/)
    if (kv) data[kv[1]] = kv[2].trim()
  }
  return { data, body: content.slice(m[0].length) }
}

/** Primeiro título markdown (# Nome), senão `name` do frontmatter, senão fallback. */
export function deriveName(content: string, fallback: string): string {
  const { data, body } = splitFrontmatter(content)
  const h1 = body.match(/^#\s+(.+)$/m)
  if (h1) return h1[1].trim()
  if (data.name) return data.name
  return fallback
}

/**
 * Descrição do projeto: prefere o `description` do frontmatter (resumo limpo);
 * senão o primeiro parágrafo de prosa do corpo (pula heading/quote/lista/bloco).
 */
export function deriveDescription(content: string): string {
  const { data, body } = splitFrontmatter(content)
  if (data.description) return data.description.replace(/^["']|["']$/g, '').slice(0, 400)
  const lines = body.split('\n')
  let inHubBlock = false
  for (const line of lines) {
    const t = line.trim()
    if (t.includes(HUB_START)) inHubBlock = true
    if (t.includes(HUB_END)) {
      inHubBlock = false
      continue
    }
    if (inHubBlock) continue
    if (!t) continue
    if (t.startsWith('#')) continue
    if (t.startsWith('>')) continue
    if (t.startsWith('-') || t.startsWith('*')) continue
    if (t.startsWith('<!--')) continue
    if (t.startsWith('```')) continue
    return t.replace(/\*\*/g, '').replace(/`/g, '').slice(0, 400)
  }
  return ''
}

/**
 * Extrai a seção "## Lembretes" do MEMORY.md em reminders datados.
 * Cada bullet de topo `- **[AAAA-MM-DD] ...` vira um item; data e projeto
 * (via [[slug]] ou projects/x.md) são inferidos quando possível.
 */
export function parseReminders(memoryMd: string): HubReminder[] {
  const lines = memoryMd.split('\n')
  const out: HubReminder[] = []
  let inSection = false
  let current: string[] | null = null
  let idx = 0

  const flush = () => {
    if (!current) return
    const raw = current.join('\n').trim()
    if (raw) {
      const dateMatch = raw.match(/\[(\d{4}-\d{2}-\d{2})\]/)
      const linkMatch = raw.match(/\[\[([a-z0-9_/-]+)\]\]/i) || raw.match(/projects\/([a-z0-9_-]+)\.md/i)
      const text = raw
        .replace(/^\s*-\s*/, '')
        .replace(/\*\*/g, '')
        .trim()
      out.push({
        id: `reminder:${idx++}`,
        date: dateMatch?.[1],
        text,
        projectId: linkMatch ? slugify(linkMatch[1].replace(/^projects\//, '')) : undefined,
        raw,
      })
    }
    current = null
  }

  for (const line of lines) {
    if (/^##\s+Lembretes/i.test(line.trim())) {
      inSection = true
      continue
    }
    if (inSection && /^##\s+/.test(line.trim())) {
      flush()
      inSection = false
      continue
    }
    if (!inSection) continue
    if (line.trim().startsWith('>')) continue // protocolo, não é lembrete
    if (/^\s*-\s/.test(line)) {
      // novo bullet de topo
      if (!/^\s{2,}-/.test(line)) {
        flush()
        current = [line]
      } else if (current) {
        current.push(line)
      }
    } else if (current && line.trim()) {
      current.push(line)
    }
  }
  flush()
  return out
}
