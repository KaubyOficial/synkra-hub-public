import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { useHubStore } from '../store/useHubStore.ts'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useLocalStore } from '../store/useLocalStore.ts'
import { HomeView } from './HomeView.tsx'
import { LoopMap } from '../components/autopilot/LoopMap.tsx'
import { LoopMapColuna } from '../components/autopilot/LoopMapColuna.tsx'
import { fixture } from '../test/hubFixtures.ts'
import { item } from '../test/autopilotFixtures.ts'
import { casaPausado, corDaIdade, quadro, resumirGrupo } from '../lib/quadro.ts'
import { datasFixas, destaquesDaSemana, lerDataBR } from '../lib/inicio.ts'
import { quemFaz, type ApEstado, type ApGrafo, type ApInbox, type ApInboxGrupo, type ApItem, type ApPendencias } from '../lib/autopilot.ts'
import pendenciasJson from '../test/pendencias-inicio.json'
import alpha from '../test/grafo-alpha.json'

/** EPIC 07 · 07.4 (pendência de cara), 07.5 (quadro «Esperando você») e a sobra da 07.7 (mapa: «quem faz»). */

const PEND = pendenciasJson as unknown as ApPendencias
const HORA = 3600_000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-04T12:00:00'))
  useHubStore.setState({ data: fixture() })
  useAutopilotStore.setState({ online: null, inbox: null, estado: null, pendencias: null, botoes: {} })
  useLocalStore.setState({ density: 'comfortable' })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const home = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HomeView />} />
        <Route path="/pendencias" element={<p>tela de pendências</p>} />
        <Route path="/p/:id" element={<p>tela do projeto</p>} />
      </Routes>
    </MemoryRouter>,
  )

describe('07.4 · interpretação do PENDENCIAS.md', () => {
  it('«1 coisa»: uma entrada por linha da tabela, com tempo e porquê', () => {
    const d = destaquesDaSemana(PEND)
    expect(d).toHaveLength(2)
    expect(d[0]).toEqual({
      oQue: 'Conferir a validade do certificado',
      tempo: '2 min',
      porQue: 'O prazo já venceu em 01/09',
    })
  })

  it('lê dd/mm/aaaa, dd/mm (ano de hoje) e recusa data impossível', () => {
    const hoje = new Date('2026-11-04T12:00:00')
    expect(lerDataBR('🔴 01/09/2026 — VENCIDA', hoje)).toEqual(new Date(2026, 8, 1))
    expect(lerDataBR('20/11', hoje)).toEqual(new Date(2026, 10, 20))
    expect(lerDataBR('31/02', hoje)).toBeNull()
    expect(lerDataBR('sem data', hoje)).toBeNull()
  })

  it('vencida = data < hoje: 01/09 sim; 20/11 e 15/12 não; no próprio dia ainda não venceu', () => {
    const v = (hoje: string) => datasFixas(PEND, new Date(hoje)).map((d) => d.vencida)
    expect(v('2026-11-04T12:00:00')).toEqual([true, false, false])
    expect(v('2026-11-20T23:59:00')).toEqual([true, false, false])
    expect(v('2026-11-21T00:01:00')).toEqual([true, true, false])
    expect(datasFixas(PEND, new Date('2026-11-04T12:00:00'))[0]).toMatchObject({ quando: '01/09/2026', projeto: 'demo-faturas' })
  })

  it('sem data legível, vale o «VENCIDA» escrito na célula', () => {
    const p = { ...PEND, secoes: [{ ...PEND.secoes[1], linhas: [['🔴 em breve — VENCIDA', 'x', 'garden'], ['em breve', 'y', '']] }] }
    expect(datasFixas(p).map((d) => [d.data, d.vencida, d.projeto])).toEqual([[null, true, 'garden'], [null, false, null]])
  })

  it('seção ausente, sem `linhas` (API antiga) ou API fora = nada, sem erro', () => {
    expect(destaquesDaSemana(null)).toEqual([])
    expect(datasFixas(undefined)).toEqual([])
    expect(destaquesDaSemana({ ...PEND, secoes: [] })).toEqual([])
    const semLinhas = PEND.secoes.map((s) => ({ ...s, linhas: undefined }))
    expect(datasFixas({ ...PEND, secoes: semLinhas })).toEqual([])
  })
})

describe('07.4 · Início', () => {
  it('cartão no topo com a «1 coisa» e as datas; vencida em vermelho, a futura não', () => {
    useAutopilotStore.setState({ pendencias: PEND })
    home()
    const card = screen.getByTestId('pendencia-de-cara')
    expect(within(card).getByRole('link', { name: /Se você só fizer 1 coisa esta semana/ }).getAttribute('href')).toBe('/pendencias')
    expect(within(card).getByTestId('destaques-semana').textContent).toContain('Responder a revisora')
    const datas = within(card).getByTestId('datas-inegociaveis').querySelectorAll('li')
    expect(datas).toHaveLength(3)
    expect(datas[0].getAttribute('data-vencida')).toBe('sim')
    expect(datas[0].getAttribute('style')).toContain('--parada')
    expect(datas[0].textContent).toContain('VENCIDA')
    expect(datas[1].getAttribute('data-vencida')).toBe('nao')
    expect(datas[1].getAttribute('style')).toBeNull()
    // demo-faturas não existe na fixture do hub: vira texto; demo-site existe: vira link
    expect(within(datas[0] as HTMLElement).queryByRole('link')).toBeNull()
    expect(within(datas[1] as HTMLElement).getByRole('link', { name: 'demo-site' }).getAttribute('href')).toBe('/p/demo-site')
    // vem antes de tudo: do título «Visão geral»
    const visao = screen.getByRole('heading', { name: 'Visão geral' })
    expect(card.compareDocumentPosition(visao) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('o tempo passa: com o relógio em 21/11 a data de 20/11 vira vencida', () => {
    vi.setSystemTime(new Date('2026-11-21T09:00:00'))
    useAutopilotStore.setState({ pendencias: PEND })
    home()
    const datas = screen.getByTestId('datas-inegociaveis').querySelectorAll('li')
    expect([...datas].map((li) => li.getAttribute('data-vencida'))).toEqual(['sim', 'sim', 'nao'])
  })

  it('só as datas (sem a seção «1 coisa»): o cartão fica só com as datas', () => {
    useAutopilotStore.setState({ pendencias: { ...PEND, secoes: [PEND.secoes[1]] } })
    home()
    expect(screen.getByTestId('pendencia-de-cara')).toBeTruthy()
    expect(screen.queryByTestId('destaques-semana')).toBeNull()
    expect(screen.getByTestId('datas-inegociaveis')).toBeTruthy()
  })

  it('seções ausentes, API fora ou arquivo com erro: o cartão some e o Início abre normal', () => {
    const casos: (ApPendencias | null)[] = [
      null,
      { ...PEND, secoes: [PEND.secoes[2]] },
      { arquivo: 'PENDENCIAS.md', mtime: null, secoes: [], erro: 'não li' },
    ]
    for (const p of casos) {
      useAutopilotStore.setState({ pendencias: p })
      const { unmount } = home()
      expect(screen.queryByTestId('pendencia-de-cara')).toBeNull()
      expect(screen.getByRole('heading', { name: 'Visão geral' })).toBeTruthy()
      unmount()
    }
  })

  it('Lembretes da memória: o cartão inteiro leva a /pendencias; o ↳ leva ao projeto', () => {
    useHubStore.setState({
      data: {
        ...fixture(),
        reminders: [
          { id: 'r1', text: 'Renovar o domínio', raw: '- Renovar o domínio', projectId: 'demo-site', date: '2026-11-20' },
          { id: 'r2', text: 'Sem projeto', raw: '- Sem projeto' },
        ],
      },
    })
    home()
    const cartao = screen.getByTestId('lembretes')
    const titulo = within(cartao).getByRole('link', { name: /Lembretes da memória/ })
    expect(titulo.getAttribute('href')).toBe('/pendencias')
    // o link do título cobre o cartão inteiro (::after absolute inset-0) e o cartão é o contexto (relative)
    expect(titulo.className).toContain('after:absolute')
    expect(titulo.className).toContain('after:inset-0')
    expect(cartao.className).toContain('relative')
    const seta = within(cartao).getByRole('link', { name: 'Abrir o projeto Garden Shop' })
    expect(seta.getAttribute('href')).toBe('/p/demo-site')
    expect(seta.className).toContain('z-10')
    expect(within(cartao).getAllByRole('link')).toHaveLength(2)
    fireEvent.click(titulo)
    expect(screen.getByText('tela de pendências')).toBeTruthy()
  })

  it('sem lembretes, sem cartão', () => {
    home()
    expect(screen.queryByTestId('lembretes')).toBeNull()
  })
})

// ---------------------------------------------------------------- 07.5

const h = (horas: number) => new Date(Date.now() - horas * HORA).toISOString()

function grupo(projeto: string, itens: ApItem[], extra: Partial<ApInboxGrupo> = {}): ApInboxGrupo {
  const seus = itens.filter((i) => !i.de_terceiro)
  const terc = itens.filter((i) => i.de_terceiro)
  return {
    projeto,
    tipo: 'fila',
    modo: 'autonomo',
    total: seus.length,
    terceiros: terc.length,
    etapas: [
      ...(seus.length ? [{ etapa: 'roteiro.aprovar', rotulo: 'Aprovar o outline', itens: seus }] : []),
      ...(terc.length ? [{ etapa: 'comunidade.gravacao', rotulo: 'Com a sócia', itens: terc, terceiro: true, quem: 'a sócia' }] : []),
    ],
    ...extra,
  }
}

function inboxDeTeste(): ApInbox {
  const alpha_ = item({ projeto: 'alpha', item: 'K.001', desde: h(80), gate: { instrucao: 'Escreva o título', botoes: [], links: [] }, links: [] })
  const maps1 = item({ projeto: 'beta', item: 'J.011', desde: h(5) })
  const maps2 = item({ projeto: 'beta', item: 'J.012', desde: h(30) })
  const gamma = item({
    projeto: 'gamma',
    item: 'H.009',
    desde: h(1),
    gate: { instrucao: 'Lapide o roteiro no Doc', botoes: ['escrita_final_ok'], links: [] },
    links: [],
  })
  const post = (n: number, horas: number) =>
    item({
      projeto: 'delta-comunidade',
      item: `A-P-000${n}`,
      tipo: 'post',
      ator: 'terceiro',
      dele: false,
      gate: null,
      links: [],
      de_terceiro: true,
      quem: 'a sócia',
      espera: 'a sócia gravar a enquete',
      desde: h(horas),
    })
  return {
    total: 4,
    terceiros: 2,
    gerado_em: h(0),
    grupos: [
      grupo('gamma', [gamma]),
      grupo('beta', [maps1, maps2]),
      grupo('alpha', [alpha_]),
      grupo('delta-comunidade', [post(1, 20), post(2, 52)]),
    ],
  }
}

describe('07.5 · o resumo de cada projeto', () => {
  it('cor por idade: verde < 1 dia, amarelo < 3 dias, vermelho ≥ 3 dias (nos limites)', () => {
    expect(corDaIdade(0)).toBe('verde')
    expect(corDaIdade(24 * HORA - 1)).toBe('verde')
    expect(corDaIdade(24 * HORA)).toBe('amarelo')
    expect(corDaIdade(72 * HORA - 1)).toBe('amarelo')
    expect(corDaIdade(72 * HORA)).toBe('vermelho')
    expect(corDaIdade(null)).toBe('sem')
  })

  it('o mais antigo e as contagens saem do grupo da API; «ninguém roda» não conta', () => {
    const ib = inboxDeTeste()
    const mapsR = resumirGrupo(ib.grupos[1])
    expect(mapsR).toMatchObject({ projeto: 'beta', esperando: 2, comTerceiros: 0, terceiros: [], cor: 'amarelo' })
    expect(mapsR.idadeMs).toBe(30 * HORA)
    const arq = resumirGrupo(ib.grupos[3])
    expect(arq).toMatchObject({ esperando: 0, comTerceiros: 2, terceiros: [{ quem: 'a sócia', n: 2 }], cor: 'amarelo' })
    expect(arq.idadeMs).toBe(52 * HORA)
    const velho = item({ item: 'X.1', desde: h(500), sem_dono: 'ninguém roda' })
    const g = grupo('alpha', [], { etapas: [{ etapa: '(ninguém roda)', rotulo: 'Ninguém roda', itens: [velho], sem_dono: true }] })
    expect(resumirGrupo(g).maisAntigo).toBeNull()
  })

  it('quadro: só projeto com coisa esperando, o mais antigo primeiro; a soma bate com o inbox', () => {
    const ib = inboxDeTeste()
    const q = quadro([...ib.grupos, grupo('vazio', [])])
    expect(q.map((r) => r.projeto)).toEqual(['alpha', 'delta-comunidade', 'beta', 'gamma'])
    expect(q.reduce((n, r) => n + r.esperando, 0)).toBe(ib.total)
    expect(q.reduce((n, r) => n + r.comTerceiros, 0)).toBe(ib.terceiros)
    expect(q.map((r) => r.cor)).toEqual(['vermelho', 'amarelo', 'amarelo', 'verde'])
  })
})

describe('07.5 · quadro no Início', () => {
  const comInbox = () => {
    useAutopilotStore.setState({ online: true, inbox: inboxDeTeste(), erro: null })
    return home()
  }

  it('1 bloco por projeto, na ordem do mais antigo, sem nenhuma linha da lista', () => {
    comInbox()
    const quadroEl = screen.getByTestId('quadro-inbox')
    const ids = within(quadroEl).getAllByRole('button').map((b) => b.getAttribute('data-testid'))
    expect(ids).toEqual(['bloco-alpha', 'bloco-delta-comunidade', 'bloco-beta', 'bloco-gamma'])
    expect(screen.queryByTestId('inbox-K.001')).toBeNull()
    expect(screen.queryByTestId('inbox-H.009')).toBeNull()
  })

  it('bloco: nome, nº esperando você, nº com a sócia, há quanto tempo e a cor da idade', () => {
    comInbox()
    expect(screen.getByTestId('bloco-esperando-beta').textContent).toContain('2')
    expect(screen.getByTestId('bloco-idade-beta').textContent).toContain('30 h')
    expect(screen.getByTestId('bloco-beta').getAttribute('data-idade')).toBe('amarelo')
    expect(screen.getByTestId('bloco-alpha').getAttribute('data-idade')).toBe('vermelho')
    expect(screen.getByTestId('bloco-idade-alpha').textContent).toContain('3 d')
    expect(screen.getByTestId('bloco-gamma').getAttribute('data-idade')).toBe('verde')
    expect(screen.getByTestId('bloco-idade-gamma').textContent).toContain('1 h')
    expect(screen.getByTestId('bloco-esperando-delta-comunidade').textContent).toContain('0')
    expect(screen.getByTestId('bloco-terceiros-delta-comunidade').textContent).toContain('2 com a sócia')
    expect(screen.queryByTestId('bloco-terceiros-beta')).toBeNull()
  })

  it('a soma dos blocos é o número do inbox', () => {
    comInbox()
    const soma = ['alpha', 'delta-comunidade', 'beta', 'gamma']
      .map((p) => Number(screen.getByTestId(`bloco-esperando-${p}`).textContent!.match(/\d+/)![0]))
      .reduce((a, b) => a + b, 0)
    expect(soma).toBe(inboxDeTeste().total)
    expect(screen.getByRole('heading', { name: /Esperando você/ }).textContent).toContain('4')
  })

  it('clique abre a lista do projeto (mesma LinhaInbox e botões) logo abaixo do bloco; 2º clique fecha', () => {
    comInbox()
    const bloco = screen.getByTestId('bloco-gamma')
    expect(bloco.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(bloco)
    expect(bloco.getAttribute('aria-expanded')).toBe('true')
    const lista = screen.getByTestId('lista-gamma')
    expect(bloco.nextElementSibling).toBe(lista)
    const linha = within(lista).getByTestId('inbox-H.009')
    expect(within(linha).getByRole('button', { name: 'Escrita final OK' })).toBeTruthy()
    expect(screen.queryByTestId('inbox-J.011')).toBeNull()
    fireEvent.click(bloco)
    expect(screen.queryByTestId('lista-gamma')).toBeNull()
    expect(bloco.getAttribute('aria-expanded')).toBe('false')
  })

  it('abrir outro bloco troca a lista; a lista de comunidade mostra «com a sócia»', () => {
    comInbox()
    fireEvent.click(screen.getByTestId('bloco-beta'))
    expect(screen.getByTestId('inbox-J.011')).toBeTruthy()
    expect(screen.getByTestId('inbox-J.012')).toBeTruthy()
    fireEvent.click(screen.getByTestId('bloco-delta-comunidade'))
    expect(screen.queryByTestId('inbox-J.011')).toBeNull()
    expect(screen.getByTestId('terceiro-A-P-0001').textContent).toContain('com a sócia')
  })

  it('«Ver tudo» abre a lista inteira como antes; clicar num bloco volta para só aquele', () => {
    comInbox()
    fireEvent.click(screen.getByTestId('ver-tudo'))
    expect(screen.getByTestId('lista-tudo')).toBeTruthy()
    for (const id of ['inbox-K.001', 'inbox-J.011', 'inbox-J.012', 'inbox-H.009', 'inbox-A-P-0001']) {
      expect(document.querySelector(`[data-testid="${id}"]`)).not.toBeNull()
    }
    expect(screen.getByTestId('ver-tudo').textContent).toBe('Recolher a lista')
    fireEvent.click(screen.getByTestId('bloco-alpha'))
    expect(screen.queryByTestId('lista-tudo')).toBeNull()
    expect(screen.getByTestId('inbox-K.001')).toBeTruthy()
    expect(screen.queryByTestId('inbox-H.009')).toBeNull()
  })

  it('celular: quadro em 2 colunas (grid-cols-2 na base)', () => {
    comInbox()
    expect(screen.getByTestId('quadro-inbox').className).toMatch(/(^|\s)grid-cols-2(\s|$)/)
  })

  it('inbox vazio: «Nada esperando», sem quadro e sem «Ver tudo»', () => {
    useAutopilotStore.setState({ online: true, inbox: { total: 0, gerado_em: h(0), grupos: [] }, erro: null })
    home()
    expect(screen.getByText(/Nada esperando você/)).toBeTruthy()
    expect(screen.queryByTestId('quadro-inbox')).toBeNull()
    expect(screen.queryByTestId('ver-tudo')).toBeNull()
  })
})

describe('07.2 (arremate) · pausado aparece uma vez no Início', () => {
  const zero = { total: 0, humano: 0, ia: 0, codigo: 0, terceiro: 0, parados: 0, fim: 0 }
  const base = { slug: null, inativo: null, erro: null, avisos: [], rodando: [], mais_antigo_dele: null, contagens: zero }
  const ESTADO = {
    versao: 1,
    gerado_em: h(0),
    daemon: { vivo: true, ultimo_tick: null, pausado: false },
    projetos: [
      { ...base, id: 'beta', tipo: 'fila', modo: 'autonomo', contagens: { ...zero, total: 1, humano: 1 } },
      { ...base, id: 'kappa', tipo: 'pausado', modo: 'pausado', nota: 'Pausado desde 11/10/2026.', doc_retomada: 'CANAL-KAPPA/RETOMADA.md' },
      { ...base, id: 'theta', tipo: 'fila', modo: 'pausado' },
    ],
  } as unknown as ApEstado

  it('nem linha nem card cinza no autopilot; a nota de retomada vai para o card da prateleira', () => {
    useAutopilotStore.setState({ online: true, estado: ESTADO, inbox: null })
    home()
    const tabela = screen.getByRole('table')
    expect(within(tabela).getByText('beta')).toBeTruthy()
    expect(within(tabela).queryByText('kappa')).toBeNull()
    expect(within(tabela).queryByText('theta')).toBeNull()
    expect(screen.queryByTestId('pausado-kappa')).toBeNull()
    const prat = screen.getByTestId('prateleira-pausados')
    expect(within(prat).getByTestId('card-proj-kappa')).toBeTruthy()
    expect(within(prat).getByTestId('retomada-proj-kappa').textContent).toBe(
      'Pausado desde 11/10/2026. · para retomar: CANAL-KAPPA/RETOMADA.md',
    )
  })

  it('casa o id do autopilot com o do hub por segmentos inteiros', () => {
    expect(casaPausado('proj-kappa', 'kappa')).toBe(true)
    expect(casaPausado('proj-sigma', 'sigma')).toBe(true)
    expect(casaPausado('proj-theta', 'theta')).toBe(true)
    expect(casaPausado('canal-wildlife', 'kappa')).toBe(false)
    expect(casaPausado('proj-lambda', 'kappa')).toBe(false)
  })
})

describe('07.7 (sobra) · mapa diz de quem é a etapa de terceiro', () => {
  const ALPHA = alpha as unknown as ApGrafo
  const comQuem = (): ApGrafo => {
    const g = structuredClone(ALPHA)
    const alvo = g.nos.find((n) => n.ator === 'terceiro') ?? g.nos.find((n) => !n.fim && n.ator !== 'humano')!
    alvo.ator = 'terceiro'
    alvo.quem = 'a sócia'
    alvo.dono = 'person_b' // o PC manda o dono da etapa (08.5)
    return g
  }

  it('quemFaz: «terceiro — a sócia»; sem quem, só o ator', () => {
    expect(quemFaz('terceiro', 'a sócia')).toBe('terceiro — a sócia')
    expect(quemFaz('humano', null)).toBe('você')
    expect(quemFaz(null)).toBe('fim')
  })

  it('SVG: a dica do nó e o rótulo para leitor de tela trazem «quem faz: terceiro — a sócia»', () => {
    const g = comQuem()
    const alvo = g.nos.find((n) => n.quem)!
    const { container } = render(
      <MemoryRouter>
        <LoopMap grafo={g} />
      </MemoryRouter>,
    )
    const no = container.querySelector(`[data-no="${alvo.id}"]`)!
    expect(no.querySelector('title')!.textContent).toContain('quem faz: terceiro — a sócia')
    expect(no.getAttribute('aria-label')).toContain('terceiro — a sócia')
    const outro = g.nos.find((n) => !n.quem && n.ator === 'humano')!
    expect(container.querySelector(`[data-no="${outro.id}"] title`)!.textContent).toContain('quem faz: você')
  })

  it('coluna do celular: mostra o ator e o «quem»', () => {
    const g = comQuem()
    const alvo = g.nos.find((n) => n.quem)!
    const { container } = render(
      <MemoryRouter>
        <LoopMapColuna grafo={g} />
      </MemoryRouter>,
    )
    const no = container.querySelector(`[data-no="${alvo.id}"]`)!
    expect(no.textContent).toContain('— a sócia')
    expect(no.textContent).toContain('Sam') // 08.5: o dono por extenso
    expect(no.querySelector('button')!.getAttribute('aria-label')).toContain('terceiro — a sócia')
  })
})

describe('07.3 (Início) · «Próximas ações» com o «ainda vale?»', () => {
  const comTasks = (...due: [string, string][]) => {
    const d = fixture()
    useHubStore.setState({
      data: {
        ...d,
        projects: d.projects.map((p) =>
          p.id === 'demo-fin'
            ? { ...p, tasks: due.map(([id, venc]) => ({ id, title: `tarefa ${id}`, status: 'todo' as const, projectId: 'demo-fin', projectName: 'DEMO-FIN', due: venc })) }
            : p,
        ),
      },
      apiAvailable: false,
    })
  }

  it('vencida há 141 dias: rótulo e os dois botões (desligados sem servidor de escrita), fora do link', () => {
    comTasks(['velha', '2026-06-16'])
    home()
    const caixa = screen.getByTestId('vencida-velha')
    expect(within(caixa).getByTestId('vencida-rotulo').textContent).toBe('venceu há 141 dias — ainda vale?')
    const feito = within(caixa).getByRole('button', { name: 'feito' }) as HTMLButtonElement
    const nao = within(caixa).getByRole('button', { name: 'não precisa mais' }) as HTMLButtonElement
    expect(feito.disabled).toBe(true)
    expect(nao.disabled).toBe(true)
    expect(caixa.closest('a')).toBeNull()
    expect(caixa.textContent).toContain('somente leitura')
  })

  it('vencida há 10 dias: aparece em «Próximas ações» mas sem botões', () => {
    comTasks(['recente', '2026-10-25'])
    home()
    expect(screen.getByText('tarefa recente')).toBeTruthy()
    expect(screen.queryByTestId('vencida-recente')).toBeNull()
  })
})
