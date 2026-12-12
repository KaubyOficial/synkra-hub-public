import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { extractHubBlock, normalizeProject, parseHubYaml, replaceHubBlock } from './parse.ts'
import { removeTaskSurgical, setTaskStatusSurgical } from './surgical.ts'
import { buildApp } from './app.ts'
import type { RawHubBlock } from '../src/lib/types.ts'

const FILE = `# Projeto Demo

Prosa importante antes do bloco que NÃO pode ser tocada.

<!-- hub:start -->
status: active
progress: auto
tags: [a, b]
tasks:
  - { title: Primeira, status: todo }
  - { title: Segunda, status: done }
<!-- hub:end -->

## Detalhes
Mais prosa depois do bloco. Também intocável.
`

describe('write-back round-trip (S9.2)', () => {
  it('patch de status reescreve só o bloco e preserva a prosa', () => {
    const raw = parseYaml(extractHubBlock(FILE)!.yaml) as RawHubBlock
    raw.tasks![0].status = 'doing'
    const next = replaceHubBlock(FILE, raw)

    // Prosa preservada exatamente.
    expect(next).toContain('Prosa importante antes do bloco que NÃO pode ser tocada.')
    expect(next).toContain('## Detalhes')
    expect(next).toContain('Mais prosa depois do bloco. Também intocável.')

    // Bloco mudou.
    const reparsed = parseYaml(extractHubBlock(next)!.yaml) as RawHubBlock
    expect(reparsed.tasks![0].status).toBe('doing')
    expect(reparsed.tasks![1].status).toBe('done')
  })

  it('re-parsear o resultado produz o mesmo HubProject esperado', () => {
    const raw = parseHubYaml(extractHubBlock(FILE)!.yaml, 'f', 1)
    raw.tasks!.push({ title: 'Terceira', status: 'done' })
    const next = replaceHubBlock(FILE, raw)
    const block = extractHubBlock(next)!
    const { project } = normalizeProject(parseHubYaml(block.yaml, 'f', block.startLine), {
      id: 'demo',
      file: 'f',
      startLine: block.startLine,
      fallbackName: 'Demo',
      description: '',
      mtime: 1,
    })
    expect(project.tasks).toHaveLength(3)
    // 2 de 3 done → 67
    expect(project.progress).toBe(67)
  })

  it('é idempotente: round-trip sem mudança preserva os dados', () => {
    const raw = parseYaml(extractHubBlock(FILE)!.yaml) as RawHubBlock
    const a = replaceHubBlock(FILE, raw)
    const b = replaceHubBlock(a, parseYaml(extractHubBlock(a)!.yaml) as RawHubBlock)
    expect(extractHubBlock(a)!.yaml).toBe(extractHubBlock(b)!.yaml)
  })
})

// ── EPIC 07 · 07.3 — botões «feito» / «não precisa mais» (edição cirúrgica do bloco) ──────────────────────────

/** Bloco "sujo" de propósito: comentários, linhas `{ … }`, task em bloco multilinha, aspas, texto longo, prosa. */
const SUJO = `# Projeto Sujo

Prosa antes. Não pode mudar um byte.

<!-- hub:start -->
status: active
progress: auto   # comentário na linha do progress
tags: [a, b]
# --- tarefas ---
tasks:
  - { title: Primeira, status: todo, due: 2020-01-01 }   # comentário no fim da linha
  # comentário solto entre tasks
  - title: Segunda em bloco
    status: doing
    due: 2020-02-02
    sub: Produto 2
  - { title: "Terceira: com aspas", status: "todo" }
  - { title: Sem status }
  - title: >-
      Diário longo que a pessoa escreveu ocupando
      várias linhas no arquivo de memória
    status: blocked
  - { title: Última, status: done }
links:
  - { label: Repo, url: "https://github.com/x/y", type: repo }  # link
<!-- hub:end -->

## Detalhes
Prosa depois. Também intocável.
`

const lines = (s: string) => s.split('\n')
const tasksOf = (s: string) => (parseYaml(extractHubBlock(s)!.yaml) as RawHubBlock).tasks!
const PRIMEIRA = '  - { title: Primeira, status: todo, due: 2020-01-01 }   # comentário no fim da linha'

describe('edição cirúrgica das tasks (07.3)', () => {
  it('«feito»: troca só o valor do status; todo o resto fica byte a byte igual', () => {
    const next = setTaskStatusSurgical(SUJO, 0, 'done')
    const a = lines(SUJO)
    const b = lines(next)
    expect(b).toHaveLength(a.length)
    const diff = a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y)
    expect(diff).toEqual([[PRIMEIRA, PRIMEIRA.replace('status: todo', 'status: done')]])
    expect(tasksOf(next)[0].status).toBe('done')
  })

  it('«feito» em task de bloco multilinha e em task com status entre aspas (mantém as aspas)', () => {
    const blocoMulti = setTaskStatusSurgical(SUJO, 1, 'done')
    expect(blocoMulti).toContain('    status: done\n    due: 2020-02-02\n    sub: Produto 2')
    expect(tasksOf(blocoMulti)[1]).toMatchObject({ title: 'Segunda em bloco', status: 'done', sub: 'Produto 2' })
    const aspas = setTaskStatusSurgical(SUJO, 2, 'done')
    expect(aspas).toContain('{ title: "Terceira: com aspas", status: "done" }')
    expect(lines(aspas).filter((l, i) => l !== lines(SUJO)[i])).toHaveLength(1)
  })

  it('«feito» em task SEM a chave status acrescenta `status: done` (flow e bloco), sem mexer no resto', () => {
    const flow = setTaskStatusSurgical(SUJO, 3, 'done')
    expect(flow).toContain('  - { title: Sem status, status: done }')
    expect(lines(flow).filter((l, i) => l !== lines(SUJO)[i])).toHaveLength(1)

    const bloco = '<!-- hub:start -->\ntasks:\n  - title: X\n    due: 2020-01-01\n  - title: Y\n<!-- hub:end -->\n'
    const out = setTaskStatusSurgical(bloco, 0, 'done')
    expect(out).toBe('<!-- hub:start -->\ntasks:\n  - title: X\n    due: 2020-01-01\n    status: done\n  - title: Y\n<!-- hub:end -->\n')
  })

  it('«não precisa mais»: SÓ a linha da task sai — comentários, `{ … }` e prosa das outras ficam idênticos', () => {
    const next = removeTaskSurgical(SUJO, 0)
    expect(next).toBe(SUJO.replace(PRIMEIRA + '\n', ''))
    expect(next).toContain('# comentário solto entre tasks')
    expect(next).toContain('# --- tarefas ---')
    expect(tasksOf(next)).toHaveLength(5)
  })

  it('remove task de bloco multilinha e a de texto dobrado (todas as linhas dela), sem tocar nas vizinhas', () => {
    const semSegunda = removeTaskSurgical(SUJO, 1)
    expect(semSegunda).not.toContain('Segunda em bloco')
    expect(semSegunda).not.toContain('sub: Produto 2')
    expect(semSegunda).toContain('  # comentário solto entre tasks\n  - { title: "Terceira: com aspas", status: "todo" }')
    const semDiario = removeTaskSurgical(SUJO, 4)
    expect(semDiario).not.toContain('Diário longo')
    expect(semDiario).not.toContain('várias linhas no arquivo')
    expect(semDiario).toContain('  - { title: Sem status }\n  - { title: Última, status: done }')
  })

  it('remover a última task e a única task deixa um bloco que ainda faz parse', () => {
    const semUltima = removeTaskSurgical(SUJO, 5)
    expect(tasksOf(semUltima)).toHaveLength(5)
    expect(semUltima).toContain('links:')
    const unica = '<!-- hub:start -->\nstatus: active\ntasks:\n  - { title: Só, status: todo }\n<!-- hub:end -->\n'
    const vazio = removeTaskSurgical(unica, 0)
    expect(vazio).toBe('<!-- hub:start -->\nstatus: active\ntasks:\n<!-- hub:end -->\n')
    expect(parseYaml(extractHubBlock(vazio)!.yaml)).toEqual({ status: 'active', tasks: null })
  })

  it('índice inexistente → erro 404; a prosa fora do bloco nunca muda', () => {
    expect(() => removeTaskSurgical(SUJO, 99)).toThrow(/task não encontrada/)
    expect(() => setTaskStatusSurgical(SUJO, 99, 'done')).toThrow(/task não encontrada/)
    const next = removeTaskSurgical(SUJO, 2)
    expect(next.slice(0, next.indexOf('<!-- hub:start -->'))).toBe(SUJO.slice(0, SUJO.indexOf('<!-- hub:start -->')))
    expect(next.slice(next.indexOf('<!-- hub:end -->'))).toBe(SUJO.slice(SUJO.indexOf('<!-- hub:end -->')))
  })
})

describe('API de write-back: os 2 botões de tarefa vencida (07.3)', () => {
  let dir: string
  let file: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hub-roundtrip-'))
    mkdirSync(join(dir, 'projects'))
    file = join(dir, 'projects', 'demo_sujo.md')
    writeFileSync(file, SUJO, 'utf8')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('PATCH /api/task {status: done} grava só a linha da task (comentários e `{ … }` intactos)', async () => {
    const app = buildApp(dir)
    const res = await app.inject({ method: 'PATCH', url: '/api/task', payload: { projectId: 'demo-sujo', taskId: 'demo-sujo:task:0', status: 'done' } })
    expect(res.statusCode).toBe(200)
    expect(readFileSync(file, 'utf8')).toBe(setTaskStatusSurgical(SUJO, 0, 'done'))
    expect(readFileSync(file, 'utf8')).toContain('# comentário no fim da linha')
    await app.close()
  })

  it('POST /api/task/remove tira a linha da task do bloco; o resto do arquivo fica idêntico', async () => {
    const app = buildApp(dir)
    const res = await app.inject({ method: 'POST', url: '/api/task/remove', payload: { projectId: 'demo-sujo', taskId: 'demo-sujo:task:1' } })
    expect(res.statusCode).toBe(200)
    const depois = readFileSync(file, 'utf8')
    expect(depois).toBe(removeTaskSurgical(SUJO, 1))
    expect(depois).not.toContain('Segunda em bloco')
    expect(depois).not.toContain('✅')
    expect(depois).not.toContain('~~')
    // a próxima task ocupa o índice 1 (por isso o front recarrega os dados depois do remove)
    expect(tasksOf(depois)[1].title).toBe('Terceira: com aspas')
    await app.close()
  })

  it('task inexistente → 404 e o arquivo não muda; projeto inexistente → 404', async () => {
    const app = buildApp(dir)
    const r1 = await app.inject({ method: 'POST', url: '/api/task/remove', payload: { projectId: 'demo-sujo', taskId: 'demo-sujo:task:42' } })
    const r2 = await app.inject({ method: 'POST', url: '/api/task/remove', payload: { projectId: 'nao-existe', taskId: 'x:task:0' } })
    expect([r1.statusCode, r2.statusCode]).toEqual([404, 404])
    expect(readFileSync(file, 'utf8')).toBe(SUJO)
    await app.close()
  })

  it('guarda de mtime: arquivo editado por fora depois do /api/data → 409 e nada é gravado; force=true grava', async () => {
    const app = buildApp(dir)
    await app.inject({ method: 'GET', url: '/api/data' })
    const externo = SUJO.replace('Prosa antes.', 'Prosa antes (editada por fora).')
    writeFileSync(file, externo, 'utf8')
    const t = new Date(Date.now() + 5000)
    utimesSync(file, t, t)
    const bloqueado = await app.inject({ method: 'POST', url: '/api/task/remove', payload: { projectId: 'demo-sujo', taskId: 'demo-sujo:task:0' } })
    expect(bloqueado.statusCode).toBe(409)
    expect(readFileSync(file, 'utf8')).toBe(externo)
    const forcado = await app.inject({ method: 'POST', url: '/api/task/remove', payload: { projectId: 'demo-sujo', taskId: 'demo-sujo:task:0', force: true } })
    expect(forcado.statusCode).toBe(200)
    expect(readFileSync(file, 'utf8')).toBe(removeTaskSurgical(externo, 0))
    await app.close()
  })

  it('só localhost: pedido de IP externo é recusado (403)', async () => {
    const app = buildApp(dir)
    const res = await app.inject({ method: 'POST', url: '/api/task/remove', remoteAddress: '192.168.0.9', payload: { projectId: 'demo-sujo', taskId: 'demo-sujo:task:0' } })
    expect(res.statusCode).toBe(403)
    expect(readFileSync(file, 'utf8')).toBe(SUJO)
    await app.close()
  })
})
