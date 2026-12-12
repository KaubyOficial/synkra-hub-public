import { describe, expect, it } from 'vitest'
import type { ApFicha, ApGrafo, ApNo } from './autopilot.ts'
import {
  canaisDaEtapa,
  dataDaTroca,
  donoDaFicha,
  donoPorExtenso,
  efetivoDoNo,
  fraseTrocado,
  lerPrazo,
  linhaParaGravar,
  modoDoNo,
  opcoesDoMenu,
  padraoDoNo,
  porQueSemAuto,
  projetosDaTroca,
  situacaoAuto,
  sobreporDonos,
  validarPedido,
  type LinhaDono,
  type PedidoDono,
} from './donos.ts'
import alpha from '../test/grafo-alpha.json'

const no = (over: Partial<ApNo> = {}): ApNo => ({
  id: 'titulo',
  rotulo: 'Falta título',
  ator: 'humano',
  agentes: [],
  x: 0,
  y: 0,
  ramo: '',
  projeto: 'alpha',
  fim: false,
  desvio: false,
  gate: true,
  ...over,
})

const linha = (over: Partial<LinhaDono> = {}): LinhaDono => ({
  projeto: 'alpha',
  etapa: 'titulo',
  dono: 'person_b',
  quem: null,
  prazo_dias: null,
  responsavel: 'person_a',
  atualizado_por: 'uuid-person_a',
  atualizado_em: '2026-12-02T17:03:00Z',
  ...over,
})

const ficha = (over: Partial<ApFicha> = {}): ApFicha => ({
  projeto: 'alpha',
  item: 'K.001',
  no: 'titulo',
  tipo: 'video',
  titulo: '',
  desde: null,
  rodando: false,
  parada: false,
  dele: true,
  dono: 'person_a',
  fim: false,
  agente: null,
  acao: null,
  ...over,
})

const grafo = (nos: ApNo[], fichas: ApFicha[] = [], over: Partial<ApGrafo> = {}): ApGrafo => ({
  projeto: 'alpha',
  tipo: 'fila',
  modo: 'autonomo',
  slug: 'alpha',
  nos,
  arestas: [],
  ramos: [],
  fichas,
  avisos: [],
  grade: { x_min: 0, x_max: 0, y_min: 0, y_max: 0 },
  ...over,
})

describe('padraoDoNo — o dono que o registro dá (o mesmo de dono_da_etapa do Python)', () => {
  it('humano = Alex; ia/código = máquina; fim = máquina', () => {
    expect(padraoDoNo(no())).toBe('person_a')
    expect(padraoDoNo(no({ ator: 'ia' }))).toBe('maquina')
    expect(padraoDoNo(no({ ator: 'codigo' }))).toBe('maquina')
    expect(padraoDoNo(no({ ator: null, fim: true }))).toBe('maquina')
  })

  it('terceiro: «a sócia» (dentro de um texto maior, sem acento nem caixa) = Sam; outra pessoa = terceiro; sem quem = máquina', () => {
    expect(padraoDoNo(no({ ator: 'terceiro', quem: 'a sócia' }))).toBe('person_b')
    expect(padraoDoNo(no({ ator: 'terceiro', quem: 'O narrador (freelancer) e A SÓCIA' }))).toBe('person_b')
    expect(padraoDoNo(no({ ator: 'terceiro', quem: 'a sóciada' }))).toBe('terceiro')
    expect(padraoDoNo(no({ ator: 'terceiro', quem: 'o narrador (freelancer)' }))).toBe('terceiro')
    expect(padraoDoNo(no({ ator: 'terceiro', quem: '  ' }))).toBe('maquina')
    expect(padraoDoNo(no({ ator: 'terceiro' }))).toBe('maquina')
  })
})

describe('efetivoDoNo — a regra do Python espelhada (efetivo_da_etapa)', () => {
  it('sem linha: o padrão, nada trocado', () => {
    const ef = efetivoDoNo(no(), undefined)
    expect(ef).toMatchObject({ dono: 'person_a', padrao: 'person_a', trocado: false, escolha: null, invalido: '' })
  })

  it('Alex / Sam: a pessoa; `quem` e prazo somem', () => {
    const ef = efetivoDoNo(no({ quem: 'a sócia' }), linha({ dono: 'person_b', quem: 'x', prazo_dias: 3 }))
    expect(ef).toMatchObject({ dono: 'person_b', trocado: true, escolha: 'person_b', quem: '', prazo_dias: null, responsavel: 'person_a' })
  })

  it('terceirizado: «com quem» e prazo da linha; a linha sem prazo = sem cobrança', () => {
    const ef = efetivoDoNo(no(), linha({ dono: 'terceiro', quem: 'Ana (edição)', prazo_dias: 5, responsavel: 'person_b' }))
    expect(ef).toMatchObject({ dono: 'terceiro', quem: 'Ana (edição)', prazo_dias: 5, responsavel: 'person_b', trocado: true })
    expect(efetivoDoNo(no(), linha({ dono: 'terceiro', quem: 'Ana', prazo_dias: null })).prazo_dias).toBeNull()
  })

  it('automático onde há o que disparar: vira máquina, escolha «auto»', () => {
    const ef = efetivoDoNo(no({ ator: 'ia', gate: false, pode_auto: true }), linha({ dono: 'auto' }))
    expect(ef).toMatchObject({ dono: 'maquina', trocado: true, escolha: 'auto', podeAuto: true })
  })

  it('automático onde NÃO há o que disparar: a linha é ignorada (vale o padrão) e diz por quê', () => {
    const ef = efetivoDoNo(no({ pode_auto: false }), linha({ dono: 'auto' }))
    expect(ef.trocado).toBe(false)
    expect(ef.dono).toBe('person_a')
    expect(ef.invalido).toMatch(/automático/)
    // PC antigo (sem o campo) conta como «não»
    expect(efetivoDoNo(no({ pode_auto: undefined }), linha({ dono: 'auto' })).trocado).toBe(false)
  })

  it('etapa final: nenhuma linha vale', () => {
    const ef = efetivoDoNo(no({ ator: null, fim: true }), linha())
    expect(ef.trocado).toBe(false)
    expect(ef.invalido).toMatch(/final/)
  })

  it('o carimbo (quem e quando, do banco) vem da linha', () => {
    const ef = efetivoDoNo(no(), linha())
    expect([ef.atualizado_por, ef.atualizado_em]).toEqual(['uuid-person_a', '2026-12-02T17:03:00Z'])
  })
})

describe('donoDaFicha — dono_do_item do Python', () => {
  const ef = (dono: LinhaDono['dono'], extra: Partial<LinhaDono> = {}) =>
    efetivoDoNo(no({ pode_auto: true }), linha({ dono, ...(dono === 'terceiro' ? { quem: 'Ana' } : {}), ...extra }))

  it('item andando: o dono da etapa', () => {
    expect(donoDaFicha(ficha(), ef('person_b'))).toBe('person_b')
    expect(donoDaFicha(ficha(), ef('terceiro'))).toBe('terceiro')
    expect(donoDaFicha(ficha(), ef('auto'))).toBe('maquina')
  })

  it('item com job vivo é da máquina; fim é da máquina', () => {
    expect(donoDaFicha(ficha({ rodando: true }), ef('person_b'))).toBe('maquina')
    expect(donoDaFicha(ficha({ acao: 'roteiro_ate_pausa' }), ef('person_b'))).toBe('maquina')
    expect(donoDaFicha(ficha({ fim: true }), ef('person_b'))).toBe('maquina')
  })

  it('item PARADO: sem troca é do Alex; com troca é da pessoa; terceiro/automático → o responsável', () => {
    const semTroca = efetivoDoNo(no(), undefined)
    expect(donoDaFicha(ficha({ parada: true }), semTroca)).toBe('person_a')
    expect(donoDaFicha(ficha({ parada: true }), ef('person_b'))).toBe('person_b')
    expect(donoDaFicha(ficha({ parada: true }), ef('terceiro', { responsavel: 'person_b' }))).toBe('person_b')
    expect(donoDaFicha(ficha({ parada: true }), ef('auto', { responsavel: 'person_b' }))).toBe('person_b')
  })
})

describe('sobreporDonos — o mapa já mostra o dono novo, com o PC desligado', () => {
  const snap = no({ dono: 'person_a', trocado: false })

  it('sem leitura da tabela (null) devolve o mapa como veio', () => {
    const g = grafo([snap])
    expect(sobreporDonos(g, null)).toEqual({ grafo: g, divergentes: 0 })
  })

  it('troca para Sam: o nó, a ficha dele e a contagem mudam; conta 1 divergente do snapshot', () => {
    const g = grafo([snap, no({ id: 'roteiro.aprovar', dono: 'person_a' })], [ficha(), ficha({ item: 'K.002', no: 'roteiro.aprovar' })])
    const r = sobreporDonos(g, [linha()], { nomes: { 'uuid-person_a': 'Alex' } })
    expect(r.divergentes).toBe(1)
    expect(r.grafo.nos.find((n) => n.id === 'titulo')).toMatchObject({ dono: 'person_b', trocado: true, troca: expect.stringMatching(/^trocado por Alex em /) })
    expect(r.grafo.nos.find((n) => n.id === 'roteiro.aprovar')?.dono).toBe('person_a')
    expect(r.grafo.fichas.map((f) => f.dono)).toEqual(['person_b', 'person_a'])
  })

  it('trocar só para «Terceirizado» também diverge do snapshot (a faixa avisa que a pendência muda quando o PC voltar)', () => {
    const r = sobreporDonos(grafo([snap], [ficha()]), [linha({ dono: 'terceiro', quem: 'Ana', prazo_dias: 5 })])
    expect(r.divergentes).toBe(1)
    expect(r.grafo.fichas[0].dono).toBe('terceiro')
  })

  it('quando o snapshot já alcançou a tabela não há divergência (PC ligado)', () => {
    const g = grafo([no({ dono: 'person_b', trocado: true })], [ficha({ dono: 'person_b' })])
    expect(sobreporDonos(g, [linha()]).divergentes).toBe(0)
  })

  it('«Voltar ao padrão» (linha apagada) com o snapshot ainda trocado: o mapa volta ao padrão e conta divergência', () => {
    const g = grafo([no({ dono: 'person_b', trocado: true })], [ficha({ dono: 'person_b' })])
    const r = sobreporDonos(g, [])
    expect(r.grafo.nos[0]).toMatchObject({ dono: 'person_a', trocado: false })
    expect(r.grafo.fichas[0].dono).toBe('person_a')
    expect(r.divergentes).toBe(1)
  })

  it('só vale a linha do PROJETO do nó (a comunidade tem as dela)', () => {
    const com = no({ id: 'titulo', projeto: 'alpha-comunidade', dono: 'person_a' })
    const r = sobreporDonos(grafo([snap, com]), [linha({ projeto: 'alpha-comunidade' })])
    expect(r.grafo.nos.find((n) => n.projeto === 'alpha')?.dono).toBe('person_a')
    expect(r.grafo.nos.find((n) => n.projeto === 'alpha-comunidade')?.dono).toBe('person_b')
  })

  it('terceirizado mostra o «com quem»; automático em projeto em observar avisa que não dispara', () => {
    const ia = no({ id: 'roteiro.pesquisa', ator: 'ia', gate: false, pode_auto: true, dono: 'maquina' })
    const r = sobreporDonos(
      grafo([snap, ia], [], { modo: 'observar' }),
      [linha({ dono: 'terceiro', quem: 'Ana', prazo_dias: 4 }), linha({ etapa: 'roteiro.pesquisa', dono: 'auto' })],
    )
    expect(r.grafo.nos[0]).toMatchObject({ dono: 'terceiro', quem: 'Ana' })
    expect(r.grafo.nos[1].aviso_auto).toBe('automático, mas não dispara: projeto em observar')
  })

  it('etapa final nunca muda; o mapa de fixture sem linha alguma fica no padrão do registro', () => {
    const g = alpha as unknown as ApGrafo
    const r = sobreporDonos(g, [])
    // sem linha, cada nó fica no padrão do registro (o fixture é de antes da 08.5: não traz `dono`)
    for (const n of r.grafo.nos.filter((x) => !x.fim)) expect(n.dono).toBe(padraoDoNo(n))
    // as etapas finais ficam exatamente como vieram
    for (const n of g.nos.filter((x) => x.fim)) expect(r.grafo.nos.find((x) => x.id === n.id)).toBe(n)
  })
})

describe('o menu por tipo de etapa (opcoesDoMenu)', () => {
  const tem = { linha: false, modo: 'autonomo', daemonPausado: false }

  it('gate humano SEM botão automático: só Alex · Sam · Terceirizado + a linha que explica por quê', () => {
    const o = opcoesDoMenu(no(), tem)
    expect(o.escolhas).toEqual(['person_a', 'person_b', 'terceiro'])
    expect(o.porQueSemAuto).toBe('Automático não vale aqui: este é um gate de uma pessoa sem botão automático no registro.')
    expect(o.semDono).toBe(false)
  })

  it('etapa de IA/código com ação: as 4 escolhas, sem a linha de por quê', () => {
    const o = opcoesDoMenu(no({ ator: 'ia', gate: false, pode_auto: true }), tem)
    expect(o.escolhas).toEqual(['person_a', 'person_b', 'terceiro', 'auto'])
    expect(o.porQueSemAuto).toBeNull()
  })

  it('gate humano COM botão automático declarado no registro (`pode_auto`): oferece o automático', () => {
    expect(opcoesDoMenu(no({ pode_auto: true }), tem).escolhas).toContain('auto')
  })

  it('etapa de IA sem ação: sem automático, e a frase é a da etapa de máquina', () => {
    const o = opcoesDoMenu(no({ ator: 'ia', gate: false, pode_auto: false }), tem)
    expect(o.escolhas).not.toContain('auto')
    expect(o.porQueSemAuto).toMatch(/não dá a esta etapa uma ação nem um botão automático/)
  })

  it('etapa de terceiro sem ação: sem automático, e a frase fala de quem é de fora', () => {
    expect(porQueSemAuto(no({ ator: 'terceiro', gate: false }))).toMatch(/alguém de fora/)
  })

  it('etapa final: nenhuma escolha — ninguém espera nela', () => {
    expect(opcoesDoMenu(no({ ator: null, fim: true }), tem)).toMatchObject({ semDono: true, escolhas: [] })
  })

  it('«Voltar ao padrão» só quando há linha', () => {
    expect(opcoesDoMenu(no(), tem).podeVoltar).toBe(false)
    expect(opcoesDoMenu(no(), { ...tem, linha: true }).podeVoltar).toBe(true)
  })

  it('o aviso do automático segue o modo do projeto e o daemon (as mesmas frases do Python)', () => {
    const ia = no({ ator: 'ia', gate: false, pode_auto: true })
    expect(opcoesDoMenu(ia, tem).avisoAuto).toBe('')
    expect(opcoesDoMenu(ia, { ...tem, modo: 'observar' }).avisoAuto).toBe('automático, mas não dispara: projeto em observar')
    expect(opcoesDoMenu(ia, { ...tem, modo: 'pausado' }).avisoAuto).toBe('automático, mas não dispara: projeto em pausado')
    expect(opcoesDoMenu(ia, { ...tem, daemonPausado: true }).avisoAuto).toBe('automático, mas não dispara: daemon pausado')
    expect(situacaoAuto('autonomo', true)).toBe('automático, mas não dispara: daemon pausado')
  })
})

describe('texto na tela', () => {
  it('o dono por extenso', () => {
    const e = (n: ApNo, l?: LinhaDono) => donoPorExtenso(efetivoDoNo(n, l), n)
    expect(e(no())).toBe('Alex')
    expect(e(no(), linha())).toBe('Sam')
    expect(e(no(), linha({ dono: 'terceiro', quem: 'Ana (edição)' }))).toBe('Terceirizado (Ana (edição))')
    expect(e(no({ ator: 'ia', pode_auto: true }), linha({ dono: 'auto' }))).toBe('Automático (roda sozinho)')
    expect(e(no({ ator: 'ia' }))).toBe('Máquina')
    expect(e(no({ ator: null, fim: true }))).toBe('ninguém espera nesta etapa')
  })

  it('«trocado por <nome> em <data>» no relógio de Brasília; sem nome, sem o «por»', () => {
    const ef = efetivoDoNo(no(), linha({ atualizado_em: '2026-12-02T17:03:00Z' }))
    expect(fraseTrocado(ef, { 'uuid-person_a': 'Alex' })).toBe('trocado por Alex em 02/12 14:03')
    expect(fraseTrocado(ef, {})).toBe('trocado em 02/12 14:03')
    expect(fraseTrocado(efetivoDoNo(no(), undefined), {})).toBe('')
    expect(dataDaTroca(null)).toBe('')
    expect(dataDaTroca('lixo')).toBe('')
  })
})

describe('escopo: este canal × os canais do modelo', () => {
  const mapa = [
    { projeto: 'alpha', tipo: 'fila', nos: [{ id: 'titulo', projeto: 'alpha' }] },
    { projeto: 'beta', tipo: 'fila', nos: [{ id: 'titulo', projeto: 'beta' }, { id: 'so-aqui', projeto: 'beta' }] },
    { projeto: 'gamma', tipo: 'fila', nos: [{ id: 'titulo', projeto: 'gamma' }, { id: 'comunidade.gate', projeto: 'gamma-comunidade' }] },
    { projeto: 'omega', tipo: 'omega', nos: [{ id: 'titulo', projeto: 'omega' }] },
    { projeto: 'kappa', tipo: 'pausado', nos: [{ id: 'titulo', projeto: 'kappa' }] },
  ]

  it('a lista vem do registro: só os projetos do modelo que têm a etapa', () => {
    expect(canaisDaEtapa(mapa, 'titulo')).toEqual(['alpha', 'beta', 'gamma'])
    expect(canaisDaEtapa(mapa, 'so-aqui')).toEqual(['beta'])
    // a etapa da comunidade (outro projeto) não vira «os canais»
    expect(canaisDaEtapa(mapa, 'comunidade.gate')).toEqual([])
  })

  it('«este canal» = 1 projeto; «os canais» = uma linha por projeto', () => {
    const canais = ['alpha', 'beta', 'gamma']
    expect(projetosDaTroca('este', 'alpha', canais)).toEqual(['alpha'])
    expect(projetosDaTroca('todos', 'alpha', canais)).toEqual(canais)
    expect(projetosDaTroca('todos', 'omega', canais)).toEqual(['omega'])
  })

  it('o modo do nó vem do projeto dele (a comunidade tem o seu)', () => {
    const g = grafo([], [], { modo: 'autonomo', ramos: [{ id: 'comunidade', rotulo: 'Comunidade', projeto: 'alpha-comunidade', modo: 'observar', ancora: null, y: 1, inativo: null }] })
    expect(modoDoNo(g, { projeto: 'alpha' })).toBe('autonomo')
    expect(modoDoNo(g, { projeto: 'alpha-comunidade' })).toBe('observar')
  })
})

describe('o que o menu grava', () => {
  const pedido = (over: Partial<PedidoDono> = {}): PedidoDono => ({
    projetos: ['alpha'],
    etapa: 'titulo',
    dono: 'person_b',
    quem: null,
    prazo_dias: null,
    responsavel: 'person_a',
    ...over,
  })

  it('terceirizado pede «com quem»; o prazo é de 1 a 365 dias ou vazio', () => {
    expect(validarPedido(pedido({ dono: 'terceiro', quem: '  ' }))).toMatch(/com quem/)
    expect(validarPedido(pedido({ dono: 'terceiro', quem: 'Ana' }))).toBeNull()
    expect(validarPedido(pedido({ dono: 'terceiro', quem: 'Ana', prazo_dias: 365 }))).toBeNull()
    for (const ruim of [0, 366, -3, 1.5, Number.NaN]) {
      expect(validarPedido(pedido({ dono: 'terceiro', quem: 'Ana', prazo_dias: ruim }))).toMatch(/1 a 365/)
    }
    expect(validarPedido(pedido({ dono: 'terceiro', quem: 'x'.repeat(201) }))).toMatch(/200/)
    expect(validarPedido(pedido({ projetos: [] }))).toMatch(/onde a troca vale/)
    // pessoa/automático: «com quem» e prazo não contam
    expect(validarPedido(pedido({ dono: 'auto', quem: null }))).toBeNull()
  })

  it('o campo do prazo: vazio = sem cobrança; só dígitos', () => {
    expect(lerPrazo('')).toBeNull()
    expect(lerPrazo('  ')).toBeNull()
    expect(lerPrazo('7')).toBe(7)
    expect(lerPrazo('7 dias')).toBeNaN()
    expect(lerPrazo('-2')).toBeNaN()
  })

  it('a linha vai SÓ com projeto, etapa, dono, quem, prazo e responsável; pessoa/automático zeram quem e prazo', () => {
    expect(linhaParaGravar(pedido({ dono: 'terceiro', quem: ' Ana ', prazo_dias: 7 }), 'beta')).toEqual({
      projeto: 'beta',
      etapa: 'titulo',
      dono: 'terceiro',
      quem: 'Ana',
      prazo_dias: 7,
      responsavel: 'person_a',
    })
    expect(linhaParaGravar(pedido({ dono: 'person_b', quem: 'Ana', prazo_dias: 7 }), 'alpha')).toEqual({
      projeto: 'alpha',
      etapa: 'titulo',
      dono: 'person_b',
      quem: null,
      prazo_dias: null,
      responsavel: 'person_a',
    })
  })
})
