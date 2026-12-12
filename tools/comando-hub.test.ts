/**
 * 08.3 — a escrita do grid pedida pelo site (`tools/comando-hub.ts`) e o `titulo_esperado` opcional de `tools/app.ts`.
 * Tudo em pasta temporária: a memória de verdade nunca é tocada.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { executarComandoHub } from './comando-hub.ts'
import { buildApp } from './app.ts'
import { removeTaskSurgical, setTaskStatusSurgical } from './surgical.ts'

const ARQ = `# Projeto Demo

Prosa antes. Não pode mudar um byte.

<!-- hub:start -->
status: active
progress: auto
tasks:
  - { title: Primeira, status: todo }   # comentário
  - { title: Segunda, status: doing }
  - { title: Terceira, status: todo, due: 2026-12-01 }
links:
  - { label: Repo, url: "https://github.com/x/y", type: repo }
<!-- hub:end -->

## Detalhes
Prosa depois.
`

let dir: string
let arq: string
const ler = () => readFileSync(arq, 'utf8')
const cmd = (nome: string, args: Record<string, unknown>, projectId = 'demo') => executarComandoHub(dir, { nome, projectId, args })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hub-comando-'))
  mkdirSync(join(dir, 'projects'))
  arq = join(dir, 'projects', 'demo.md')
  writeFileSync(arq, ARQ, 'utf8')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('B-13: quebra de linha e marcador do bloco `hub:` em texto livre', () => {
  const RUINS = ['linha1\n<!-- hub:end -->\nresto', 'a\r\nb', 'a\nb', 'a <!-- b', 'a --> b', '<!-- hub:end -->']

  it('executarComandoHub recusa com 400 e o arquivo fica byte a byte igual', async () => {
    for (const r of RUINS) {
      for (const [nome, args] of [
        ['task_add', { title: r }],
        ['link_add', { label: r, url: 'https://exemplo.com/a' }],
        ['task_patch', { taskId: 'demo:task:0', titulo_esperado: r, status: 'done' }],
        ['task_remove', { taskId: 'demo:task:0', titulo_esperado: r }],
      ] as const) {
        const res = await cmd(nome, args)
        expect(res.ok, `${nome} ${JSON.stringify(r)}`).toBe(false)
        expect(res.code).toBe(400)
        expect(res.error).toMatch(/quebra de linha|marcador/)
        expect(ler()).toBe(ARQ)
      }
    }
  })

  it('as rotas locais (o hub local usa) respondem 400 em portugues e nao gravam', async () => {
    const app = buildApp(dir)
    for (const r of RUINS) {
      const t = await app.inject({ method: 'POST', url: '/api/task', payload: { projectId: 'demo', title: r } })
      const l = await app.inject({ method: 'POST', url: '/api/link', payload: { projectId: 'demo', label: r, url: 'https://exemplo.com/a' } })
      const l2 = await app.inject({ method: 'POST', url: '/api/link', payload: { projectId: 'demo', label: 'ok', url: 'https://exemplo.com/x', type: r } })
      const p = await app.inject({ method: 'PATCH', url: '/api/task', payload: { projectId: 'demo', taskId: 'demo:task:0', status: 'done', titulo_esperado: r } })
      const d = await app.inject({ method: 'POST', url: '/api/task/remove', payload: { projectId: 'demo', taskId: 'demo:task:0', titulo_esperado: r } })
      for (const x of [t, l, l2, p, d]) {
        expect(x.statusCode).toBe(400)
        expect(x.json().error).toMatch(/quebra de linha|marcador/)
      }
    }
    expect(ler()).toBe(ARQ)
    await app.close()
  })

  it('texto normal continua gravando (dois-pontos, cerquilha, aspas)', async () => {
    const res = await cmd('task_add', { title: 'com: dois-pontos # e "aspas"' })
    expect(res).toEqual({ ok: true, code: 200 })
    expect(ler()).toContain('dois-pontos')
  })
})

describe('titulo_esperado (as rotas do write-back)', () => {
  it('título errado → 409, arquivo byte a byte igual; sem o campo o comportamento é o de sempre', async () => {
    const app = buildApp(dir)
    const errado = await app.inject({ method: 'POST', url: '/api/task/remove', payload: { projectId: 'demo', taskId: 'demo:task:0', titulo_esperado: 'Outra coisa' } })
    expect(errado.statusCode).toBe(409)
    expect(errado.json().error).toBe('a lista mudou desde o clique; recarregue e tente de novo')
    const errado2 = await app.inject({ method: 'PATCH', url: '/api/task', payload: { projectId: 'demo', taskId: 'demo:task:1', status: 'done', titulo_esperado: 'Primeira' } })
    expect(errado2.statusCode).toBe(409)
    expect(ler()).toBe(ARQ)
    // o front local não manda o campo: grava como antes
    const local = await app.inject({ method: 'PATCH', url: '/api/task', payload: { projectId: 'demo', taskId: 'demo:task:1', status: 'done' } })
    expect(local.statusCode).toBe(200)
    expect(ler()).toBe(setTaskStatusSurgical(ARQ, 1, 'done'))
    await app.close()
  })

  it('titulo_esperado que não é texto → 400 e nada muda', async () => {
    const app = buildApp(dir)
    const r = await app.inject({ method: 'POST', url: '/api/task/remove', payload: { projectId: 'demo', taskId: 'demo:task:0', titulo_esperado: 7 } })
    expect(r.statusCode).toBe(400)
    expect(ler()).toBe(ARQ)
    await app.close()
  })
})

describe('executarComandoHub', () => {
  it('task_patch com o título certo muda SÓ a linha daquela task', async () => {
    const r = await cmd('task_patch', { taskId: 'demo:task:1', titulo_esperado: 'Segunda', status: 'done' })
    expect(r).toEqual({ ok: true, code: 200 })
    expect(ler()).toBe(setTaskStatusSurgical(ARQ, 1, 'done'))
    const a = ARQ.split('\n')
    const b = ler().split('\n')
    expect(a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y)).toHaveLength(1)
  })

  it('título errado (a lista mudou) → 409 e o arquivo fica byte a byte igual, em patch e em remove', async () => {
    for (const [nome, extra] of [['task_patch', { status: 'done' }], ['task_remove', {}]] as const) {
      const r = await cmd(nome, { taskId: 'demo:task:0', titulo_esperado: 'Segunda', ...extra })
      expect(r.ok).toBe(false)
      expect(r.code).toBe(409)
      expect(r.error).toBe('a lista mudou desde o clique; recarregue e tente de novo')
      expect(ler()).toBe(ARQ)
    }
  })

  it('a lista andou (uma task saiu): o comando que mira a posição antiga NÃO apaga a task que ocupou o lugar', async () => {
    writeFileSync(arq, removeTaskSurgical(ARQ, 0), 'utf8') // "Segunda" passa a ser a posição 0
    const depois = ler()
    const r = await cmd('task_remove', { taskId: 'demo:task:0', titulo_esperado: 'Primeira' })
    expect(r.code).toBe(409)
    expect(ler()).toBe(depois)
  })

  it('task_remove com o título certo tira só aquela linha', async () => {
    const r = await cmd('task_remove', { taskId: 'demo:task:2', titulo_esperado: 'Terceira' })
    expect(r.ok).toBe(true)
    expect(ler()).toBe(removeTaskSurgical(ARQ, 2))
  })

  it('task_patch e task_remove SEM titulo_esperado são recusados (obrigatório aqui)', async () => {
    for (const [nome, extra] of [['task_patch', { status: 'done' }], ['task_remove', {}]] as const) {
      const r = await cmd(nome, { taskId: 'demo:task:0', ...extra })
      expect(r.code).toBe(400)
      expect(r.error).toContain('titulo_esperado')
    }
    expect(ler()).toBe(ARQ)
  })

  it('projectId com caminho (.., barras) é recusado e nada é tocado', async () => {
    for (const p of ['..', '../demo', 'a/b', 'a\\b', '..\\x', 'demo/../demo', '/etc', 'C:\\x', 'DEMO', '']) {
      const r = await cmd('task_add', { title: 'x' }, p)
      expect(r.ok, `projectId ${p}`).toBe(false)
      expect(r.code).toBe(400)
    }
    expect(ler()).toBe(ARQ)
    const inexistente = await cmd('task_add', { title: 'x' }, 'nao-existe')
    expect(inexistente.code).toBe(404)
  })

  it('campo desconhecido (inclusive force) é recusado; nome desconhecido também', async () => {
    expect((await cmd('task_add', { title: 'x', force: true })).code).toBe(400)
    expect((await cmd('task_patch', { taskId: 'demo:task:0', titulo_esperado: 'Primeira', status: 'done', force: true })).code).toBe(400)
    expect((await cmd('rm_rf', {})).code).toBe(400)
    expect(ler()).toBe(ARQ)
  })

  it('task_add, link_add e progress_set gravam pelas rotas de sempre e a prosa não muda', async () => {
    expect((await cmd('task_add', { title: 'Nova', status: 'doing', due: '2026-12-31' })).ok).toBe(true)
    expect((await cmd('link_add', { label: 'Doc', url: 'https://exemplo.com/a', type: 'doc' })).ok).toBe(true)
    expect((await cmd('progress_set', { progress: 40 })).ok).toBe(true)
    const t = ler()
    expect(t).toContain('title: Nova')
    expect(t).toContain('https://exemplo.com/a')
    expect(t).toContain('progress: 40')
    expect(t.startsWith('# Projeto Demo\n\nProsa antes. Não pode mudar um byte.\n')).toBe(true)
    expect(t.endsWith('## Detalhes\nProsa depois.\n')).toBe(true)
  })

  it('valores fora do contrato são recusados (status, due, url, progress)', async () => {
    const casos: Array<[string, Record<string, unknown>]> = [
      ['task_add', { title: 'x', status: 'feito' }],
      ['task_add', { title: 'x', due: 'amanhã' }],
      ['task_add', { title: '   ' }],
      ['link_add', { label: 'x', url: 'javascript:alert(1)' }],
      ['link_add', { label: 'x', url: 'file:///C:/x' }],
      ['progress_set', { progress: 101 }],
      ['progress_set', { progress: '40' }],
      ['progress_set', { progress: 1.5 }],
    ]
    for (const [nome, args] of casos) expect((await cmd(nome, args)).code, `${nome} ${JSON.stringify(args)}`).toBe(400)
    expect(ler()).toBe(ARQ)
  })

  it('guarda de mtime: arquivo editado por fora DEPOIS do baseline do comando não é sobrescrito (a guarda é a das rotas)', async () => {
    // simula o servidor local de pé (5274): ele viu o arquivo, a gente grava, e a escrita DELE depois leva 409
    const vivo = buildApp(dir)
    await vivo.inject({ method: 'GET', url: '/api/data' })
    const r = await cmd('task_patch', { taskId: 'demo:task:1', titulo_esperado: 'Segunda', status: 'done' })
    expect(r.ok).toBe(true)
    const gravado = ler()
    const t = new Date(Date.now() + 5000)
    utimesSync(arq, t, t) // garante que o mtime difere do baseline do servidor vivo
    const dele = await vivo.inject({ method: 'PATCH', url: '/api/task', payload: { projectId: 'demo', taskId: 'demo:task:0', status: 'done' } })
    expect(dele.statusCode).toBe(409)
    expect(ler()).toBe(gravado)
    // e o contrário: depois que o servidor vivo grava, o comando seguinte (baseline novo) também grava
    await vivo.inject({ method: 'GET', url: '/api/data' })
    const dele2 = await vivo.inject({ method: 'PATCH', url: '/api/task', payload: { projectId: 'demo', taskId: 'demo:task:0', status: 'done' } })
    expect(dele2.statusCode).toBe(200)
    const r2 = await cmd('task_remove', { taskId: 'demo:task:2', titulo_esperado: 'Terceira' })
    expect(r2.ok).toBe(true)
    expect(ler()).not.toContain('Terceira')
    expect(ler()).toContain('Primeira, status: done')
    await vivo.close()
  })

  it('pasta de memória sem projects/ → erro limpo, sem criar nada', async () => {
    const vazio = mkdtempSync(join(tmpdir(), 'hub-vazio-'))
    try {
      const r = await executarComandoHub(vazio, { nome: 'task_add', projectId: 'demo', args: { title: 'x' } })
      expect(r.ok).toBe(false)
      expect(statSync(vazio).isDirectory()).toBe(true)
    } finally {
      rmSync(vazio, { recursive: true, force: true })
    }
  })

  it('servidor local de verdade (HTTP, como o da 5274) de pé ao mesmo tempo: o comando pelo processo curto e o servidor não se atropelam', async () => {
    const vivo = buildApp(dir)
    await vivo.listen({ port: 0, host: '127.0.0.1' })
    const porta = (vivo.server.address() as { port: number }).port
    const http = (method: string, url: string, body?: unknown) =>
      fetch(`http://127.0.0.1:${porta}${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    try {
      expect((await http('GET', '/api/data')).status).toBe(200) // o servidor vivo "viu" o arquivo
      // o trabalhador roda o MESMO arquivo como processo curto (o protocolo de stdin/stdout que o Python usa)
      const tsx = resolve(__dirname, '..', 'node_modules', 'tsx', 'dist', 'cli.mjs')
      const saida = execFileSync(process.execPath, [tsx, resolve(__dirname, 'comando-hub.ts')], {
        input: JSON.stringify({ memoryDir: dir, nome: 'task_patch', projectId: 'demo', args: { taskId: 'demo:task:1', titulo_esperado: 'Segunda', status: 'done' } }),
        timeout: 60_000,
      }).toString('utf8')
      expect(JSON.parse(saida.trim().split('\n').pop()!)).toEqual({ ok: true, code: 200 })
      const gravado = ler()
      expect(gravado).toBe(setTaskStatusSurgical(ARQ, 1, 'done'))
      // a escrita do servidor vivo, que ainda tem o mtime ANTIGO, é recusada: não sobrescreve o que o comando gravou
      const t = new Date(Date.now() + 5000)
      utimesSync(arq, t, t)
      const dele = await http('PATCH', '/api/task', { projectId: 'demo', taskId: 'demo:task:0', status: 'done' })
      expect(dele.status).toBe(409)
      expect(ler()).toBe(gravado)
      // depois de recarregar (como o front faz), as duas partes seguem escrevendo
      await http('GET', '/api/data')
      expect((await http('PATCH', '/api/task', { projectId: 'demo', taskId: 'demo:task:0', status: 'done' })).status).toBe(200)
      const r = await cmd('task_remove', { taskId: 'demo:task:2', titulo_esperado: 'Terceira' })
      expect(r.ok).toBe(true)
      expect(ler()).toContain('Primeira, status: done')
      expect(ler()).not.toContain('Terceira')
    } finally {
      await vivo.close()
    }
  })
})
