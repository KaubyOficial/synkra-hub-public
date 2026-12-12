// @vitest-environment node
// O PGlite precisa de Node (o ambiente padrão deste projeto é jsdom). Regras de acesso do banco
// (supabase/migrations/0001_base.sql) rodando num Postgres de verdade, trocando papel e JWT a cada pedido.
import { beforeAll, describe, expect, it } from 'vitest'
import { createTestDb, errorOf, type TestDb, type Who } from './harness'

const NEGADO = /permission denied/i // falta de GRANT (42501): o papel nem chega à tabela
const RLS = /row-level security/i // passou do GRANT e a política recusou a linha
const TABELAS = ['pessoas', 'snapshot', 'comandos', 'batimento', 'links'] as const

let t: TestDb
let person_a: string
let person_b: string
let intruso: string // tem conta no Auth, mas NÃO está em pessoas

const anon = (): Who => ({ role: 'anon' })
const pc = (): Who => ({ role: 'service_role' })
const logado = (uid: string): Who => ({ role: 'authenticated', uid })

type Linha = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const linhas = async (who: Who, sql: string, params: unknown[] = []) =>
  t.as(who, async (tx) => (await tx.query<Linha>(sql, params)).rows)

const afetadas = async (who: Who, sql: string, params: unknown[] = []) =>
  t.as(who, async (tx) => (await tx.query(sql, params)).affectedRows ?? 0)

const novoComando = (uid: string, extra = '', valor = '') =>
  `insert into comandos (criado_por, tipo, nome${extra}) values ('${uid}', 'acao', 'aprovar'${valor})`

beforeAll(async () => {
  t = await createTestDb()
  person_a = await t.createUser('person_a@exemplo.com')
  person_b = await t.createUser('person_b@exemplo.com')
  intruso = await t.createUser('intruso@exemplo.com')
  await t.db.query(`insert into pessoas (id, nome, apelidos, admin) values ($1, 'Alex', '{}', true), ($2, 'Sam', '{"a sócia"}', true)`, [person_a, person_b])
  await t.db.query(`insert into snapshot (chave, dados) values ('/autopilot/inbox', '{"itens": []}')`)
  await t.db.query(`insert into batimento (id, daemon, versao) values (1, 'solto', '1.0')`)
  await t.db.query(`insert into comandos (criado_por, tipo, nome) values ($1, 'acao', 'semente')`, [person_a])
  // um link de item e um link de projeto (item = ''): endereços de EXEMPLO
  await t.db.query(
    `insert into links (projeto, item, nome, url, rotulo) values
       ('beta', 'J.011', 'doc_roteiro', 'https://docs.google.com/document/d/EXEMPLO/edit', null),
       ('synkra-hub', '', 'synkra-hub:link:0', 'https://github.com/exemplo/synkra-hub', 'Repo synkra-hub')`,
  )
}, 60_000)

describe('a bancada de teste de verdade troca papel e JWT', () => {
  it('cada pedido roda com o papel e o uid pedidos, sem herdar o anterior', async () => {
    const eu = (who: Who) => linhas(who, `select current_user as papel, auth.uid() as uid`)
    expect(await eu(logado(person_b))).toEqual([{ papel: 'authenticated', uid: person_b }])
    expect(await eu(anon())).toEqual([{ papel: 'anon', uid: null }])
    expect(await eu(pc())).toEqual([{ papel: 'service_role', uid: null }])
    expect(await eu(logado(person_a))).toEqual([{ papel: 'authenticated', uid: person_a }])
  })

  it('a RLS está ligada nas 8 tabelas (as 5 do 0001 e as 3 de donos e processos, 0002)', async () => {
    const r = await t.db.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname`,
    )
    expect(r.rows).toEqual([
      { relname: 'batimento', relrowsecurity: true },
      { relname: 'comandos', relrowsecurity: true },
      { relname: 'donos', relrowsecurity: true },
      { relname: 'links', relrowsecurity: true },
      { relname: 'pessoas', relrowsecurity: true },
      { relname: 'processo_feitos', relrowsecurity: true },
      { relname: 'processos', relrowsecurity: true },
      { relname: 'snapshot', relrowsecurity: true },
    ])
  })
})

describe('anon (sem login) não tem acesso a nada', () => {
  for (const tabela of TABELAS) {
    it(`não lê ${tabela}: erro de permissão, não resultado vazio`, async () => {
      expect(await errorOf(linhas(anon(), `select * from ${tabela}`))).toMatch(NEGADO)
    })
  }

  it('não insere, não atualiza e não apaga em nenhuma tabela', async () => {
    const tentativas = [
      `insert into comandos (criado_por, tipo, nome) values ('${person_a}', 'acao', 'x')`,
      `insert into snapshot (chave, dados) values ('/x', '{}')`,
      `insert into batimento (id, daemon) values (1, 'solto') on conflict (id) do nothing`,
      `insert into pessoas (id, nome) values ('${intruso}', 'x')`,
      `insert into links (projeto, nome, url) values ('x', 'y', 'https://exemplo.com/a')`,
      `update comandos set status = 'feito'`,
      `update snapshot set dados = '{}'`,
      `update links set url = 'https://exemplo.com/b'`,
      `delete from comandos`,
      `delete from snapshot`,
      `delete from links`,
    ]
    for (const sql of tentativas) expect(await errorOf(linhas(anon(), sql)), sql).toMatch(NEGADO)
  })

  it('não executa a função que decide quem é logado', async () => {
    expect(await errorOf(linhas(anon(), 'select public.e_pessoa()'))).toMatch(NEGADO)
  })
})

describe('logado (em pessoas)', () => {
  it('lê as 5 tabelas', async () => {
    for (const uid of [person_a, person_b]) {
      expect((await linhas(logado(uid), 'select * from pessoas')).length).toBe(2)
      expect((await linhas(logado(uid), 'select * from snapshot')).length).toBe(1)
      expect((await linhas(logado(uid), 'select * from comandos')).length).toBeGreaterThanOrEqual(1)
      expect((await linhas(logado(uid), 'select * from batimento')).length).toBe(1)
      expect((await linhas(logado(uid), 'select * from links')).length).toBe(2)
    }
  })

  it('insere comando em nome próprio: nasce pendente, com id crescente e hora carimbada pelo servidor', async () => {
    const antes = Date.now()
    const a = await linhas(logado(person_b), `${novoComando(person_b)} returning *`)
    const b = await linhas(logado(person_b), `${novoComando(person_b)} returning *`)
    const depois = Date.now()
    expect(a[0]).toMatchObject({ criado_por: person_b, status: 'pendente', mensagem: null, executado_em: null, args: {} })
    expect(Number(b[0].id)).toBeGreaterThan(Number(a[0].id)) // ordem de criação estável
    const quando = new Date(a[0].criado_em as string).getTime()
    expect(quando).toBeGreaterThanOrEqual(antes - 2000)
    expect(quando).toBeLessThanOrEqual(depois + 2000)
  })

  it('não insere comando em nome de outro', async () => {
    expect(await errorOf(linhas(logado(person_b), novoComando(person_a)))).toMatch(RLS)
    expect(await errorOf(linhas(logado(person_a), novoComando(person_b)))).toMatch(RLS)
  })

  for (const status of ['executando', 'feito', 'erro']) {
    it(`não insere comando já nascendo como ${status}`, async () => {
      expect(await errorOf(linhas(logado(person_a), novoComando(person_a, ', status', `, '${status}'`)))).toMatch(RLS)
    })
  }

  it('aceita escrever status = pendente explicitamente', async () => {
    expect(await errorOf(linhas(logado(person_a), novoComando(person_a, ', status', `, 'pendente'`)))).toBe('')
  })

  it('não grava criado_em (nem passado, nem futuro), mensagem, executado_em nem id', async () => {
    const campos: [string, string][] = [
      ['criado_em', `'2020-01-01T00:00:00Z'`],
      ['criado_em', `now() + interval '1 day'`],
      ['mensagem', `'pronto'`],
      ['executado_em', `now()`],
      ['id', `1`],
    ]
    for (const [coluna, valor] of campos) {
      const sql = coluna === 'id'
        ? `insert into comandos (id, criado_por, tipo, nome) overriding system value values (${valor}, '${person_a}', 'acao', 'x')`
        : novoComando(person_a, `, ${coluna}`, `, ${valor}`)
      expect(await errorOf(linhas(logado(person_a), sql)), `${coluna} = ${valor}`).toMatch(NEGADO)
    }
  })

  it('o banco recusa tipo fora da lista, nome vazio e args que não é objeto', async () => {
    const ruins = [
      `insert into comandos (criado_por, tipo, nome) values ('${person_a}', 'rm', 'x')`,
      `insert into comandos (criado_por, tipo, nome) values ('${person_a}', 'acao', '')`,
      `insert into comandos (criado_por, tipo, nome, args) values ('${person_a}', 'acao', 'x', '[1]')`,
    ]
    for (const sql of ruins) expect(await errorOf(linhas(logado(person_a), sql)), sql).toMatch(/check constraint/i)
  })

  it('não atualiza nem apaga comandos (nem o próprio)', async () => {
    const meu = await linhas(logado(person_a), `${novoComando(person_a)} returning id`)
    const id = meu[0].id
    for (const sql of [
      `update comandos set status = 'feito' where id = ${id}`,
      `update comandos set mensagem = 'x'`,
      `update comandos set nome = 'outro' where id = ${id}`,
      `delete from comandos where id = ${id}`,
      'delete from comandos',
    ]) expect(await errorOf(linhas(logado(person_a), sql)), sql).toMatch(NEGADO)
    const ainda = await t.db.query<{ status: string; nome: string }>('select status, nome from comandos where id = $1', [id])
    expect(ainda.rows).toEqual([{ status: 'pendente', nome: 'aprovar' }])
  })

  it('não escreve em pessoas, snapshot, batimento nem links', async () => {
    for (const sql of [
      `insert into pessoas (id, nome) values ('${intruso}', 'eu')`,
      `update pessoas set admin = true`,
      `delete from pessoas`,
      `insert into snapshot (chave, dados) values ('/x', '{}')`,
      `update snapshot set dados = '{}'`,
      `delete from snapshot`,
      `insert into batimento (id, daemon) values (1, 'solto') on conflict (id) do update set daemon = 'solto'`,
      `update batimento set daemon = 'pausado'`,
      `delete from batimento`,
      `insert into links (projeto, nome, url) values ('x', 'y', 'https://exemplo.com/a')`,
      `update links set url = 'https://exemplo.com/outro'`,
      `delete from links`,
    ]) expect(await errorOf(linhas(logado(person_b), sql)), sql).toMatch(NEGADO)
  })
})

describe('logado mas fora de pessoas (conta estranha)', () => {
  it('não lê nada: vazio, sem erro', async () => {
    for (const tabela of TABELAS) expect(await linhas(logado(intruso), `select * from ${tabela}`), tabela).toEqual([])
  })

  it('não insere comando nem em nome próprio', async () => {
    const err = await errorOf(linhas(logado(intruso), novoComando(intruso)))
    // Em nome próprio a FK para pessoas e a política recusam; o que importa é que não entra.
    expect(err).not.toBe('')
    const r = await t.db.query('select 1 from comandos where criado_por = $1', [intruso])
    expect(r.rows.length).toBe(0)
  })

  it('e_pessoa diz sim só para quem está em pessoas', async () => {
    expect(await linhas(logado(intruso), 'select public.e_pessoa() as e')).toEqual([{ e: false }])
    expect(await linhas(logado(person_a), 'select public.e_pessoa() as e')).toEqual([{ e: true }])
  })

  it('a política sozinha já recusa o insert da conta estranha (sem a FK para ajudar)', async () => {
    const err = await errorOf(
      t.db.transaction(async (tx) => {
        await tx.exec('alter table comandos drop constraint comandos_criado_por_fkey') // desfeito pelo rollback
        await tx.exec('set local role authenticated')
        await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [intruso])
        await tx.query(novoComando(intruso))
      }),
    )
    expect(err).toMatch(RLS)
  })
})

describe('service_role (o PC)', () => {
  it('sobe snapshot por upsert e a segunda vez só troca o conteúdo', async () => {
    const upsert = `insert into snapshot (chave, dados, atualizado_em) values ($1, $2::jsonb, $3)
      on conflict (chave) do update set dados = excluded.dados, atualizado_em = excluded.atualizado_em`
    await t.as(pc(), (tx) => tx.query(upsert, ['/autopilot/mapa', '{"v": 1}', '2026-11-30T10:00:00Z']))
    await t.as(pc(), (tx) => tx.query(upsert, ['/autopilot/mapa', '{"v": 2}', '2026-11-30T10:01:00Z']))
    const r = await linhas(pc(), `select dados, atualizado_em from snapshot where chave = '/autopilot/mapa'`)
    expect(r.length).toBe(1)
    expect(r[0].dados).toEqual({ v: 2 })
    expect(new Date(r[0].atualizado_em as string).toISOString()).toBe('2026-11-30T10:01:00.000Z')
  })

  it('apaga snapshot por chave', async () => {
    await t.as(pc(), (tx) => tx.query(`insert into snapshot (chave, dados) values ('/descartavel', '{}')`))
    expect(await afetadas(pc(), `delete from snapshot where chave = '/descartavel'`)).toBe(1)
  })

  it('bate o batimento por upsert (id = 1), com versao em texto', async () => {
    const upsert = `insert into batimento (id, visto_em, daemon, versao) values (1, $1, $2, $3)
      on conflict (id) do update set visto_em = excluded.visto_em, daemon = excluded.daemon, versao = excluded.versao`
    await t.as(pc(), (tx) => tx.query(upsert, ['2026-11-30T11:00:00Z', 'pausado', '2.0.1-beta']))
    const r = await linhas(pc(), 'select * from batimento')
    expect(r.length).toBe(1)
    expect(r[0]).toMatchObject({ id: 1, daemon: 'pausado', versao: '2.0.1-beta' })
  })

  it('o batimento só aceita id = 1 e daemon solto/pausado', async () => {
    expect(await errorOf(linhas(pc(), `insert into batimento (id, daemon) values (2, 'solto')`))).toMatch(/check constraint/i)
    expect(await errorOf(linhas(pc(), `update batimento set daemon = 'dormindo'`))).toMatch(/check constraint/i)
  })

  it('lê pessoas e comandos', async () => {
    expect((await linhas(pc(), 'select * from pessoas')).length).toBe(2)
    expect((await linhas(pc(), 'select * from comandos')).length).toBeGreaterThan(0)
  })

  it('pega o comando pendente com atualização condicional: o segundo trabalhador não leva', async () => {
    const [novo] = await linhas(logado(person_b), `${novoComando(person_b)} returning id`)
    const patch = `update comandos set status = 'executando' where id = ${novo.id} and status = 'pendente'`
    expect(await afetadas(pc(), patch)).toBe(1)
    expect(await afetadas(pc(), patch)).toBe(0)
    await t.as(pc(), (tx) =>
      tx.query(`update comandos set status = 'feito', mensagem = 'ok', executado_em = now() where id = ${novo.id}`))
    const r = await linhas(pc(), `select status, mensagem, executado_em from comandos where id = ${novo.id}`)
    expect(r[0]).toMatchObject({ status: 'feito', mensagem: 'ok' })
    expect(r[0].executado_em).not.toBeNull()
  })

  it('só muda o andamento do comando: quem pediu, quando e o quê ficam travados', async () => {
    for (const col of ['criado_por', 'criado_em', 'tipo', 'nome', 'projeto', 'item', 'args']) {
      const valor = col === 'criado_por' ? `'${person_b}'` : col === 'criado_em' ? 'now()' : col === 'args' ? `'{}'` : `'x'`
      expect(await errorOf(linhas(pc(), `update comandos set ${col} = ${valor}`)), col).toMatch(NEGADO)
    }
    expect(await errorOf(linhas(pc(), `update comandos set status = 'quase'`))).toMatch(/check constraint/i)
  })

  it('a fila pendente usa um índice parcial em id (ordem de criação)', async () => {
    const r = await t.db.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where schemaname = 'public' and indexname = 'comandos_pendentes'`,
    )
    expect(r.rows.length).toBe(1)
    expect(r.rows[0].indexdef).toMatch(/\(id\)/)
    expect(r.rows[0].indexdef).toMatch(/WHERE.*status.*pendente/i)
  })
})

describe('links (os endereços permanentes, 08.2)', () => {
  const URL_A = 'https://docs.google.com/document/d/EXEMPLO-A/edit'
  const URL_B = 'https://docs.google.com/document/d/EXEMPLO-B/edit'

  it('a pessoa lê os dois tipos: o do item e o do projeto (item = vazio)', async () => {
    const r = await linhas(logado(person_b), 'select projeto, item, nome from links order by projeto')
    expect(r).toEqual([
      { projeto: 'beta', item: 'J.011', nome: 'doc_roteiro' },
      { projeto: 'synkra-hub', item: '', nome: 'synkra-hub:link:0' },
    ])
  })

  it('a pessoa lê, mas não escreve: insert, update e delete caem em permissão', async () => {
    for (const uid of [person_a, person_b]) {
      for (const sql of [
        `insert into links (projeto, item, nome, url) values ('beta', 'J.012', 'planilha', '${URL_A}')`,
        `update links set url = '${URL_B}'`,
        `update links set rotulo = 'x'`,
        'delete from links',
      ]) expect(await errorOf(linhas(logado(uid), sql)), sql).toMatch(NEGADO)
    }
    expect((await t.db.query('select 1 from links')).rows.length).toBe(2)
  })

  it('conta fora de pessoas lê zero linhas (sem erro) e não escreve', async () => {
    expect(await linhas(logado(intruso), 'select * from links')).toEqual([])
    expect(await errorOf(linhas(logado(intruso), `insert into links (projeto, nome, url) values ('x', 'y', '${URL_A}')`))).toMatch(NEGADO)
  })

  it('o PC sobe por upsert (como o PostgREST faz, com a chave inclusa no SET) e a 2ª vez só troca o conteúdo', async () => {
    const upsert = `insert into links (projeto, item, nome, url, rotulo, atualizado_em) values ($1, $2, $3, $4, $5, $6)
      on conflict (projeto, item, nome) do update set projeto = excluded.projeto, item = excluded.item, nome = excluded.nome,
        url = excluded.url, rotulo = excluded.rotulo, atualizado_em = excluded.atualizado_em`
    await t.as(pc(), (tx) => tx.query(upsert, ['beta', 'J.020', 'doc_roteiro', URL_A, null, '2026-12-01T10:00:00Z']))
    await t.as(pc(), (tx) => tx.query(upsert, ['beta', 'J.020', 'doc_roteiro', URL_B, null, '2026-12-01T10:01:00Z']))
    const r = await linhas(pc(), `select url from links where projeto = 'beta' and item = 'J.020'`)
    expect(r).toEqual([{ url: URL_B }])
  })

  it('o PC apaga o link que deixou de existir, por chave', async () => {
    const del = `delete from links where projeto = 'beta' and item = 'J.020' and nome = 'doc_roteiro'`
    expect(await afetadas(pc(), del)).toBe(1)
    expect(await afetadas(pc(), del)).toBe(0)
  })

  it('o PC lê as linhas (a conferência de linhas órfãs)', async () => {
    expect((await linhas(pc(), 'select projeto, item, nome from links')).length).toBe(2)
  })

  it('o banco só aceita https sem espaço: http, javascript:, caminho de disco e vazio caem na constraint', async () => {
    const ruins = [
      'http://docs.google.com/document/d/x',
      'javascript:alert(1)',
      'file:///C:/Users/x/a.md',
      String.raw`C:\Users\x\a.md`,
      'https://',
      'https://a b.com/x',
      '',
      `https://exemplo.com/${'a'.repeat(600)}`,
    ]
    for (const u of ruins) {
      const sql = `insert into links (projeto, item, nome, url) values ('beta', 'J.030', 'x', $1)`
      expect(await errorOf(linhas(pc(), sql, [u])), u).toMatch(/check constraint/i)
    }
  })

  it('a chave não aceita campo vazio nem comprido demais; o item vazio vale (link do projeto)', async () => {
    const ins = (p: string, i: string, n: string) =>
      linhas(pc(), `insert into links (projeto, item, nome, url) values ($1, $2, $3, '${URL_A}')`, [p, i, n])
    expect(await errorOf(ins('', 'J.1', 'x'))).toMatch(/check constraint/i)
    expect(await errorOf(ins('beta', 'J.1', ''))).toMatch(/check constraint/i)
    expect(await errorOf(ins('beta', 'i'.repeat(201), 'x'))).toMatch(/check constraint/i)
    expect(await errorOf(ins('beta', '', 'beta:link:9'))).toBe('')
    await t.as(pc(), (tx) => tx.query(`delete from links where nome = 'beta:link:9'`))
  })

  it('a mesma chave não duplica', async () => {
    const dup = `insert into links (projeto, item, nome, url) values ('beta', 'J.011', 'doc_roteiro', '${URL_A}')`
    expect(await errorOf(linhas(pc(), dup))).toMatch(/duplicate key|unique/i)
  })
})
