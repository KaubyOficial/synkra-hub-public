import { describe, expect, it } from 'vitest'
import type { ApInbox } from './autopilot.ts'
import { inboxDaPessoa } from './pessoa.ts'
import {
  calcularProcessos,
  camposDoForm,
  diaBrasilia,
  donoDoProcesso,
  donoEhGente,
  esperandoDaEmpresa,
  esperandoDaPessoa,
  fraseDaCadencia,
  formVazio,
  hojeBrasilia,
  indexarFeitos,
  juntarComTerceiros,
  periodoCorrente,
  periodoSeguinte,
  segundaDaSemana,
  semanaIso,
  situacaoDoProcesso,
  validarProcesso,
  vencimentoDoPeriodo,
  type LinhaFeito,
  type LinhaProcesso,
} from './processos.ts'
import { dadosExemplo } from '../dev/dadosExemplo.ts'

// O relógio é de BRASÍLIA (UTC−3, sem horário de verão): quarta-feira, 02/12/2026, 14:05 — semana ISO 2026-W49.
const AGORA = Date.parse('2026-12-02T14:05:00-03:00')

let n = 0
function proc(over: Partial<LinhaProcesso> = {}): LinhaProcesso {
  n += 1
  return {
    id: `p${n}`,
    area: 'Financeiro',
    nome: `Processo ${n}`,
    instrucao: '',
    link: null,
    dono: 'person_a',
    quem: null,
    responsavel: 'person_a',
    cadencia: 'mensal',
    dia: 5,
    prazo: null,
    ativo: true,
    parou_em: null,
    atualizado_por: null,
    atualizado_em: null,
    ...over,
  }
}
const feito = (p: LinhaProcesso, periodo: string, por = 'u1'): LinhaFeito => ({ processo_id: p.id, periodo, feito_por: por, feito_em: '2026-12-01T10:00:00Z', nota: null })
const sit = (p: LinhaProcesso, hoje: string, feitos: LinhaFeito[] = []) => situacaoDoProcesso(p, indexarFeitos(feitos), hoje)

describe('o relógio de Brasília', () => {
  it('22:30 de Brasília ainda é o dia 02 mesmo que em UTC já seja dia 03; 00:00 vira o dia', () => {
    expect(hojeBrasilia(Date.parse('2026-12-03T01:30:00Z'))).toBe('2026-12-02')
    expect(hojeBrasilia(Date.parse('2026-12-03T02:59:59Z'))).toBe('2026-12-02')
    expect(hojeBrasilia(Date.parse('2026-12-03T03:00:00Z'))).toBe('2026-12-03')
    expect(hojeBrasilia(AGORA)).toBe('2026-12-02')
  })

  it('o dia de um carimbo do banco é o de Brasília; texto que não é data = vazio', () => {
    expect(diaBrasilia('2026-12-01T02:00:00Z')).toBe('2026-11-30')
    expect(diaBrasilia('lixo')).toBe('')
    expect(diaBrasilia(null)).toBe('')
  })
})

describe('a semana ISO (segunda = 1)', () => {
  it('a semana vira na segunda-feira, não no domingo', () => {
    expect(semanaIso('2026-12-06')).toBe('2026-W49') // domingo
    expect(semanaIso('2026-12-07')).toBe('2026-W50') // segunda
    expect(semanaIso('2026-11-30')).toBe('2026-W49')
  })

  it('a virada do ano: 2026 tem 53 semanas, 2027 começa na segunda 04/01', () => {
    expect(semanaIso('2026-12-31')).toBe('2026-W53')
    expect(semanaIso('2027-01-01')).toBe('2026-W53')
    expect(semanaIso('2027-01-03')).toBe('2026-W53')
    expect(semanaIso('2027-01-04')).toBe('2027-W01')
    expect(semanaIso('2024-12-30')).toBe('2025-W01')
    expect(semanaIso('2026-01-01')).toBe('2026-W01')
  })

  it('a segunda-feira de cada semana (a conta inversa)', () => {
    expect(segundaDaSemana('2026-W49')).toBe('2026-11-30')
    expect(segundaDaSemana('2026-W53')).toBe('2026-12-28')
    expect(segundaDaSemana('2027-W01')).toBe('2027-01-04')
    expect(segundaDaSemana('2025-W01')).toBe('2024-12-30')
    for (const d of ['2026-03-15', '2026-12-31', '2027-01-01', '2028-02-29', '2020-12-31']) expect(semanaIso(segundaDaSemana(semanaIso(d)))).toBe(semanaIso(d))
  })
})

describe('diária', () => {
  const p = proc({ cadencia: 'diaria', dia: null })
  it('o período é o dia e vence nele mesmo: hoje sem «feito» está a fazer, não atrasado', () => {
    expect(periodoCorrente(p, '2026-12-02')).toBe('2026-12-02')
    const s = sit(p, '2026-12-02')
    expect(s).toMatchObject({ periodo: '2026-12-02', vencimento: '2026-12-02', atrasado: false, proxima: '2026-12-02' })
  })
  it('feito hoje: a próxima é amanhã; no dia seguinte volta a pedir (o «feito» de ontem não vale)', () => {
    expect(sit(p, '2026-12-02', [feito(p, '2026-12-02')])).toMatchObject({ concluido: false, atrasado: false, proxima: '2026-12-03' })
    expect(sit(p, '2026-12-03', [feito(p, '2026-12-02')]).feito).toBeNull()
  })
  it('vira o mês e o ano sem errar', () => {
    expect(periodoSeguinte(p, '2026-12-31')).toBe('2027-01-01')
  })
})

describe('semanal: a semana vira', () => {
  const terca = proc({ cadencia: 'semanal', dia: 2 })
  it('vence na terça da semana ISO: quarta sem «feito» está atrasado, domingo ainda é a mesma semana', () => {
    expect(vencimentoDoPeriodo(terca, '2026-W49')).toBe('2026-12-01')
    expect(sit(terca, '2026-12-02')).toMatchObject({ periodo: '2026-W49', vencimento: '2026-12-01', atrasado: true })
    expect(sit(terca, '2026-12-06')).toMatchObject({ periodo: '2026-W49', atrasado: true })
  })
  it('segunda-feira (semana nova): não está mais atrasado, vence na terça 08/12; o «feito» da semana passada não vale', () => {
    const f = [feito(terca, '2026-W49')]
    expect(sit(terca, '2026-12-07', f)).toMatchObject({ periodo: '2026-W50', vencimento: '2026-12-08', atrasado: false, feito: null })
  })
  it('feito nesta semana: a próxima data é a terça da semana seguinte', () => {
    const s = sit(terca, '2026-12-02', [feito(terca, '2026-W49')])
    expect(s).toMatchObject({ atrasado: false, concluido: false, proxima: '2026-12-08' })
  })
  it('domingo (dia 7) vence no domingo da semana; a semana 53 de 2026 é seguida pela 01 de 2027', () => {
    const dom = proc({ cadencia: 'semanal', dia: 7 })
    expect(vencimentoDoPeriodo(dom, '2026-W49')).toBe('2026-12-06')
    expect(periodoSeguinte(dom, '2026-W53')).toBe('2027-W01')
    expect(vencimentoDoPeriodo(terca, '2027-W01')).toBe('2027-01-05')
  })
})

describe('mensal: o mês vira', () => {
  it('vence no dia do mês; passou do dia sem «feito» = atrasado até o mês acabar', () => {
    const p = proc({ cadencia: 'mensal', dia: 5 })
    expect(sit(p, '2026-12-02')).toMatchObject({ periodo: '2026-12', vencimento: '2026-12-05', atrasado: false })
    expect(sit(p, '2026-12-05').atrasado).toBe(false)
    expect(sit(p, '2026-12-06').atrasado).toBe(true)
    expect(sit(p, '2026-12-31').atrasado).toBe(true)
  })
  it('1º do mês seguinte: período novo, não atrasado, o «feito» do mês passado não vale', () => {
    const p = proc({ cadencia: 'mensal', dia: 5 })
    expect(sit(p, '2027-01-01', [feito(p, '2026-12')])).toMatchObject({ periodo: '2027-01', vencimento: '2027-01-05', atrasado: false, feito: null })
  })
  it('mês mais curto: dia 31 vence no último dia (28 de fevereiro, 29 em ano bissexto, 30 de abril)', () => {
    const p = proc({ cadencia: 'mensal', dia: 31 })
    expect(vencimentoDoPeriodo(p, '2027-02')).toBe('2027-02-28')
    expect(vencimentoDoPeriodo(p, '2028-02')).toBe('2028-02-29')
    expect(vencimentoDoPeriodo(p, '2026-04')).toBe('2026-04-30')
    expect(vencimentoDoPeriodo(p, '2026-12')).toBe('2026-12-31')
  })
  it('feito em dezembro: a próxima data é a de janeiro (vira o ano)', () => {
    const p = proc({ cadencia: 'mensal', dia: 31 })
    expect(sit(p, '2026-12-02', [feito(p, '2026-12')])).toMatchObject({ proxima: '2027-01-31', atrasado: false })
    expect(periodoSeguinte(p, '2026-12')).toBe('2027-01')
    expect(sit(p, '2027-01-15', [feito(p, '2027-01')]).proxima).toBe('2027-02-28')
  })
})

describe('avulsa: feita uma vez, e vence', () => {
  const p = proc({ cadencia: 'avulsa', dia: null, prazo: '2026-12-10' })
  it('o período é a própria data do prazo; antes dela não está atrasado, no dia ainda não, depois vence', () => {
    expect(periodoCorrente(p, '2026-12-02')).toBe('2026-12-10')
    expect(sit(p, '2026-12-02')).toMatchObject({ periodo: '2026-12-10', vencimento: '2026-12-10', atrasado: false })
    expect(sit(p, '2026-12-10').atrasado).toBe(false)
    expect(sit(p, '2026-12-11').atrasado).toBe(true)
  })
  it('vencida continua vencida em qualquer data futura (não some sozinha, nem vira «próxima semana»)', () => {
    expect(sit(p, '2027-06-01')).toMatchObject({ periodo: '2026-12-10', atrasado: true, feito: null })
  })
  it('feita: concluída, sem próxima data, e continua feita para sempre', () => {
    const f = [feito(p, '2026-12-10')]
    expect(sit(p, '2026-12-02', f)).toMatchObject({ concluido: true, atrasado: false, proxima: null })
    expect(sit(p, '2028-01-01', f)).toMatchObject({ concluido: true, atrasado: false, proxima: null })
    expect(periodoSeguinte(p, '2026-12-10')).toBeNull()
  })
})

describe('as palavras da cadência', () => {
  it('«todo dia», «toda segunda», «todo sábado», «todo dia 5», «uma vez, até 10/12»', () => {
    expect(fraseDaCadencia(proc({ cadencia: 'diaria', dia: null }), '2026-12-02')).toBe('todo dia')
    expect(fraseDaCadencia(proc({ cadencia: 'semanal', dia: 1 }), '2026-12-02')).toBe('toda segunda')
    expect(fraseDaCadencia(proc({ cadencia: 'semanal', dia: 5 }), '2026-12-02')).toBe('toda sexta')
    expect(fraseDaCadencia(proc({ cadencia: 'semanal', dia: 6 }), '2026-12-02')).toBe('todo sábado')
    expect(fraseDaCadencia(proc({ cadencia: 'semanal', dia: 7 }), '2026-12-02')).toBe('todo domingo')
    expect(fraseDaCadencia(proc({ cadencia: 'mensal', dia: 5 }), '2026-12-02')).toBe('todo dia 5')
    expect(fraseDaCadencia(proc({ cadencia: 'avulsa', dia: null, prazo: '2026-12-10' }), '2026-12-02')).toBe('uma vez, até 10/12')
    expect(fraseDaCadencia(proc({ cadencia: 'avulsa', dia: null, prazo: '2027-01-10' }), '2026-12-02')).toBe('uma vez, até 10/01/2027')
  })
})

describe('a pendência: quem recebe o quê (tabela do §4.2)', () => {
  it('Alex/Sam: processo ativo sem «feito» no período corrente entra na lista do dono; com «feito» sai; pausado nunca entra', () => {
    const a = proc({ dono: 'person_a', cadencia: 'diaria', dia: null, nome: 'A' })
    const b = proc({ dono: 'person_b', responsavel: 'person_b', cadencia: 'diaria', dia: null, nome: 'B' })
    const pausado = proc({ dono: 'person_a', cadencia: 'diaria', dia: null, nome: 'Pausado', ativo: false })
    const feitoHoje = proc({ dono: 'person_a', cadencia: 'diaria', dia: null, nome: 'Feito' })
    const c = calcularProcessos([a, b, pausado, feitoHoje], [feito(feitoHoje, '2026-12-02')], AGORA)
    expect(c.porPessoa.person_a.map((x) => x.processo.nome)).toEqual(['A'])
    expect(c.porPessoa.person_b.map((x) => x.processo.nome)).toEqual(['B'])
    expect(c.pendencias).toHaveLength(2)
    expect(c.porPessoa.person_a[0]).toMatchObject({ tipo: 'fazer', periodo: '2026-12-02', vencimento: '2026-12-02', atrasado: false, titulo: 'A', frase: 'vence hoje' })
  })

  it('«os dois»: entra na lista de CADA um; um «feito» de qualquer um tira dos dois; a Empresa conta uma vez', () => {
    const r = proc({ dono: 'ambos', cadencia: 'semanal', dia: 1, nome: 'Revisão de segunda' })
    const c = calcularProcessos([r], [], AGORA)
    expect(c.porPessoa.person_a.map((x) => x.titulo)).toEqual(['Revisão de segunda'])
    expect(c.porPessoa.person_b.map((x) => x.titulo)).toEqual(['Revisão de segunda'])
    expect(c.porPessoa.person_a[0]).toMatchObject({ tipo: 'fazer', periodo: '2026-W49', vencimento: '2026-11-30', atrasado: true })
    expect(c.pendenciasUnicas).toBe(1)
    const INBOX = dadosExemplo(AGORA)['/autopilot/inbox'] as ApInbox
    const base = esperandoDaEmpresa(INBOX, null)
    expect(esperandoDaEmpresa(INBOX, c)).toMatchObject({ person_a: base.person_a + 1, person_b: base.person_b + 1, processos: 1, total: base.total + 1 })
    const feitoPelaPersonB = calcularProcessos([r], [feito(r, '2026-W49', 'person_b')], AGORA)
    expect(feitoPelaPersonB.porPessoa.person_a).toEqual([])
    expect(feitoPelaPersonB.porPessoa.person_b).toEqual([])
    expect(feitoPelaPersonB.pendenciasUnicas).toBe(0)
  })

  it('«os dois» no formulário: é gente (sem «quem cobra» a escolher); o rótulo diz os dois nomes', () => {
    const f = { ...formVazio('person_b'), nome: 'Revisão', area: 'Gestão', dono: 'ambos' as const, cadencia: 'semanal' as const, dia: '1' }
    const c = camposDoForm(f)
    expect(c).toMatchObject({ dono: 'ambos', responsavel: 'person_b', quem: null })
    expect(validarProcesso(c)).toBeNull()
    expect(donoDoProcesso({ dono: 'ambos', quem: null })).toBe('Os dois (Alex e Sam)')
    expect(donoEhGente('ambos')).toBe(true)
  })

  it('vencido aparece primeiro, depois por data de vencimento; o prazo vai escrito', () => {
    const futuro = proc({ nome: 'Dia 20', cadencia: 'mensal', dia: 20 })
    const vencidoRecente = proc({ nome: 'Terça', cadencia: 'semanal', dia: 2 })
    const vencidoAntigo = proc({ nome: 'Dia 1', cadencia: 'mensal', dia: 1 })
    const hoje = proc({ nome: 'Hoje', cadencia: 'diaria', dia: null })
    const c = calcularProcessos([futuro, hoje, vencidoRecente, vencidoAntigo], [], AGORA)
    expect(c.porPessoa.person_a.map((x) => x.processo.nome)).toEqual(['Dia 1', 'Terça', 'Hoje', 'Dia 20'])
    expect(c.porPessoa.person_a.map((x) => x.atrasado)).toEqual([true, true, false, false])
    expect(c.porPessoa.person_a[0].frase).toBe('atrasado: era para 01/12')
    expect(c.porPessoa.person_a[3].frase).toBe('vence 20/12')
  })

  it('terceiro: dentro do prazo fica só em «Com terceiros», fora da conta dos dois', () => {
    const t = proc({ nome: 'Guia do imposto', dono: 'terceiro', quem: 'a contabilidade', responsavel: 'person_b', cadencia: 'mensal', dia: 10 })
    const c = calcularProcessos([t], [], AGORA)
    expect(c.pendencias).toEqual([])
    expect(c.terceirosNoPrazo).toBe(1)
    expect(c.comTerceiros).toHaveLength(1)
    expect(c.comTerceiros[0]).toMatchObject({ quem: 'a contabilidade', vencido: false, responsavel: 'person_b', titulo: 'Guia do imposto' })
    expect(c.comTerceiros[0].processo?.frase).toBe('com a contabilidade · todo dia 10 · vence 10/12')
  })

  it('terceiro: DEPOIS do prazo vira «Cobrar <quem>: <processo>» do responsável (e segue listado, vencido, em «Com terceiros»)', () => {
    const t = proc({ nome: 'Guia do imposto', dono: 'terceiro', quem: 'a contabilidade', responsavel: 'person_b', cadencia: 'mensal', dia: 1 })
    const c = calcularProcessos([t], [], AGORA)
    expect(c.porPessoa.person_b).toHaveLength(1)
    expect(c.porPessoa.person_a).toHaveLength(0)
    expect(c.porPessoa.person_b[0]).toMatchObject({ tipo: 'cobrar', titulo: 'Cobrar a contabilidade: Guia do imposto', atrasado: true, vencimento: '2026-12-01' })
    expect(c.comTerceiros[0].vencido).toBe(true)
    expect(c.terceirosNoPrazo).toBe(0)
  })

  it('terceiro com «feito» (recebido) some das duas listas', () => {
    const t = proc({ dono: 'terceiro', quem: 'x', cadencia: 'mensal', dia: 1 })
    const c = calcularProcessos([t], [feito(t, '2026-12')], AGORA)
    expect(c.pendencias).toEqual([])
    expect(c.comTerceiros).toEqual([])
  })

  it('automático: só aparece se alguém marcar «parou» — e aí é do responsável, no começo da lista', () => {
    const rodando = proc({ nome: 'Rodando', dono: 'auto', responsavel: 'person_a', cadencia: 'diaria', dia: null })
    expect(calcularProcessos([rodando], [], AGORA).pendencias).toEqual([])
    const parou = proc({ nome: 'Backup', dono: 'auto', responsavel: 'person_b', cadencia: 'diaria', dia: null, parou_em: '2026-12-01T20:00:00-03:00' })
    const venc = proc({ nome: 'Atrasado', dono: 'person_b', responsavel: 'person_b', cadencia: 'mensal', dia: 1 })
    const c = calcularProcessos([parou, venc], [], AGORA)
    expect(c.porPessoa.person_b.map((x) => x.titulo)).toEqual(['Atrasado', 'Parou: Backup']) // vencido 01/12, parou 01/12 (empate: área e nome)
    expect(c.porPessoa.person_b.find((x) => x.tipo === 'parou')).toMatchObject({ frase: 'parou em 01/12', atrasado: true })
    expect(c.porPessoa.person_a).toHaveLength(0)
  })

  it('automático parado e PAUSADO não pede nada', () => {
    const p = proc({ dono: 'auto', cadencia: 'diaria', dia: null, parou_em: '2026-12-01T20:00:00-03:00', ativo: false })
    expect(calcularProcessos([p], [], AGORA).pendencias).toEqual([])
  })

  it('a conta vira o dia sozinha: 23:59 de Brasília ainda é o dia 02; 00:00, o 03', () => {
    const p = proc({ cadencia: 'diaria', dia: null })
    const fim = calcularProcessos([p], [feito(p, '2026-12-02')], Date.parse('2026-12-02T23:59:00-03:00'))
    const nova = calcularProcessos([p], [feito(p, '2026-12-02')], Date.parse('2026-12-03T00:00:00-03:00'))
    expect(fim.pendencias).toHaveLength(0)
    expect(nova.pendencias).toHaveLength(1)
  })

  it('«Com terceiros» junta os do PC e os dos processos, os vencidos primeiro', () => {
    const t = proc({ dono: 'terceiro', quem: 'a contabilidade', cadencia: 'mensal', dia: 10 })
    const proc1 = calcularProcessos([t], [], AGORA).comTerceiros
    const doPc = [
      { projeto: 'x', item: 'a', etapa: 'e', rotulo: 'r', titulo: 't', quem: 'q', desde: null, dias: 1, prazo_dias: 1, vencido: false, responsavel: 'person_a' as const },
      { projeto: 'x', item: 'b', etapa: 'e', rotulo: 'r', titulo: 't', quem: 'q', desde: null, dias: 9, prazo_dias: 1, vencido: true, responsavel: 'person_a' as const },
    ]
    expect(juntarComTerceiros(doPc, proc1).map((x) => x.item)).toEqual(['b', 'a', proc1[0].item])
    expect(juntarComTerceiros(undefined, [])).toEqual([])
  })
})

describe('a contagem: UMA função para o Início e o seletor', () => {
  const INBOX = dadosExemplo(AGORA)['/autopilot/inbox'] as ApInbox
  it('sem processos a conta é a de hoje, byte a byte (o inbox do PC)', () => {
    for (const pessoa of ['person_a', 'person_b'] as const) {
      expect(esperandoDaPessoa(INBOX, pessoa, null)).toEqual({ producao: inboxDaPessoa(INBOX, pessoa).total, processos: 0, total: inboxDaPessoa(INBOX, pessoa).total })
    }
    const e = esperandoDaEmpresa(INBOX, null)
    expect(e.total).toBe(e.person_a + e.person_b + e.terceiro)
  })

  it('soma produção + processos por pessoa; a «Empresa» soma as duas pessoas + os terceiros dentro do prazo', () => {
    const a = proc({ dono: 'person_a', cadencia: 'diaria', dia: null })
    const b = proc({ dono: 'person_a', cadencia: 'mensal', dia: 1 })
    const c1 = proc({ dono: 'person_b', responsavel: 'person_b', cadencia: 'diaria', dia: null })
    const t = proc({ dono: 'terceiro', quem: 'x', responsavel: 'person_b', cadencia: 'mensal', dia: 20 })
    const calc = calcularProcessos([a, b, c1, t], [], AGORA)
    const k0 = inboxDaPessoa(INBOX, 'person_a').total
    const j0 = inboxDaPessoa(INBOX, 'person_b').total
    expect(esperandoDaPessoa(INBOX, 'person_a', calc)).toEqual({ producao: k0, processos: 2, total: k0 + 2 })
    expect(esperandoDaPessoa(INBOX, 'person_b', calc)).toEqual({ producao: j0, processos: 1, total: j0 + 1 })
    const base = esperandoDaEmpresa(INBOX, null)
    const e = esperandoDaEmpresa(INBOX, calc)
    expect(e).toMatchObject({ person_a: base.person_a + 2, person_b: base.person_b + 1, terceiro: base.terceiro + 1, total: base.total + 4, processos: 4 })
    expect(e.total).toBe(e.person_a + e.person_b + e.terceiro)
  })

  it('o terceiro que venceu sai de «terceiros» e entra na conta do responsável (não conta duas vezes)', () => {
    const t = proc({ dono: 'terceiro', quem: 'x', responsavel: 'person_b', cadencia: 'mensal', dia: 1 })
    const calc = calcularProcessos([t], [], AGORA)
    const base = esperandoDaEmpresa(INBOX, null)
    expect(esperandoDaEmpresa(INBOX, calc)).toMatchObject({ person_b: base.person_b + 1, terceiro: base.terceiro, total: base.total + 1 })
  })
})

describe('o formulário: as mesmas regras do banco', () => {
  const ok = camposDoForm({ ...formVazio('person_a'), area: ' Financeiro ', nome: ' Virada ', dia: '5', cadencia: 'mensal' })
  it('apara os espaços e põe o responsável certo (dono pessoa = ele mesmo)', () => {
    expect(ok).toMatchObject({ area: 'Financeiro', nome: 'Virada', dono: 'person_a', responsavel: 'person_a', quem: null, dia: 5, prazo: null, link: null, ativo: true })
    expect(validarProcesso(ok)).toBeNull()
    expect(camposDoForm({ ...formVazio('person_a'), dono: 'person_b', area: 'a', nome: 'b' }).responsavel).toBe('person_b')
  })
  it('cada CHECK da tabela vira uma frase', () => {
    const f = (o: Partial<ReturnType<typeof camposDoForm>>) => validarProcesso({ ...ok, ...o })
    expect(f({ area: '' })).toMatch(/área/i)
    expect(f({ nome: '' })).toMatch(/nome/i)
    expect(f({ link: 'ftp://x' })).toMatch(/http/)
    expect(f({ dono: 'terceiro', quem: null })).toMatch(/com quem/i)
    expect(f({ cadencia: 'semanal', dia: 8 })).toMatch(/dia da semana/i)
    expect(f({ cadencia: 'mensal', dia: 32 })).toMatch(/1 a 31/)
    expect(f({ cadencia: 'avulsa', dia: null, prazo: '' })).toMatch(/data limite/i)
    expect(f({ cadencia: 'avulsa', dia: null, prazo: '2026-02-30' })).toMatch(/data limite/i)
    expect(f({ cadencia: 'diaria', dia: null })).toBeNull()
  })
  it('nome repetido na mesma área é recusado, mas o próprio processo (edição) passa', () => {
    const outro = proc({ area: 'Financeiro', nome: 'Virada' })
    expect(validarProcesso(ok, [outro])).toMatch(/já existe/i)
    expect(validarProcesso(ok, [outro], outro.id)).toBeNull()
    expect(validarProcesso({ ...ok, area: 'Gestão' }, [outro])).toBeNull()
  })
})
