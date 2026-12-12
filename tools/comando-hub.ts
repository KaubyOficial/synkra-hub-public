/**
 * comando-hub.ts — 08.3. A escrita do grid (task, link, progresso) pedida pelo SITE, executada no PC SEM abrir servidor.
 *
 * O trabalhador da nuvem (`autopilot/comandos.py`) roda este arquivo num processo curto, sem janela, com teto de tempo:
 *
 *   node node_modules/tsx/dist/cli.mjs tools/comando-hub.ts      (a entrada vai por stdin, UM objeto JSON)
 *   {"memoryDir"?: "…", "nome": "task_patch", "projectId": "demo", "args": {…}}
 *
 * e recebe UMA linha JSON no stdout: `{"ok": true, "code": 200}` ou `{"ok": false, "code": 409, "error": "…"}`.
 *
 * Por que assim (decisão da 08.3, em `docs/nuvem/08-comandos.md`): as regras de edição moram nas rotas de `tools/app.ts`
 * e NÃO são copiadas — este módulo chama `buildApp(memoryDir).inject(...)`, as MESMAS rotas que o `server.ts` expõe na
 * 5274, sem porta, sem servidor permanente. Nada aqui depende de a 5274 estar de pé; se ela estiver, os dois escritores
 * se enxergam pela guarda de mtime (quem escreve depois de uma mudança alheia leva 409, nunca sobrescreve).
 *
 * Regras que mandam:
 *  • `force` NUNCA é enviado às rotas (o campo nem existe na lista branca de cada comando).
 *  • `task_patch` e `task_remove` exigem `titulo_esperado` (a task é endereçada por posição): a rota compara o título
 *    daquela posição com o arquivo lido na MESMA leitura que grava.
 *  • `projectId` precisa ter a forma de um slug (nunca caminho); quem decide se o projeto existe é `fileForProject`
 *    (compara slugs dos arquivos reais de `projects/`; o texto recebido nunca vira caminho).
 *  • Baseline de mtime: um `GET /api/data` antes das escritas — um arquivo editado por fora DEPOIS dele (durante o
 *    comando) dá 409 em vez de ser sobrescrito.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_MEMORY_DIR } from './sync.ts'
import { buildApp } from './app.ts'
import { textoNoBlocoInvalido } from './parse.ts'

export const NOMES_HUB = ['task_patch', 'task_remove', 'task_add', 'link_add', 'progress_set'] as const
export type NomeHub = (typeof NOMES_HUB)[number]

export interface ComandoHub {
  nome: string
  projectId: string
  args: Record<string, unknown>
}
export interface ResultadoHub {
  ok: boolean
  code: number
  error?: string
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/
const STATUS = ['todo', 'doing', 'done', 'blocked']
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/
const TIPOS_LINK = ['youtube', 'doc', 'sheet', 'form', 'drive', 'ac', 'site', 'repo', 'other']
const CAMPOS: Record<NomeHub, readonly string[]> = {
  task_patch: ['taskId', 'titulo_esperado', 'status', 'due'],
  task_remove: ['taskId', 'titulo_esperado'],
  task_add: ['title', 'status', 'due'],
  link_add: ['label', 'url', 'type'],
  progress_set: ['progress'],
}

const recusa = (code: number, error: string): ResultadoHub => ({ ok: false, code, error })
const texto = (v: unknown): v is string => typeof v === 'string'

/** Valida e monta o corpo da rota (só campos da lista branca; `force` nunca entra). Devolve a recusa ou o pedido. */
function montar(c: ComandoHub): ResultadoHub | { method: 'PATCH' | 'POST'; url: string; payload: Record<string, unknown> } {
  if (!(NOMES_HUB as readonly string[]).includes(c.nome)) return recusa(400, `comando desconhecido: ${String(c.nome).slice(0, 40)}`)
  const nome = c.nome as NomeHub
  if (!texto(c.projectId) || !SLUG.test(c.projectId)) return recusa(400, 'projectId inválido')
  const a = c.args && typeof c.args === 'object' && !Array.isArray(c.args) ? c.args : null
  if (!a) return recusa(400, 'args inválido')
  for (const k of Object.keys(a)) if (!CAMPOS[nome].includes(k)) return recusa(400, `campo desconhecido: ${k.slice(0, 40)}`)
  // B-13: quebra de linha e `<!--`/`-->` em texto livre corrompem o bloco `hub:` (a mesma regra está nas rotas de `app.ts`)
  for (const k of ['title', 'label', 'titulo_esperado']) {
    const m = textoNoBlocoInvalido(k, a[k])
    if (m) return recusa(400, m)
  }
  const payload: Record<string, unknown> = { projectId: c.projectId }

  if (nome === 'task_patch' || nome === 'task_remove') {
    if (!texto(a.taskId) || !a.taskId.startsWith(`${c.projectId}:task:`) || !/^\d{1,5}$/.test(a.taskId.slice(c.projectId.length + 6))) {
      return recusa(400, 'taskId inválido')
    }
    if (!texto(a.titulo_esperado) || !a.titulo_esperado.trim()) return recusa(400, 'titulo_esperado é obrigatório')
    payload.taskId = a.taskId
    payload.titulo_esperado = a.titulo_esperado
  }
  if (nome === 'task_patch') {
    if (a.status !== undefined) {
      if (!texto(a.status) || !STATUS.includes(a.status)) return recusa(400, 'status inválido')
      payload.status = a.status
    }
    if (a.due !== undefined) {
      if (a.due !== null && !(texto(a.due) && DATA_ISO.test(a.due))) return recusa(400, 'due inválido (AAAA-MM-DD ou null)')
      payload.due = a.due
    }
    if (payload.status === undefined && payload.due === undefined) return recusa(400, 'nada a mudar (status ou due)')
    return { method: 'PATCH', url: '/api/task', payload }
  }
  if (nome === 'task_remove') return { method: 'POST', url: '/api/task/remove', payload }
  if (nome === 'task_add') {
    if (!texto(a.title) || !a.title.trim() || a.title.length > 300) return recusa(400, 'title inválido')
    payload.title = a.title
    if (a.status !== undefined) {
      if (!texto(a.status) || !STATUS.includes(a.status)) return recusa(400, 'status inválido')
      payload.status = a.status
    }
    if (a.due !== undefined && a.due !== null) {
      if (!texto(a.due) || !DATA_ISO.test(a.due)) return recusa(400, 'due inválido (AAAA-MM-DD)')
      payload.due = a.due
    }
    return { method: 'POST', url: '/api/task', payload }
  }
  if (nome === 'link_add') {
    if (!texto(a.url) || !/^https?:\/\/[^\s<>"']{4,2000}$/.test(a.url)) return recusa(400, 'url inválida (http ou https)')
    if (!texto(a.label) || a.label.length > 200) return recusa(400, 'label inválido')
    payload.url = a.url
    payload.label = a.label
    if (a.type !== undefined) {
      if (!texto(a.type) || !TIPOS_LINK.includes(a.type)) return recusa(400, 'type inválido')
      payload.type = a.type
    }
    return { method: 'POST', url: '/api/link', payload }
  }
  // progress_set
  if (a.progress === 'auto') payload.progress = 'auto'
  else if (typeof a.progress === 'number' && Number.isInteger(a.progress) && a.progress >= 0 && a.progress <= 100) payload.progress = a.progress
  else return recusa(400, 'progress inválido (0 a 100 ou "auto")')
  return { method: 'PATCH', url: '/api/progress', payload }
}

/** Executa UM comando contra a pasta de memória. Nunca levanta por erro de negócio: devolve `{ok:false, code, error}`. */
export async function executarComandoHub(memoryDir: string, comando: ComandoHub): Promise<ResultadoHub> {
  const pedido = montar(comando)
  if ('ok' in pedido) return pedido
  if (!existsSync(join(memoryDir, 'projects'))) return recusa(500, 'a pasta de memória não foi encontrada neste PC')
  const app = buildApp(memoryDir)
  try {
    await app.inject({ method: 'GET', url: '/api/data' }) // baseline de mtime de TODOS os arquivos (a guarda das rotas)
    const res = await app.inject({ method: pedido.method, url: pedido.url, payload: pedido.payload })
    if (res.statusCode === 200) return { ok: true, code: 200 }
    let erro = `erro ${res.statusCode}`
    try {
      const j = JSON.parse(res.body) as { error?: unknown }
      if (typeof j.error === 'string') erro = j.error
    } catch {
      /* corpo que não é JSON: fica o código */
    }
    return recusa(res.statusCode, erro)
  } finally {
    await app.close()
  }
}

async function lerStdin(): Promise<string> {
  const partes: Buffer[] = []
  for await (const p of process.stdin) partes.push(p as Buffer)
  return Buffer.concat(partes).toString('utf8')
}

const principal = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (principal) {
  void (async () => {
    let saida: ResultadoHub
    try {
      const entrada = JSON.parse(await lerStdin()) as { memoryDir?: string | null; nome: string; projectId: string; args: Record<string, unknown> }
      const dir = entrada.memoryDir ? resolve(entrada.memoryDir) : DEFAULT_MEMORY_DIR
      saida = await executarComandoHub(dir, { nome: entrada.nome, projectId: entrada.projectId, args: entrada.args })
    } catch (e) {
      saida = recusa(500, `falha no PC: ${e instanceof Error ? e.name : 'erro'}`)
    }
    process.stdout.write(JSON.stringify(saida) + '\n')
  })()
}
