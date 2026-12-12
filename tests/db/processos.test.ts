// @vitest-environment node
// Processos da empresa — o que a story 09.5 acrescenta à migração 0002, rodando num Postgres de verdade (PGlite):
//   · `unique (area, nome)` (um nome por área: é a chave da semente);
//   · `parou_em`: o «parou» do processo automático (só vale para `auto`; a hora é do banco; «voltou a rodar» limpa);
//   · a semente gerada por `python -m autopilot processos-semente` roda duas vezes sem duplicar e sem desfazer o que foi editado.
// O arquivo de entrada é a FIXTURE `tests/fixtures/processos-validados-exemplo.md`, nunca a lista real.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { createTestDb, errorOf, type TestDb, type Who } from './harness'

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const FIXTURE = path.join(RAIZ, 'tests', 'fixtures', 'processos-validados-exemplo.md')

const DUPLICADA = /duplicate key|unique constraint/i
const NEGADO = /permission denied/i

let t: TestDb
let person_a: string
let person_b: string

const logado = (uid: string): Who => ({ role: 'authenticated', uid })
const pc = (): Who => ({ role: 'service_role' })

type Linha = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const linhas = async (who: Who, sql: string, params: unknown[] = []) => t.as(who, async (tx) => (await tx.query<Linha>(sql, params)).rows)

const processo = (campos: Record<string, string | number | boolean | null> = {}) => {
  const base = { area: 'Financeiro', nome: 'Virada mensal', dono: 'person_a', responsavel: 'person_a', cadencia: 'mensal', dia: 5, ...campos }
  const cols = Object.keys(base)
  const vals = Object.values(base).map((v) => (v === null ? 'null' : typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : String(v)))
  return `insert into processos (${cols.join(', ')}) values (${vals.join(', ')}) returning id`
}

function gerarSemente(): string {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'semente-'))
  const saida = path.join(pasta, 'processos.sql')
  execFileSync('python', ['-m', 'autopilot', 'processos-semente', FIXTURE, '--aplicar', '--saida', saida], {
    cwd: RAIZ,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    stdio: 'pipe',
  })
  return fs.readFileSync(saida, 'utf8')
}

const contar = async (): Promise<number> => (await t.db.query<{ n: number }>('select count(*)::int as n from processos')).rows[0].n

beforeAll(async () => {
  t = await createTestDb()
  person_a = await t.createUser('person_a@exemplo.com')
  person_b = await t.createUser('person_b@exemplo.com')
  await t.db.query(`insert into pessoas (id, nome, apelidos, admin) values ($1, 'Alex', '{}', true), ($2, 'Sam', '{"a sócia"}', true)`, [person_a, person_b])
}, 60_000)

describe('processos: um nome por área', () => {
  it('o mesmo nome na mesma área é recusado; em outra área pode', async () => {
    await linhas(logado(person_a), processo({ nome: 'Único' }))
    expect(await errorOf(linhas(logado(person_b), processo({ nome: 'Único' })))).toMatch(DUPLICADA)
    await linhas(logado(person_b), processo({ area: 'Gestão', nome: 'Único' }))
  })

  it('renomear para um nome que já existe na área é recusado (update)', async () => {
    await linhas(logado(person_a), processo({ nome: 'Primeiro' }))
    await linhas(logado(person_a), processo({ nome: 'Segundo' }))
    expect(await errorOf(linhas(logado(person_a), `update processos set nome = 'Primeiro' where nome = 'Segundo' and area = 'Financeiro'`))).toMatch(DUPLICADA)
  })
})

describe('processos: «parou» do automático', () => {
  it('só `auto` pode ter parou_em: nos outros donos o banco zera (insert e update)', async () => {
    const [{ id }] = await linhas(logado(person_a), processo({ nome: 'Pessoa com parou', parou_em: '2026-01-01T00:00:00Z' } as never))
    expect((await linhas(logado(person_a), 'select parou_em from processos where id = $1', [id]))[0].parou_em).toBeNull()
    await linhas(logado(person_a), `update processos set parou_em = now() where id = $1`, [id])
    expect((await linhas(logado(person_a), 'select parou_em from processos where id = $1', [id]))[0].parou_em).toBeNull()
  })

  it('marcar «parou» grava a hora DO BANCO (a que veio é ignorada); a hora original fica nas edições seguintes', async () => {
    const [{ id }] = await linhas(logado(person_a), processo({ nome: 'Roda sozinho', dono: 'auto', cadencia: 'diaria', dia: null }))
    expect((await linhas(logado(person_a), 'select parou_em from processos where id = $1', [id]))[0].parou_em).toBeNull()
    await linhas(logado(person_b), `update processos set parou_em = '2001-01-01T00:00:00Z' where id = $1`, [id])
    const parou = (await linhas(logado(person_a), 'select parou_em, atualizado_por from processos where id = $1', [id]))[0]
    expect(Date.now() - new Date(parou.parou_em as string).getTime()).toBeLessThan(60_000)
    expect(parou.atualizado_por).toBe(person_b)
    await new Promise((r) => setTimeout(r, 25))
    await linhas(logado(person_a), `update processos set parou_em = now(), instrucao = 'olhar o log' where id = $1`, [id])
    expect((await linhas(logado(person_a), 'select parou_em from processos where id = $1', [id]))[0].parou_em).toEqual(parou.parou_em)
    // «voltou a rodar»
    await linhas(logado(person_a), `update processos set parou_em = null where id = $1`, [id])
    expect((await linhas(logado(person_a), 'select parou_em from processos where id = $1', [id]))[0].parou_em).toBeNull()
  })

  it('trocar o dono de auto para outro limpa o parou_em (não sobra aviso)', async () => {
    const [{ id }] = await linhas(logado(person_a), processo({ nome: 'Era automático', dono: 'auto', cadencia: 'diaria', dia: null }))
    await linhas(logado(person_a), `update processos set parou_em = now() where id = $1`, [id])
    await linhas(logado(person_a), `update processos set dono = 'person_b', responsavel = 'person_b' where id = $1`, [id])
    expect((await linhas(logado(person_a), 'select dono, parou_em from processos where id = $1', [id]))[0]).toEqual({ dono: 'person_b', parou_em: null })
  })

  it('o PC só lê parou_em e não consegue escrever', async () => {
    expect((await linhas(pc(), `select count(*)::int as n from processos where parou_em is not null`))[0].n).toBe(0)
    expect(await errorOf(linhas(pc(), `update processos set parou_em = now()`))).toMatch(NEGADO)
  })

  it('o dono do banco (SQL Editor) também passa pelo gatilho: parou_em em quem não é auto é zerado antes do CHECK', async () => {
    const r = await t.db.query<{ parou_em: string | null }>(
      `insert into processos (area, nome, dono, responsavel, cadencia, dia, parou_em, atualizado_por)
       values ('Máquina', 'Dono do banco', 'person_a', 'person_a', 'diaria', null, now(), $1) returning parou_em`,
      [person_a],
    )
    expect(r.rows[0].parou_em).toBeNull()
  })
})

describe('a semente (python -m autopilot processos-semente → SQL no SQL Editor)', () => {
  it('rodar duas vezes não duplica: 7 processos da fixture, cada um uma vez, com autor e responsável', async () => {
    const sql = gerarSemente()
    const antes = await contar()
    await t.db.exec(sql)
    expect(await contar()).toBe(antes + 7)
    await t.db.exec(sql)
    await t.db.exec(sql)
    expect(await contar()).toBe(antes + 7)
    const duplicados = await t.db.query<{ n: number }>(`select count(*)::int as n from (select area, nome from processos group by area, nome having count(*) > 1) x`)
    expect(duplicados.rows[0].n).toBe(0)
    const r = await t.db.query<Linha>('select area, nome, dono, quem, responsavel, cadencia, dia, prazo::text, ativo, atualizado_por, link, instrucao from processos')
    const por = Object.fromEntries(r.rows.map((x) => [x.nome, x]))
    expect(por['Conferir o extrato']).toMatchObject({ dono: 'person_a', responsavel: 'person_a', cadencia: 'mensal', dia: 5, ativo: true, atualizado_por: person_a, link: 'https://exemplo.com/extrato' })
    expect(por['Conferir o extrato'].instrucao).toContain('\nAnotar a diferença.')
    expect(por['Contabilidade: guia do mês']).toMatchObject({ dono: 'terceiro', quem: 'a contabilidade', responsavel: 'person_b', atualizado_por: person_b })
    expect(por['Ler o resumo da semana']).toMatchObject({ dono: 'person_b', responsavel: 'person_b', cadencia: 'semanal', dia: 5, atualizado_por: person_b })
    expect(por['Conferir os agendamentos']).toMatchObject({ dono: 'auto', cadencia: 'diaria', dia: null, prazo: null })
    expect(por['Limpeza de disco']).toMatchObject({ cadencia: 'avulsa', dia: null, prazo: '2026-12-10' })
  })

  it('o que ficou de fora (já está no mapa / não vale) não entra', async () => {
    const r = await t.db.query<{ n: number }>(`select count(*)::int as n from processos where nome in ('Reunião diária','Contratação')`)
    expect(r.rows[0].n).toBe(0)
  })

  it('rodar de novo NÃO desfaz o que foi editado pela tela depois (on conflict do nothing)', async () => {
    await linhas(logado(person_b), `update processos set ativo = false, instrucao = 'editado na tela', dono = 'person_b', responsavel = 'person_b' where nome = 'Enviar a fatura'`)
    await t.db.exec(gerarSemente())
    expect((await linhas(logado(person_a), `select ativo, instrucao, dono from processos where nome = 'Enviar a fatura'`))[0]).toEqual({ ativo: false, instrucao: 'editado na tela', dono: 'person_b' })
  })

  it('sem as pessoas em `pessoas` a semente FALHA alto e não grava nada (nada de autor inventado)', async () => {
    const vazio = await createTestDb()
    await expect(vazio.db.exec(gerarSemente())).rejects.toThrow(/null value|not-null|violates/i)
    await vazio.db.exec('rollback').catch(() => undefined)
    expect((await vazio.db.query<{ n: number }>('select count(*)::int as n from processos')).rows[0].n).toBe(0)
  }, 60_000)
})
