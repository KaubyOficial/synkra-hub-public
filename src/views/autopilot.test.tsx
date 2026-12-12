import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { parse } from 'yaml'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { InboxBlock, ordenarGrupos } from '../components/autopilot/Inbox.tsx'
import { Botoes } from '../components/autopilot/Botoes.tsx'
import { ROTULO_BOTAO, desde } from '../lib/autopilot.ts'
import ItemView from './ItemView.tsx'
import AgentesView from './AgentesView.tsx'
import { AGENTES, BOTOES, INBOX, detalhe, fetchFalso, item } from '../test/autopilotFixtures.ts'

/** 07.5: a lista só abre ao clicar — estes testes olham a lista inteira («Ver tudo»). */
const verTudo = () => fireEvent.click(screen.getByTestId('ver-tudo'))

function semSSE() {
  useAutopilotStore.setState({ ligarSSE: () => () => undefined })
}

beforeEach(() => {
  semSSE()
  useAutopilotStore.setState({
    online: true,
    precisaSenha: false,
    inbox: INBOX,
    botoes: BOTOES,
    health: {
      ok: true,
      versao: 't',
      token: false,
      autenticado: true,
      daemon: { vivo: true, ultimo_tick: null, pausado: false, tick_segundos: 60 },
    },
    erro: null,
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Início — Esperando você', () => {
  it('agrupa por projeto: o com parada primeiro, depois o mais antigo', () => {
    const ordem = ordenarGrupos(INBOX.grupos).map((g) => g.projeto)
    expect(ordem).toEqual(['beta', 'alpha', 'gamma'])
    render(
      <MemoryRouter>
        <InboxBlock />
      </MemoryRouter>,
    )
    verTudo()
    expect(screen.getByRole('heading', { name: /Esperando você/ })).toHaveTextContent('4')
    const secao = screen.getByRole('region', { name: 'Esperando você' })
    const projetos = within(secao).getAllByRole('link', { name: /^(alpha|beta|gamma)$/ }).map((a) => a.textContent)
    expect(projetos).toEqual(['beta', 'alpha', 'gamma'])
  })

  it('parada em vermelho com o erro expandível e o botão Relançar', () => {
    render(
      <MemoryRouter>
        <InboxBlock />
      </MemoryRouter>,
    )
    verTudo()
    const linha = screen.getByTestId('inbox-J.004')
    expect(within(linha).getAllByText(/terminou sem avançar/).length).toBeGreaterThan(0)   // resumo + detalhe
    expect(within(linha).getByRole('button', { name: 'Relançar' })).toBeInTheDocument()
  })

  it('"falta título" é linha do canal com o link da planilha (sem botão)', () => {
    render(
      <MemoryRouter>
        <InboxBlock />
      </MemoryRouter>,
    )
    verTudo()
    const linha = screen.getByTestId('inbox-K.proximo')
    const link = within(linha).getByRole('link', { name: /planilha/ })
    expect(link).toHaveAttribute('href', '/autopilot/abrir/alpha/K.proximo/planilha')
    expect(within(linha).queryByRole('button')).toBeNull()
    expect(desde(INBOX.grupos[0].etapas[0].itens[0].desde).velho).toBe(true)     // > 48 h = vermelho
  })

  it('projeto em observar mostra o modo', () => {
    render(
      <MemoryRouter>
        <InboxBlock />
      </MemoryRouter>,
    )
    verTudo()
    expect(screen.getByText('(observar)')).toBeInTheDocument()
  })
})

describe('Botões por gate — 1 caso por gate do registro real (loops/*.yaml)', () => {
  const raiz = resolve(__dirname, '../../loops')
  const gates: { id: string; botoes: string[] }[] = []
  for (const arq of ['artigos.yaml', 'tarefas.yaml']) {
    const y = parse(readFileSync(resolve(raiz, arq), 'utf-8')) as {
      etapas: { id: string; gate?: { botoes?: string[] } }[]
      sub_loops?: Record<string, { etapas: { id: string; gate?: { botoes?: string[] } }[] }>
    }
    const todas = [...y.etapas, ...Object.values(y.sub_loops ?? {}).flatMap((s) => s.etapas)]
    for (const e of todas) if (e.gate) gates.push({ id: e.id, botoes: e.gate.botoes ?? [] })
  }

  it('o registro tem os gates conhecidos', () => {
    expect(gates.map((g) => g.id)).toEqual(
      expect.arrayContaining(['revisao', 'fazer']),
    )
  })

  for (const g of gates) {
    it(`${g.id}: ${g.botoes.length ? g.botoes.join(', ') : 'sem botão'}`, () => {
      render(<Botoes item={item({ etapa: g.id, gate: { instrucao: 'x', botoes: g.botoes, links: [] } })} />)
      const nomes = screen.queryAllByRole('button').map((b) => b.getAttribute('title'))
      expect(nomes).toEqual(g.botoes)
      for (const b of g.botoes) expect(ROTULO_BOTAO[b]).toBeTruthy()
    })
  }

  it('botão pesado pede confirmação antes de enviar', async () => {
    const { fn, chamadas } = fetchFalso({ '/autopilot/acoes/lancar_montagem': { ok: true, mensagem: '✅ lancar_montagem' } })
    vi.stubGlobal('fetch', fn)
    render(<Botoes item={item({ etapa: 'montagem.lancar', gate: { instrucao: 'x', botoes: ['lancar_montagem'], links: [] } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Lançar a montagem' }))
    expect(chamadas).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /Confirmar/ }))
    await waitFor(() => expect(chamadas).toHaveLength(1))
  })

  it('campo pedido abre formulário e manda o texto + escopo', async () => {
    const { fn, chamadas } = fetchFalso({ '/autopilot/acoes/decisao': { ok: true, mensagem: '✅ decisao' } })
    vi.stubGlobal('fetch', fn)
    render(<Botoes item={item({ gate: { instrucao: 'x', botoes: ['decisao'], links: [] } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Decisão' }))
    fireEvent.change(screen.getByLabelText('Sua resposta'), { target: { value: 'sem CTA neste vídeo' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar: Decisão/ }))
    await waitFor(() => expect(chamadas).toHaveLength(1))
    expect(JSON.parse(String(chamadas[0].init?.body))).toEqual({
      projeto: 'beta',
      item: 'J.011',
      fala: 'sem CTA neste vídeo',
      escopo: 'video',
    })
    expect(await screen.findByRole('status')).toHaveTextContent('Pronto: decisão guardada')   // 06.1 R3-8
  })
})

describe('Tela do item', () => {
  it('mostra o outline inline e aprova pelo botão', async () => {
    const { fn, chamadas } = fetchFalso({
      '/autopilot/itens/beta/J.011/arquivo/outline': '# OUTLINE J.011\n| # | Bloco |\n|---|---|\n| 1 | COLD OPEN |',
      '/autopilot/itens/beta/J.011/arquivo/revisao': '## Espinha\n- promessa',
      '/autopilot/itens/beta/J.011': detalhe(),
      '/autopilot/projetos/beta/itens': { projeto: 'beta', modo: 'autonomo', itens: [], contagem: {} },
      '/autopilot/acoes/aprovar_outline': { ok: true, mensagem: '✅ aprovar_outline beta J.011' },
    })
    vi.stubGlobal('fetch', fn)
    render(
      <MemoryRouter initialEntries={['/a/beta/J.011']}>
        <Routes>
          <Route path="/a/:projeto/:item" element={<ItemView />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('COLD OPEN')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'J.011' })).toBeInTheDocument()
    expect(screen.getByText('J.L12: — → Pesquisa')).toBeInTheDocument()   // histórico do título antigo, com o rótulo (06.1 R3-12)
    expect(screen.getByText(/≈ US\$ 16.41/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar outline' }))
    await waitFor(() => expect(chamadas.some((c) => c.url === '/autopilot/acoes/aprovar_outline')).toBe(true))
  })

  it('alerta da Omega: o relatório abre inline e o «Vi» fecha', async () => {
    const alerta = item({
      projeto: 'omega',
      item: 'revisao-2026-11-16',
      tipo: 'alerta',
      etapa: 'alerta.lapidacao',
      rotulo: 'Ler a lapidação semanal',
      gate: { instrucao: 'Leia a lapidação da semana. Depois marque «vi»', botoes: ['alerta_visto'], links: [] },
      detalhe: { titulo: 'lapidação 2026-11-16' },
    })
    const ver = '/autopilot/itens/omega/revisao-2026-11-16/arquivo/relatorio'
    const { fn, chamadas } = fetchFalso({
      [ver]: '# Lapidação — 2026-11-16\n\n## Decisão 1\n- ajuste **proposto**',
      '/autopilot/itens/omega/revisao-2026-11-16': {
        ...detalhe(alerta),
        historico: [],
        jobs: [],
        arquivos: [{ nome: 'relatorio', rotulo: 'Relatório do cron', tipo: 'arquivo', caminho: 'C:/x/lapidacao.md', ver }],
        etapas: [{ id: 'alerta.lapidacao', rotulo: 'Ler a lapidação semanal', ator: 'humano' }],
      },
      '/autopilot/projetos/omega/itens': { projeto: 'omega', modo: 'observar', itens: [], contagem: {} },
      '/autopilot/acoes/alerta_visto': { ok: true, mensagem: '✅ alerta_visto omega revisao-2026-11-16 (marca visto)' },
    })
    vi.stubGlobal('fetch', fn)
    render(
      <MemoryRouter initialEntries={['/a/omega/revisao-2026-11-16']}>
        <Routes>
          <Route path="/a/:projeto/:item" element={<ItemView />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('heading', { name: 'Relatório' })).toBeInTheDocument()
    expect(await screen.findByText('Decisão 1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Vi' }))
    await waitFor(() => expect(chamadas.some((c) => c.url === '/autopilot/acoes/alerta_visto')).toBe(true))
  })

  it('com job vivo: sem botões, diz que a máquina trabalha', async () => {
    const vivo = item({ dele: false, detalhe: { titulo: 'x', job: { id: 9, acao: 'roteiro_retomar', tipo: 'ia' } } })
    const { fn } = fetchFalso({
      '/autopilot/itens/beta/J.011/log/': { texto: '', proximo: 0, tamanho: 0, vivo: true },
      '/autopilot/itens/beta/J.011': { ...detalhe(vivo), arquivos: [] },
      '/autopilot/projetos/beta/itens': { projeto: 'beta', modo: 'autonomo', itens: [], contagem: {} },
    })
    vi.stubGlobal('fetch', fn)
    render(
      <MemoryRouter initialEntries={['/a/beta/J.011']}>
        <Routes>
          <Route path="/a/:projeto/:item" element={<ItemView />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText(/A máquina ainda trabalha/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Aprovar outline' })).toBeNull()
  })
})

describe('Agentes', () => {
  it('um card por agente, estado e "sem uso ainda"', async () => {
    const { fn } = fetchFalso({ '/autopilot/agentes': { agentes: AGENTES } })
    vi.stubGlobal('fetch', fn)
    render(
      <MemoryRouter>
        <AgentesView />
      </MemoryRouter>,
    )
    expect(await screen.findByTestId('agente-estado-agente-0')).toHaveTextContent('rodando em')
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(10)
    expect(screen.getByTestId('agente-estado-agente-1')).toHaveTextContent('em parada')
    expect(screen.getAllByText('sem uso ainda')).toHaveLength(6)
    fireEvent.change(screen.getByLabelText('Filtrar por projeto'), { target: { value: 'alpha' } })
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(5)
  })
})
