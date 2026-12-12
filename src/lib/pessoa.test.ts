import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ApInbox } from './autopilot.ts'
import { dadosExemplo } from '../dev/dadosExemplo.ts'
import {
  APELIDOS,
  NOME_PESSOA,
  OLHAR_LOCAL,
  PESSOAS_CHAVES,
  PESSOA_A,
  PESSOA_B,
  chaveDaPessoa,
  contarInbox,
  donoDe,
  esperaNaVisao,
  fatiaDoDono,
  inboxDaPessoa,
  inboxTemDono,
  itensDoInbox,
  normalizar,
  palavraDaVisao,
  palavraDoDono,
  rotuloDono,
  rotuloSeus,
  rotuloSoMeus,
  soNinguemRoda,
  tituloEsperando,
  visaoInicial,
  type Olhar,
} from './pessoa.ts'

const INBOX = dadosExemplo(Date.now())['/autopilot/inbox'] as ApInbox
const comoPersonB: Olhar = { nuvem: true, eu: 'person_b', ver: 'person_b' }
const comoPersonA: Olhar = { nuvem: true, eu: 'person_a', ver: 'person_a' }

describe('quem entrou: a conta casa com person_a/person_b pelo NOME, sem e-mail', () => {
  it('primeiro nome, sem acento nem caixa', () => {
    expect(chaveDaPessoa({ nome: 'Alex' })).toBe('person_a')
    expect(chaveDaPessoa({ nome: 'alex' })).toBe('person_a')
    expect(chaveDaPessoa({ nome: 'ÁLEX RIVERA' })).toBe('person_a')
    expect(chaveDaPessoa({ nome: '  Sam ' })).toBe('person_b')
    expect(chaveDaPessoa({ nome: 'Sam Lowell' })).toBe('person_b')
  })
  it('sem par = null (a tela abre na Empresa, nunca na pessoa errada)', () => {
    expect(chaveDaPessoa({ nome: 'Marta' })).toBeNull()
    expect(chaveDaPessoa({ nome: 'Alex2' })).toBeNull()
    expect(chaveDaPessoa({ nome: '' })).toBeNull()
    expect(chaveDaPessoa(null)).toBeNull()
    expect(visaoInicial(null)).toBe('empresa')
    expect(visaoInicial('person_b')).toBe('person_b')
    expect(visaoInicial('person_a')).toBe('person_a')
  })
  it('o e-mail nunca entra na conta (a assinatura nem o aceita)', () => {
    expect(chaveDaPessoa({ nome: 'Marta', email: 'person_b@exemplo.com' } as { nome: string })).toBeNull()
  })
  it('normalizar', () => {
    expect(normalizar('  Alex!  Éé ')).toBe('alex ee')
  })
})

describe('o dono por extenso', () => {
  it('Alex · Sam · terceiro: <quem> · automático', () => {
    expect(rotuloDono('person_a')).toBe('Alex')
    expect(rotuloDono('person_b')).toBe('Sam')
    expect(rotuloDono('terceiro', 'o editor contratado')).toBe('terceiro: o editor contratado')
    expect(rotuloDono('terceiro')).toBe('terceiro')
    expect(rotuloDono('maquina')).toBe('automático')
  })
  it('donoDe: o campo do PC; PC antigo (sem `dono`) cai no `dele`/`de_terceiro`', () => {
    expect(donoDe({ dono: 'person_b', dele: false })).toBe('person_b')
    expect(donoDe({ dele: true })).toBe('person_a')
    expect(donoDe({ dele: false, de_terceiro: true })).toBe('terceiro')
    expect(donoDe({ dele: false })).toBe('maquina')
  })
})

describe('as palavras de cada leitor', () => {
  it('hub local: sempre «você» e «Esperando você»', () => {
    expect(palavraDaVisao(OLHAR_LOCAL)).toBe('você')
    expect(tituloEsperando(OLHAR_LOCAL)).toBe('Esperando você')
    expect(palavraDoDono('person_a', OLHAR_LOCAL)).toBe('você')
    expect(rotuloSoMeus(OLHAR_LOCAL).rotulo).toBe('só os meus')
    expect(rotuloSeus(2, OLHAR_LOCAL)).toBe('2 seu(s)')
  })
  it('a Sam na lista dela lê «você»; na do Alex lê «Alex»; na Empresa, «gente»', () => {
    expect(tituloEsperando(comoPersonB)).toBe('Esperando você')
    expect(tituloEsperando({ ...comoPersonB, ver: 'person_a' })).toBe('Esperando Alex')
    expect(tituloEsperando({ ...comoPersonB, ver: 'empresa' })).toBe('Esperando na empresa')
    expect(palavraDaVisao({ ...comoPersonB, ver: 'empresa' })).toBe('gente')
    expect(palavraDoDono('person_a', comoPersonB)).toBe('Alex')
    expect(palavraDoDono('person_b', comoPersonB)).toBe('você')
    expect(palavraDoDono('terceiro', comoPersonB)).toBe('terceiro')
  })
  it('o Alex olhando a lista da Sam lê «Sam»', () => {
    const o: Olhar = { nuvem: true, eu: 'person_a', ver: 'person_b' }
    expect(tituloEsperando(o)).toBe('Esperando Sam')
    expect(rotuloSoMeus(o).rotulo).toBe('só os de Sam')
    expect(rotuloSeus(3, o)).toBe('3 de Sam')
  })
  it('esperaNaVisao: local = `dele`; online = o dono casa com a lista; Empresa = qualquer pessoa', () => {
    const f = { dono: 'person_b' as const, dele: false }
    expect(esperaNaVisao({ dele: true }, OLHAR_LOCAL)).toBe(true)
    expect(esperaNaVisao(f, comoPersonB)).toBe(true)
    expect(esperaNaVisao(f, comoPersonA)).toBe(false)
    expect(esperaNaVisao(f, { ...comoPersonA, ver: 'empresa' })).toBe(true)
    expect(esperaNaVisao({ dono: 'maquina', dele: false }, { ...comoPersonA, ver: 'empresa' })).toBe(false)
  })
})

describe('a lista de cada um e a «Empresa» no inbox de exemplo (4 do Alex, 3 da Sam, 1 de terceiro)', () => {
  it('contagem: Alex 4 + Sam 3 + terceiros 1 = Empresa 8', () => {
    const c = contarInbox(INBOX)
    expect(c).toEqual({ person_a: 4, person_b: 3, terceiro: 1, total: 8 })
    expect(c.person_a + c.person_b + c.terceiro).toBe(c.total)
    expect(itensDoInbox(INBOX)).toHaveLength(8)
  })

  it('o inbox do Alex é o do PC, SEM mexer (total 4, 4 com outra pessoa)', () => {
    expect(inboxDaPessoa(INBOX, 'person_a')).toBe(INBOX)
    expect([INBOX.total, INBOX.terceiros]).toEqual([4, 4])
  })

  it('a lista da Sam: 3 dela, 5 «com outra pessoa» (4 do Alex + 1 de terceiro), com o nome de quem está com cada um', () => {
    const v = inboxDaPessoa(INBOX, 'person_b')
    expect([v.total, v.terceiros]).toEqual([3, 5])
    const itens = itensDoInbox(v)
    expect(itens.filter((i) => !i.de_terceiro).map((i) => i.item).sort()).toEqual(['K-P-0012', 'O.002', 'O.003'])
    expect(itens.find((i) => i.item === 'J.011')).toMatchObject({ de_terceiro: true, quem: 'Alex' })
    expect(itens.find((i) => i.item === 'O.005')).toMatchObject({ de_terceiro: true, quem: 'o editor contratado' })
    for (const g of v.grupos) expect(g.total + (g.terceiros ?? 0)).toBe(g.etapas.filter((e) => !e.sem_dono).reduce((s, e) => s + e.itens.length, 0))
    // a etapa dela vem primeiro e sem «— com …»; a do Alex vem marcada
    const rede = v.grupos.find((g) => g.projeto === 'omega')!
    expect(rede.etapas.map((e) => [e.etapa, !!e.terceiro, e.quem])).toEqual([
      ['gravacao_de', false, null],
      ['edicao', false, null],
      ['ferramenta', true, 'o editor contratado'],
    ])
    const beta = v.grupos.find((g) => g.projeto === 'beta')!
    expect(beta.etapas.every((e) => e.terceiro && e.quem === 'Alex')).toBe(true)
  })

  it('«Empresa»: cada item numa pessoa só; a soma das fatias = a conta', () => {
    const fatias = (['person_a', 'person_b', 'terceiro'] as const).map((d) => fatiaDoDono(INBOX, d))
    const chaves = fatias.flatMap((f) => itensDoInbox(f).map((i) => `${i.projeto}/${i.item}`))
    expect(chaves).toHaveLength(8)
    expect(new Set(chaves).size).toBe(8)
    expect(fatias.map((f) => f.total)).toEqual([4, 3, 1])
    expect(fatias.reduce((s, f) => s + f.total, 0)).toBe(contarInbox(INBOX).total)
    for (const f of fatias) for (const g of f.grupos) expect(g.erro).toBeNull()
  })

  it('«ninguém roda» não conta em ninguém e fica à parte', () => {
    const com: ApInbox = {
      ...INBOX,
      sem_dono: 1,
      grupos: [
        ...INBOX.grupos,
        {
          projeto: 'delta',
          tipo: 'fila',
          modo: 'observar',
          total: 0,
          sem_dono: 1,
          etapas: [
            {
              etapa: '(ninguém roda)',
              rotulo: 'Ninguém roda',
              sem_dono: true,
              itens: [{ ...itensDoInbox(INBOX)[0], item: 'A.001', dono: 'maquina', dele: false, sem_dono: 'ninguém roda' }],
            },
          ],
        },
      ],
    }
    expect(contarInbox(com).total).toBe(8)
    expect(itensDoInbox(com)).toHaveLength(8)
    expect(soNinguemRoda(com).grupos.map((g) => g.projeto)).toEqual(['delta'])
    for (const d of ['person_a', 'person_b', 'terceiro'] as const) expect(itensDoInbox(fatiaDoDono(com, d)).some((i) => i.item === 'A.001')).toBe(false)
  })

  it('inboxTemDono: PC antigo (sem `dono` em nenhum item) é detectado', () => {
    expect(inboxTemDono(INBOX)).toBe(true)
    const antigo: ApInbox = JSON.parse(JSON.stringify(INBOX, (k, v) => (k === 'dono' ? undefined : v)))
    expect(inboxTemDono(antigo)).toBe(false)
    expect(inboxTemDono({ ...INBOX, grupos: [] })).toBe(true)
  })
})

describe('pessoas.json: a única lista de pessoas (o Python lê o mesmo arquivo; as migrations repetem os ids)', () => {
  const config = JSON.parse(readFileSync(resolve(process.cwd(), 'pessoas.json'), 'utf8')) as {
    principal: string
    pessoas: { id: string; nome: string; apelidos: string[] }[]
  }

  it('o site lê ids, nomes e apelidos do arquivo', () => {
    expect(PESSOAS_CHAVES).toEqual([config.principal, config.pessoas.find((p) => p.id !== config.principal)!.id])
    expect([PESSOA_A, PESSOA_B]).toEqual(PESSOAS_CHAVES)
    for (const p of config.pessoas) {
      expect(NOME_PESSOA[p.id]).toBe(p.nome)
      expect(APELIDOS[p.id]).toEqual(p.apelidos)
    }
  })

  it('as migrations do Supabase usam os mesmos ids nos `check (...)`', () => {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/0002_donos_processos.sql'), 'utf8')
    const lista = config.pessoas.map((p) => `'${p.id}'`).join(', ')
    const checks = [...sql.matchAll(/check \((?:dono|responsavel) in \(([^)]*)\)\)/g)].map((m) => m[1])
    expect(checks.length).toBeGreaterThanOrEqual(4)
    for (const c of checks) expect(c.startsWith(lista)).toBe(true)
  })
})
