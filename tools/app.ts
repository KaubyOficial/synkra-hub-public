/**
 * app.ts — a API local de write-back (Epic 7) como função: `buildApp(memoryDir)` devolve o Fastify SEM escutar.
 * `tools/server.ts` escuta na 5274; os testes (`roundtrip.test.ts`) usam `app.inject` contra uma cópia temporária.
 *
 * Mantém os arquivos memory/ como fonte da verdade: cada mutação reescreve APENAS o bloco hub: do projeto,
 * preservando a prosa. Guarda de conflito por mtime: se o arquivo mudou externamente desde a última vez que o
 * servidor o viu, recusa com 409 (a menos que force=true).
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, basename } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { buildHubData } from './sync.ts'
import { extractHubBlock, inferLinkType, replaceHubBlock, slugify, textoNoBlocoInvalido } from './parse.ts'
import { removeTaskSurgical, setTaskStatusSurgical, SurgicalError } from './surgical.ts'
import type { RawHubBlock, TaskStatus } from '../src/lib/types.ts'

interface LoadedBlock {
  file: string
  content: string
  raw: RawHubBlock
}
type Fail = { error: string; code: number }

export function buildApp(memoryDir: string): FastifyInstance {
  const projectsDir = join(memoryDir, 'projects')
  if (!existsSync(projectsDir)) throw new Error(`projects/ não encontrado em ${memoryDir}`)

  /** mtimes que o servidor já "viu" — base para detectar edição externa (S7.5). */
  const seenMtimes = new Map<string, number>()

  function fileForProject(projectId: string): string | null {
    for (const f of readdirSync(projectsDir)) {
      if (f.endsWith('.md') && slugify(basename(f, '.md')) === projectId) {
        return join(projectsDir, f)
      }
    }
    return null
  }

  function loadBlock(projectId: string): LoadedBlock | Fail {
    const file = fileForProject(projectId)
    if (!file) return { error: `projeto "${projectId}" não encontrado`, code: 404 }
    const content = readFileSync(file, 'utf8')
    const block = extractHubBlock(content)
    if (!block) return { error: `projeto "${projectId}" sem bloco hub:`, code: 409 }
    const raw = (parseYaml(block.yaml) as RawHubBlock | null) ?? {}
    return { file, content, raw }
  }

  /** Grava o arquivo inteiro já calculado, com a guarda de mtime. */
  function writeContent(lb: LoadedBlock, next: string, force: boolean): { mtime: number } | Fail {
    const current = statSync(lb.file).mtimeMs
    const seen = seenMtimes.get(lb.file)
    if (!force && seen != null && current !== seen) {
      return { error: 'arquivo modificado externamente desde a última sincronização (use force)', code: 409 }
    }
    writeFileSync(lb.file, next, 'utf8')
    const mtime = statSync(lb.file).mtimeMs
    seenMtimes.set(lb.file, mtime)
    return { mtime }
  }

  /** Reescreve só o miolo entre os marcadores; prosa intocada. */
  function writeBlock(lb: LoadedBlock, raw: RawHubBlock, force: boolean): { mtime: number } | Fail {
    return writeContent(lb, replaceHubBlock(lb.content, raw), force)
  }

  /** B-13: o primeiro campo de texto livre (que vai para o bloco `hub:`) com quebra de linha ou `<!--`/`-->`, como mensagem. */
  function textoRuim(campos: Record<string, unknown>): string | null {
    for (const [k, v] of Object.entries(campos)) {
      const m = textoNoBlocoInvalido(k, v)
      if (m) return m
    }
    return null
  }

  /** `taskId` = `<projeto>:task:<índice no bloco>`. */
  function taskIndex(taskId: string): number {
    return Number(String(taskId).split(':task:')[1])
  }

  /**
   * 08.3 — a task é endereçada pela POSIÇÃO; um comando que esperou na fila (clique online) pode chegar com a lista
   * já mudada e editar (ou APAGAR) a task errada. `titulo_esperado` é OPCIONAL: o front local não o manda e se
   * comporta como sempre; o trabalhador da nuvem manda sempre. Mesma leitura do arquivo (`lb`) que a gravação usa.
   * Devolve a recusa (409) quando o título naquela posição não é exatamente o esperado.
   */
  function listaMudou(raw: RawHubBlock, idx: number, esperado: unknown): Fail | null {
    if (esperado === undefined) return null
    if (typeof esperado !== 'string') return { error: 'titulo_esperado tem de ser texto', code: 400 }
    const atual = String(raw.tasks?.[idx]?.title ?? '').trim()
    if (atual !== esperado) {
      return { error: 'a lista mudou desde o clique; recarregue e tente de novo', code: 409 }
    }
    return null
  }

  const app = Fastify({ logger: false })

  // Recusa qualquer requisição que não venha do loopback (S7.1).
  app.addHook('onRequest', async (req, reply) => {
    const ip = req.ip
    const ok = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'
    if (!ok) {
      reply.code(403).send({ error: 'somente localhost' })
    }
  })

  app.get('/api/health', async () => ({ ok: true }))

  app.get('/api/data', async () => {
    const { data } = buildHubData(memoryDir)
    // Baseline de mtime após um load: edições passam a ser permitidas a partir daqui.
    for (const p of data.projects) seenMtimes.set(p.file, p.lastTouched)
    return data
  })

  interface PatchTaskBody {
    projectId: string
    taskId: string
    status?: TaskStatus
    due?: string | null
    force?: boolean
    /** 08.3: o título que a task tinha para quem clicou (opcional; ver `listaMudou`). */
    titulo_esperado?: string
  }
  app.patch('/api/task', async (req, reply) => {
    const b = req.body as PatchTaskBody
    const ruim = textoRuim({ titulo_esperado: b.titulo_esperado, status: b.status, due: b.due })
    if (ruim) return reply.code(400).send({ error: ruim })
    const lb = loadBlock(b.projectId)
    if ('error' in lb) return reply.code(lb.code).send({ error: lb.error })
    const idx = taskIndex(b.taskId)
    const tasks = lb.raw.tasks ?? []
    if (!Number.isInteger(idx) || !tasks[idx]) return reply.code(404).send({ error: 'task não encontrada' })
    const mudou = listaMudou(lb.raw, idx, b.titulo_esperado)
    if (mudou) return reply.code(mudou.code).send({ error: mudou.error })

    // Só o status mudou (arrastar no board, ciclar, «feito»): edição cirúrgica — o resto do bloco fica idêntico.
    if (b.status && b.due === undefined) {
      try {
        const res = writeContent(lb, setTaskStatusSurgical(lb.content, idx, b.status), b.force ?? false)
        if ('error' in res) return reply.code(res.code).send({ error: res.error })
        return { ok: true, mtime: res.mtime }
      } catch (e) {
        if (e instanceof SurgicalError) return reply.code(e.code).send({ error: e.message })
        throw e
      }
    }

    if (b.status) tasks[idx].status = b.status
    if (b.due === null) delete tasks[idx].due
    else if (b.due) tasks[idx].due = b.due
    lb.raw.tasks = tasks
    const res = writeBlock(lb, lb.raw, b.force ?? false)
    if ('error' in res) return reply.code(res.code).send({ error: res.error })
    return { ok: true, mtime: res.mtime }
  })

  interface RemoveTaskBody {
    projectId: string
    taskId: string
    force?: boolean
    /** 08.3: ver `listaMudou`. */
    titulo_esperado?: string
  }
  /**
   * «Não precisa mais» (EPIC 07 · 07.3): a linha da task SAI do bloco (sem ✅, sem riscado — a lista aberta só
   * guarda o que está aberto). Só roda por clique explícito do front; mesma guarda de mtime dos outros endpoints.
   */
  app.post('/api/task/remove', async (req, reply) => {
    const b = req.body as RemoveTaskBody
    const ruim = textoRuim({ titulo_esperado: b.titulo_esperado })
    if (ruim) return reply.code(400).send({ error: ruim })
    const lb = loadBlock(b.projectId)
    if ('error' in lb) return reply.code(lb.code).send({ error: lb.error })
    const idx = taskIndex(b.taskId)
    if (!Number.isInteger(idx) || !(lb.raw.tasks ?? [])[idx]) return reply.code(404).send({ error: 'task não encontrada' })
    const mudou = listaMudou(lb.raw, idx, b.titulo_esperado)
    if (mudou) return reply.code(mudou.code).send({ error: mudou.error })
    try {
      const res = writeContent(lb, removeTaskSurgical(lb.content, idx), b.force ?? false)
      if ('error' in res) return reply.code(res.code).send({ error: res.error })
      return { ok: true, mtime: res.mtime }
    } catch (e) {
      if (e instanceof SurgicalError) return reply.code(e.code).send({ error: e.message })
      throw e
    }
  })

  interface AddTaskBody {
    projectId: string
    title: string
    status?: TaskStatus
    due?: string
    force?: boolean
  }
  app.post('/api/task', async (req, reply) => {
    const b = req.body as AddTaskBody
    if (!b.title?.trim()) return reply.code(400).send({ error: 'title obrigatório' })
    const ruim = textoRuim({ title: b.title, status: b.status, due: b.due })
    if (ruim) return reply.code(400).send({ error: ruim })
    const lb = loadBlock(b.projectId)
    if ('error' in lb) return reply.code(lb.code).send({ error: lb.error })
    lb.raw.tasks = lb.raw.tasks ?? []
    const task: { title: string; status: TaskStatus; due?: string } = {
      title: b.title.trim(),
      status: b.status ?? 'todo',
    }
    if (b.due) task.due = b.due
    lb.raw.tasks.push(task)
    const res = writeBlock(lb, lb.raw, b.force ?? false)
    if ('error' in res) return reply.code(res.code).send({ error: res.error })
    return { ok: true }
  })

  interface AddLinkBody {
    projectId: string
    label: string
    url: string
    type?: string
    force?: boolean
  }
  app.post('/api/link', async (req, reply) => {
    const b = req.body as AddLinkBody
    if (!b.url?.trim()) return reply.code(400).send({ error: 'url obrigatória' })
    const ruim = textoRuim({ label: b.label, url: b.url, type: b.type })
    if (ruim) return reply.code(400).send({ error: ruim })
    const lb = loadBlock(b.projectId)
    if ('error' in lb) return reply.code(lb.code).send({ error: lb.error })
    lb.raw.links = lb.raw.links ?? []
    lb.raw.links.push({
      label: b.label?.trim() || b.url.trim(),
      url: b.url.trim(),
      type: b.type || inferLinkType(b.url),
    })
    const res = writeBlock(lb, lb.raw, b.force ?? false)
    if ('error' in res) return reply.code(res.code).send({ error: res.error })
    return { ok: true }
  })

  interface ProgressBody {
    projectId: string
    progress: number | 'auto'
    force?: boolean
  }
  app.patch('/api/progress', async (req, reply) => {
    const b = req.body as ProgressBody
    const lb = loadBlock(b.projectId)
    if ('error' in lb) return reply.code(lb.code).send({ error: lb.error })
    if (b.progress === 'auto') delete lb.raw.progress
    else lb.raw.progress = Math.max(0, Math.min(100, Math.round(b.progress)))
    const res = writeBlock(lb, lb.raw, b.force ?? false)
    if ('error' in res) return reply.code(res.code).send({ error: res.error })
    return { ok: true }
  })

  return app
}
