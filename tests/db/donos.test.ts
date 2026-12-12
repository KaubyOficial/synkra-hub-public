// @vitest-environment node
// Donos por etapa e processos da empresa (supabase/migrations/0002_donos_processos.sql, story 09.1 do plano da nuvem)
// rodando num Postgres de verdade (PGlite), trocando papel e JWT a cada pedido: a RLS das três tabelas, o que `anon` e o
// PC (service_role) podem, o carimbo de quem/quando feito pelo banco, os CHECKs das enumerações e das cadências, e que a
// migração pode rodar de novo sem estragar nada.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { createTestDb, errorOf, type TestDb, type Who } from './harness'

const NEGADO = /permission denied/i // falta de GRANT (42501)
const RLS = /row-level security/i // passou do GRANT e a política recusou a linha
const REGRA = /check constraint|violates check/i // CHECK da coluna ou da tabela
const CHAVE_FIXA = /não muda/i // a exceção 23514 do gatilho: a chave da linha não se troca por update
const DUPLICADA = /duplicate key|unique constraint/i
const FK = /foreign key|violates/i

const MIGRACAO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../supabase/migrations/0002_donos_processos.sql')

let t: TestDb
let person_a: string
let person_b: string
let intruso: string // tem conta no Auth, mas NÃO está em pessoas

const anon = (): Who => ({ role: 'anon' })
const pc = (): Who => ({ role: 'service_role' })
const logado = (uid: string): Who => ({ role: 'authenticated', uid })

type Linha = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const linhas = async (who: Who, sql: string, params: unknown[] = []) => t.as(who, async (tx) => (await tx.query<Linha>(sql, params)).rows)
const afetadas = async (who: Who, sql: string, params: unknown[] = []) =>
  t.as(who, async (tx) => (await tx.query(sql, params)).affectedRows ?? 0)

const dono = (projeto: string, etapa: string, d: string, extra = '', cols = '') =>
  `insert into donos (projeto, etapa, dono, responsavel${cols}) values ('${projeto}', '${etapa}', '${d}', 'person_a'${extra})`

const processo = (campos: Record<string, string | number | boolean | null> = {}) => {
  const base = { area: 'Financeiro', nome: 'Virada mensal', dono: 'person_a', responsavel: 'person_a', cadencia: 'mensal', dia: 5, ...campos }
  const cols = Object.keys(base)
  const vals = Object.values(base).map((v) => (v === null ? 'null' : typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : String(v)))
  return `insert into processos (${cols.join(', ')}) values (${vals.join(', ')}) returning id`
}

beforeAll(async () => {
  t = await createTestDb()
  person_a = await t.createUser('person_a@exemplo.com')
  person_b = await t.createUser('person_b@exemplo.com')
  intruso = await t.createUser('intruso@exemplo.com')
  // os dois são administradores de propósito: ser admin não abre nada além do que a política já abre
  await t.db.query(`insert into pessoas (id, nome, apelidos, admin) values ($1, 'Alex', '{}', true), ($2, 'Sam', '{"a sócia"}', true)`, [person_a, person_b])
}, 60_000)

describe('semente: nenhuma linha (o padrão do registro já reproduz o que existe hoje)', () => {
  it('as três tabelas nascem vazias', async () => {
    for (const tabela of ['donos', 'processos', 'processo_feitos']) {
      const r = await t.db.query<{ n: number }>(`select count(*)::int as n from ${tabela}`)
      expect(r.rows[0].n, tabela).toBe(0)
    }
  })
})

describe('o desenho: RLS, GRANTs e o que existe', () => {
  it('a RLS está ligada nas três tabelas', async () => {
    const r = await t.db.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relname in ('donos', 'processos', 'processo_feitos') order by relname`,
    )
    expect(r.rows).toEqual([
      { relname: 'donos', relrowsecurity: true },
      { relname: 'processo_feitos', relrowsecurity: true },
      { relname: 'processos', relrowsecurity: true },
    ])
  })

  it('o PC (service_role) lê as três e GRAVA só `donos`: `processos` e `processo_feitos` seguem só de leitura', async () => {
    const tem = async (tabela: string, priv: string) =>
      (await t.db.query<{ ok: boolean }>(`select has_table_privilege('service_role', $1, $2) as ok`, [`public.${tabela}`, priv])).rows[0].ok
    for (const tabela of ['donos', 'processos', 'processo_feitos']) expect(await tem(tabela, 'SELECT'), tabela).toBe(true)
    for (const priv of ['INSERT', 'UPDATE', 'DELETE']) expect(await tem('donos', priv), `${priv} donos`).toBe(true)
    expect(await tem('donos', 'TRUNCATE')).toBe(false)
    for (const tabela of ['processos', 'processo_feitos']) {
      for (const priv of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) expect(await tem(tabela, priv), `${priv} ${tabela}`).toBe(false)
    }
  })

  it('o logado não tem TRUNCATE, REFERENCES nem TRIGGER', async () => {
    for (const tabela of ['donos', 'processos', 'processo_feitos']) {
      for (const priv of ['TRUNCATE', 'REFERENCES', 'TRIGGER']) {
        const r = await t.db.query<{ ok: boolean }>(`select has_table_privilege('authenticated', $1, $2) as ok`, [`public.${tabela}`, priv])
        expect(r.rows[0].ok, `${priv} ${tabela}`).toBe(false)
      }
    }
  })

  it('o PC não escreve em processos nem em processo_feitos (erro de permissão, não resultado vazio)', async () => {
    expect(await errorOf(linhas(pc(), processo()))).toMatch(NEGADO)
    expect(await errorOf(linhas(pc(), `update processos set ativo = false`))).toMatch(NEGADO)
    expect(await errorOf(linhas(pc(), 'delete from processos'))).toMatch(NEGADO)
    expect(await errorOf(linhas(pc(), `insert into processo_feitos (processo_id, periodo, feito_por) values (gen_random_uuid(), '2026-12', '${person_a}')`))).toMatch(NEGADO)
    expect(await errorOf(linhas(pc(), 'delete from processo_feitos'))).toMatch(NEGADO)
  })

  it('o PC (hub local) insere, atualiza e apaga `donos` com autor válido; a hora é a do servidor', async () => {
    const ins = await linhas(
      pc(),
      `insert into donos (projeto, etapa, dono, responsavel, atualizado_por, atualizado_em)
       values ('alpha', 'pc-grava', 'person_b', 'person_a', '${person_b}', '2001-01-01T00:00:00Z') returning atualizado_por, atualizado_em`,
    )
    expect(ins[0].atualizado_por).toBe(person_b)
    expect(Date.now() - new Date(ins[0].atualizado_em as string).getTime()).toBeLessThan(60_000) // a hora que veio é ignorada
    // upsert do PostgREST (on conflict do update) com outro autor: quem mexeu por último fica
    const up = await linhas(
      pc(),
      `insert into donos (projeto, etapa, dono, responsavel, atualizado_por) values ('alpha', 'pc-grava', 'person_a', 'person_a', '${person_a}')
       on conflict (projeto, etapa) do update set dono = excluded.dono, atualizado_por = excluded.atualizado_por returning dono, atualizado_por`,
    )
    expect(up[0]).toEqual({ dono: 'person_a', atualizado_por: person_a })
    expect(await afetadas(pc(), `update donos set dono = 'person_b', atualizado_por = '${person_a}' where etapa = 'pc-grava'`)).toBe(1)
    expect(await afetadas(pc(), `delete from donos where etapa = 'pc-grava'`)).toBe(1)
  })

  it('o PC sem autor é recusado com erro claro; autor que não existe em `pessoas` também', async () => {
    expect(await errorOf(linhas(pc(), dono('alpha', 'pc-sem-autor', 'person_a')))).toMatch(/precisa de atualizado_por/)
    expect(await errorOf(linhas(pc(), dono('alpha', 'pc-sem-autor', 'person_a', `, '${intruso}'`, ', atualizado_por')))).toMatch(/foreign key|violates/i)
    expect(await linhas(pc(), `select * from donos where etapa = 'pc-sem-autor'`)).toEqual([])
  })

  it('o PC não muda a chave nem passa dos CHECKs (terceirizado sem «quem» é recusado)', async () => {
    expect(await errorOf(linhas(pc(), `insert into donos (projeto, etapa, dono, responsavel, atualizado_por) values ('alpha', 'pc-terc', 'terceiro', 'person_a', '${person_a}')`))).toMatch(/check|null/i)
  })
})

describe('anon (sem login) não tem acesso a nada', () => {
  it('não lê as três tabelas: erro de permissão, não resultado vazio', async () => {
    for (const tabela of ['donos', 'processos', 'processo_feitos']) {
      expect(await errorOf(linhas(anon(), `select * from ${tabela}`)), tabela).toMatch(NEGADO)
    }
  })

  it('não insere, não atualiza e não apaga', async () => {
    for (const sql of [
      dono('alpha', 'roteiro.aprovar', 'person_b', `, '${person_a}'`, ', atualizado_por'),
      processo(),
      `insert into processo_feitos (processo_id, periodo, feito_por) values (gen_random_uuid(), '2026-12', '${person_a}')`,
      'update donos set dono = \'person_a\'',
      'update processos set ativo = false',
      'update processo_feitos set nota = \'x\'',
      'delete from donos',
      'delete from processos',
      'delete from processo_feitos',
    ]) expect(await errorOf(linhas(anon(), sql)), sql).toMatch(NEGADO)
  })

  it('não executa as funções dos gatilhos', async () => {
    for (const f of ['donos_carimbar', 'processos_carimbar', 'processo_feitos_carimbar']) {
      expect(await errorOf(linhas(anon(), `select public.${f}()`)), f).toMatch(NEGADO)
    }
  })
})

describe('logado que NÃO está em pessoas (conta estranha) não lê nem escreve', () => {
  it('lê zero linhas e é recusado ao escrever', async () => {
    await linhas(logado(person_a), dono('alpha', 'estranho', 'person_b'))
    expect(await linhas(logado(intruso), 'select * from donos')).toEqual([])
    expect(await errorOf(linhas(logado(intruso), dono('alpha', 'estranho2', 'person_b')))).toMatch(RLS)
    expect(await afetadas(logado(intruso), `update donos set dono = 'person_a'`)).toBe(0)
    expect(await afetadas(logado(intruso), 'delete from donos')).toBe(0)
    expect(await errorOf(linhas(logado(intruso), processo()))).toMatch(RLS)
    expect(await linhas(logado(intruso), 'select * from processos')).toEqual([])
    expect(await linhas(logado(intruso), 'select * from processo_feitos')).toEqual([])
    await linhas(logado(person_a), `delete from donos where etapa = 'estranho'`)
  })
})

describe('donos: os dois (admins) trocam, apagam e o banco carimba quem e quando', () => {
  it('qualquer um troca o dono e o outro enxerga; apagar a linha volta ao padrão', async () => {
    await linhas(logado(person_a), dono('alpha', 'roteiro.aprovar', 'person_b'))
    expect((await linhas(logado(person_b), `select dono, responsavel from donos where etapa = 'roteiro.aprovar'`))[0]).toEqual({ dono: 'person_b', responsavel: 'person_a' })
    // a Sam troca de volta para o Alex
    expect(await afetadas(logado(person_b), `update donos set dono = 'person_a' where projeto = 'alpha' and etapa = 'roteiro.aprovar'`)).toBe(1)
    expect((await linhas(logado(person_a), `select dono, atualizado_por from donos where etapa = 'roteiro.aprovar'`))[0]).toEqual({ dono: 'person_a', atualizado_por: person_b })
    // apagar = voltar ao padrão (sem linha)
    expect(await afetadas(logado(person_a), `delete from donos where projeto = 'alpha' and etapa = 'roteiro.aprovar'`)).toBe(1)
    expect(await linhas(logado(person_b), `select * from donos where etapa = 'roteiro.aprovar'`)).toEqual([])
  })

  it('o PC lê a tabela (é assim que o decisor recebe a troca)', async () => {
    await linhas(logado(person_a), dono('beta', 'narracao', 'auto'))
    const r = await linhas(pc(), `select projeto, etapa, dono, quem, prazo_dias, responsavel, atualizado_por, atualizado_em from donos where projeto = 'beta'`)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ projeto: 'beta', etapa: 'narracao', dono: 'auto', quem: null, prazo_dias: null, responsavel: 'person_a', atualizado_por: person_a })
    await linhas(logado(person_a), `delete from donos where projeto = 'beta'`)
  })

  it('autor e hora são do banco: o que a página manda é ignorado', async () => {
    const r = await linhas(
      logado(person_a),
      `insert into donos (projeto, etapa, dono, responsavel, atualizado_por, atualizado_em)
       values ('alpha', 'carimbo', 'person_b', 'person_a', '${person_b}', '2001-01-01T00:00:00Z') returning atualizado_por, atualizado_em`,
    )
    expect(r[0].atualizado_por).toBe(person_a)
    expect(Date.now() - new Date(r[0].atualizado_em as string).getTime()).toBeLessThan(60_000)
    // e no UPDATE (upsert do PostgREST): quem mexeu por último fica
    await linhas(
      logado(person_b),
      `insert into donos (projeto, etapa, dono, responsavel, quem) values ('alpha', 'carimbo', 'terceiro', 'person_b', 'o editor')
       on conflict (projeto, etapa) do update set dono = excluded.dono, quem = excluded.quem, responsavel = excluded.responsavel`,
    )
    expect((await linhas(logado(person_a), `select dono, atualizado_por from donos where etapa = 'carimbo'`))[0]).toEqual({ dono: 'terceiro', atualizado_por: person_b })
    await linhas(logado(person_a), `delete from donos where etapa = 'carimbo'`)
  })

  it('uma linha por (projeto, etapa); a chave não muda por update', async () => {
    await linhas(logado(person_a), dono('alpha', 'chave', 'person_a'))
    expect(await errorOf(linhas(logado(person_a), dono('alpha', 'chave', 'person_b')))).toMatch(DUPLICADA)
    expect(await errorOf(linhas(logado(person_a), `update donos set etapa = 'outra' where etapa = 'chave'`))).toMatch(CHAVE_FIXA)
    expect(await errorOf(linhas(logado(person_a), `update donos set projeto = 'beta' where etapa = 'chave'`))).toMatch(CHAVE_FIXA)
    await linhas(logado(person_a), `delete from donos where etapa = 'chave'`)
  })

  it('dono só aceita person_a, person_b, terceiro e auto; responsavel só person_a ou person_b', async () => {
    for (const ruim of ['maquina', 'Alex', '', 'ninguem']) {
      expect(await errorOf(linhas(logado(person_a), dono('alpha', 'enum', ruim))), ruim).toMatch(REGRA)
    }
    for (const bom of ['person_a', 'person_b', 'auto']) {
      await linhas(logado(person_a), dono('alpha', `enum-${bom}`, bom))
    }
    expect(await errorOf(linhas(logado(person_a), `insert into donos (projeto, etapa, dono, responsavel) values ('alpha', 'resp', 'person_a', 'terceiro')`))).toMatch(REGRA)
    expect(await errorOf(linhas(logado(person_a), `insert into donos (projeto, etapa, dono, responsavel) values ('alpha', 'resp', 'person_a', 'a sócia')`))).toMatch(REGRA)
    await linhas(logado(person_a), `delete from donos where etapa like 'enum-%'`)
  })

  it('o responsável é obrigatório e o autor também (a página manda quem fez a troca)', async () => {
    expect(await errorOf(linhas(logado(person_a), `insert into donos (projeto, etapa, dono) values ('alpha', 'sem-resp', 'person_a')`))).toMatch(/null value|not-null/i)
  })

  it('terceirizado precisa de «com quem»; prazo é opcional (vazio = sem cobrança) e positivo', async () => {
    expect(await errorOf(linhas(logado(person_a), dono('alpha', 'terc', 'terceiro')))).toMatch(REGRA)
    expect(await errorOf(linhas(logado(person_a), dono('alpha', 'terc', 'terceiro', `, '   '`, ', quem')))).toMatch(REGRA)
    await linhas(logado(person_a), dono('alpha', 'terc', 'terceiro', `, 'o editor contratado', 7`, ', quem, prazo_dias'))
    expect((await linhas(logado(person_a), `select quem, prazo_dias from donos where etapa = 'terc'`))[0]).toEqual({ quem: 'o editor contratado', prazo_dias: 7 })
    await linhas(logado(person_a), dono('alpha', 'terc-sem-prazo', 'terceiro', `, 'a contadora'`, ', quem'))
    expect((await linhas(logado(person_a), `select prazo_dias from donos where etapa = 'terc-sem-prazo'`))[0].prazo_dias).toBeNull()
    for (const ruim of [0, -3, 366]) {
      expect(await errorOf(linhas(logado(person_a), dono('alpha', 'terc-prazo', 'terceiro', `, 'x', ${ruim}`, ', quem, prazo_dias'))), String(ruim)).toMatch(REGRA)
    }
    await linhas(logado(person_a), `delete from donos where etapa like 'terc%'`)
  })

  it('trocar de terceiro para outro dono zera «com quem» e o prazo (não sobra lixo)', async () => {
    await linhas(logado(person_a), dono('alpha', 'volta', 'terceiro', `, 'o editor', 5`, ', quem, prazo_dias'))
    await linhas(logado(person_a), `update donos set dono = 'person_b' where etapa = 'volta'`)
    expect((await linhas(logado(person_a), `select dono, quem, prazo_dias from donos where etapa = 'volta'`))[0]).toEqual({ dono: 'person_b', quem: null, prazo_dias: null })
    await linhas(logado(person_a), `delete from donos where etapa = 'volta'`)
  })
})

describe('processos: lista da empresa com dono e cadência', () => {
  it('os dois criam e editam; autor e hora são do banco; o id nasce no banco', async () => {
    const [{ id }] = await linhas(logado(person_a), processo({ atualizado_por: person_b } as never))
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    const l = (await linhas(logado(person_b), `select * from processos where id = $1`, [id]))[0]
    expect(l).toMatchObject({ area: 'Financeiro', nome: 'Virada mensal', cadencia: 'mensal', dia: 5, ativo: true, dono: 'person_a', atualizado_por: person_a, instrucao: '', link: null })
    expect(await afetadas(logado(person_b), `update processos set ativo = false where id = $1`, [id])).toBe(1)
    expect((await linhas(logado(person_a), `select ativo, atualizado_por from processos where id = $1`, [id]))[0]).toEqual({ ativo: false, atualizado_por: person_b })
  })

  it('o id não muda: nem o GRANT de coluna deixa (e o gatilho recusa até o dono do banco)', async () => {
    const [{ id }] = await linhas(logado(person_a), processo({ nome: 'Id fixo' }))
    expect(await errorOf(linhas(logado(person_a), `update processos set id = gen_random_uuid() where id = $1`, [id]))).toMatch(NEGADO)
    expect(await errorOf(t.db.query(`update processos set id = gen_random_uuid() where id = $1`, [id]))).toMatch(/não muda/i)
  })

  it('cadência: cada uma pede só o que é dela', async () => {
    await linhas(logado(person_a), processo({ nome: 'diaria', cadencia: 'diaria', dia: null }))
    await linhas(logado(person_a), processo({ nome: 'semanal', cadencia: 'semanal', dia: 1 }))
    await linhas(logado(person_a), processo({ nome: 'mensal-31', cadencia: 'mensal', dia: 31 }))
    await linhas(logado(person_a), processo({ nome: 'avulsa', cadencia: 'avulsa', dia: null, prazo: '2026-12-31' }))
    for (const [nome, extra] of [
      ['diaria-com-dia', { cadencia: 'diaria', dia: 3 }],
      ['semanal-sem-dia', { cadencia: 'semanal', dia: null }],
      ['semanal-dia-8', { cadencia: 'semanal', dia: 8 }],
      ['semanal-dia-0', { cadencia: 'semanal', dia: 0 }],
      ['mensal-sem-dia', { cadencia: 'mensal', dia: null }],
      ['mensal-dia-32', { cadencia: 'mensal', dia: 32 }],
      ['avulsa-sem-prazo', { cadencia: 'avulsa', dia: null }],
      ['avulsa-com-dia', { cadencia: 'avulsa', dia: 2, prazo: '2026-12-31' }],
      ['mensal-com-prazo', { cadencia: 'mensal', dia: 2, prazo: '2026-12-31' }],
      ['anual', { cadencia: 'anual', dia: null }],
    ] as [string, Record<string, string | number | null>][]) {
      expect(await errorOf(linhas(logado(person_a), processo({ nome, ...extra }))), nome).toMatch(REGRA)
    }
  })

  it('dono, responsável, terceiro com quem e link', async () => {
    expect(await errorOf(linhas(logado(person_a), processo({ nome: 'dono-ruim', dono: 'maquina' })))).toMatch(REGRA)
    expect(await errorOf(linhas(logado(person_a), processo({ nome: 'resp-ruim', responsavel: 'terceiro' })))).toMatch(REGRA)
    expect(await errorOf(linhas(logado(person_a), processo({ nome: 'terc-sem-quem', dono: 'terceiro' })))).toMatch(REGRA)
    await linhas(logado(person_a), processo({ nome: 'terc-com-quem', dono: 'terceiro', quem: 'a contabilidade' }))
    await linhas(logado(person_a), processo({ nome: 'com-link', link: 'https://exemplo.com/x' }))
    for (const ruim of ['javascript:alert(1)', 'ftp://x', 'exemplo.com']) {
      expect(await errorOf(linhas(logado(person_a), processo({ nome: 'link-ruim', link: ruim }))), ruim).toMatch(REGRA)
    }
    await linhas(logado(person_a), processo({ nome: 'auto', dono: 'auto', cadencia: 'diaria', dia: null }))
    // «os dois» (revisão de segunda) vale em processo, mas NÃO em etapa: a etapa tem um dono só
    await linhas(logado(person_a), processo({ nome: 'dos-dois', dono: 'ambos', cadencia: 'semanal', dia: 1 }))
    expect(await errorOf(linhas(logado(person_a), dono('alpha', 'etapa-dos-dois', 'ambos')))).toMatch(REGRA)
  })

  it('o PC lê, a conta estranha não vê nada', async () => {
    expect((await linhas(pc(), 'select count(*)::int as n from processos'))[0].n).toBeGreaterThan(0)
    expect(await linhas(logado(intruso), 'select * from processos')).toEqual([])
  })
})

describe('processo_feitos: o «feito» de cada período', () => {
  let pid: string

  beforeAll(async () => {
    pid = (await linhas(logado(person_a), processo({ nome: 'Processo dos feitos' })))[0].id as string
  })

  it('marcar grava quem e quando pelo banco; um feito por (processo, período)', async () => {
    await linhas(logado(person_b), `insert into processo_feitos (processo_id, periodo, feito_por, feito_em, nota) values ($1, '2026-12', '${person_a}', '2001-01-01T00:00:00Z', '  conferido  ')`, [pid])
    const l = (await linhas(logado(person_a), `select periodo, feito_por, feito_em, nota from processo_feitos where processo_id = $1`, [pid]))[0]
    expect(l).toMatchObject({ periodo: '2026-12', feito_por: person_b, nota: 'conferido' })
    expect(Date.now() - new Date(l.feito_em as string).getTime()).toBeLessThan(60_000)
    expect(await errorOf(linhas(logado(person_a), `insert into processo_feitos (processo_id, periodo) values ($1, '2026-12')`, [pid]))).toMatch(DUPLICADA)
    // o outro período do mesmo processo é outra marca
    await linhas(logado(person_a), `insert into processo_feitos (processo_id, periodo) values ($1, '2026-W49')`, [pid])
    await linhas(logado(person_a), `insert into processo_feitos (processo_id, periodo) values ($1, '2026-12-03')`, [pid])
    expect((await linhas(logado(person_a), `select count(*)::int as n from processo_feitos where processo_id = $1`, [pid]))[0].n).toBe(3)
  })

  it('a nota é opcional e a chave não muda por update; desmarcar = apagar a linha', async () => {
    expect((await linhas(logado(person_a), `select nota from processo_feitos where processo_id = $1 and periodo = '2026-W49'`, [pid]))[0].nota).toBeNull()
    expect(await errorOf(linhas(logado(person_a), `update processo_feitos set periodo = '2026-W50' where processo_id = $1 and periodo = '2026-W49'`, [pid]))).toMatch(CHAVE_FIXA)
    expect(await afetadas(logado(person_a), `delete from processo_feitos where processo_id = $1 and periodo = '2026-W49'`, [pid])).toBe(1)
  })

  it('período em formato fixo', async () => {
    for (const ruim of ['dezembro', '2026-13', '2026-W54', '2026-12-32', '26-12', '2026-W1', '']) {
      expect(await errorOf(linhas(logado(person_a), `insert into processo_feitos (processo_id, periodo) values ($1, '${ruim}')`, [pid])), ruim).toMatch(REGRA)
    }
  })

  it('só de processo que existe; processo com histórico não se apaga (pausa-se)', async () => {
    expect(await errorOf(linhas(logado(person_a), `insert into processo_feitos (processo_id, periodo) values (gen_random_uuid(), '2026-12')`))).toMatch(FK)
    expect(await errorOf(linhas(logado(person_a), `delete from processos where id = $1`, [pid]))).toMatch(FK)
    const [{ id }] = await linhas(logado(person_a), processo({ nome: 'sem histórico' }))
    expect(await afetadas(logado(person_a), `delete from processos where id = $1`, [id])).toBe(1)
  })

  it('conta estranha não marca nem vê; o PC só lê', async () => {
    expect(await errorOf(linhas(logado(intruso), `insert into processo_feitos (processo_id, periodo) values ($1, '2026-11')`, [pid]))).toMatch(RLS)
    expect(await linhas(logado(intruso), 'select * from processo_feitos')).toEqual([])
    expect((await linhas(pc(), 'select count(*)::int as n from processo_feitos'))[0].n).toBeGreaterThan(0)
    expect(await errorOf(linhas(pc(), `insert into processo_feitos (processo_id, periodo, feito_por) values ($1, '2026-11', '${person_a}')`, [pid]))).toMatch(NEGADO)
  })
})

describe('a migração pode rodar de novo sem estragar nada', () => {
  it('2ª execução: os dados ficam, as políticas e os gatilhos continuam únicos e a RLS segue valendo', async () => {
    await linhas(logado(person_a), dono('alpha', 'idempotente', 'person_b'))
    const antes = (await t.db.query<{ n: number }>('select count(*)::int as n from donos')).rows[0].n
    await t.db.exec(fs.readFileSync(MIGRACAO, 'utf8'))
    await t.db.exec(fs.readFileSync(MIGRACAO, 'utf8'))
    expect((await t.db.query<{ n: number }>('select count(*)::int as n from donos')).rows[0].n).toBe(antes)
    const pol = await t.db.query<{ tablename: string; n: number }>(
      `select tablename, count(*)::int as n from pg_policies where schemaname = 'public' and tablename in ('donos', 'processos', 'processo_feitos') group by tablename order by tablename`,
    )
    expect(pol.rows).toEqual([
      { tablename: 'donos', n: 4 },
      { tablename: 'processo_feitos', n: 4 },
      { tablename: 'processos', n: 4 },
    ])
    const trg = await t.db.query<{ tgname: string }>(
      `select tgname from pg_trigger where not tgisinternal and tgrelid in ('public.donos'::regclass, 'public.processos'::regclass, 'public.processo_feitos'::regclass) order by tgname`,
    )
    expect(trg.rows.map((r) => r.tgname)).toEqual(['donos_carimbar', 'processo_feitos_carimbar', 'processos_carimbar'])
    expect(await errorOf(linhas(anon(), 'select * from donos'))).toMatch(NEGADO)
    expect(await linhas(logado(intruso), 'select * from donos')).toEqual([])
    // o carimbo continua do banco depois de recriar o gatilho
    expect((await linhas(logado(person_b), `insert into donos (projeto, etapa, dono, responsavel, atualizado_por) values ('alpha', 'depois', 'person_a', 'person_a', '${person_a}') returning atualizado_por`))[0].atualizado_por).toBe(person_b)
  })
})
