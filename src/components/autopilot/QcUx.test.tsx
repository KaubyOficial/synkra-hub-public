/** Story 06.1 — revisão hostil, lente UX do gate (R3): cada teste nasceu de um achado do RELATORIO-QC §1. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { Botoes } from './Botoes.tsx'
import { InboxBlock } from './Inbox.tsx'
import { CopiarCaminho } from './Pecas.tsx'
import ItemView from '../../views/ItemView.tsx'
import type { ApEstado, ApInbox, ApItem } from '../../lib/autopilot.ts'
import { BOTOES, detalhe, fetchFalso, item } from '../../test/autopilotFixtures.ts'

/** 07.5: a lista só abre ao clicar — estes testes olham a lista inteira («Ver tudo»). */
const verTudo = () => fireEvent.click(screen.getByTestId('ver-tudo'))

function estadoCom(modo: 'autonomo' | 'observar'): ApEstado {
  return {
    versao: 1,
    gerado_em: new Date().toISOString(),
    daemon: { vivo: true, ultimo_tick: null, pausado: false },
    projetos: [
      {
        id: 'beta', tipo: 'fila', slug: 'beta', modo, inativo: null, erro: null, avisos: [],
        contagens: { total: 1, humano: 1, ia: 0, codigo: 0, terceiro: 0, parados: 0, fim: 0 }, rodando: [],
        mais_antigo_dele: null,
      },
    ],
  }
}

function inboxCom(it: ApItem, extra: Partial<ApInbox['grupos'][number]> = {}): ApInbox {
  return {
    total: 1,
    gerado_em: new Date().toISOString(),
    grupos: [{ projeto: it.projeto, tipo: 'fila', modo: 'autonomo', total: 1, etapas: [
      { etapa: it.etapa, rotulo: it.rotulo, itens: [it] }], ...extra }],
  }
}

beforeEach(() => {
  useAutopilotStore.setState({
    ligarSSE: () => () => undefined,
    online: true,
    precisaSenha: false,
    botoes: {
      ...BOTOES,
      descartar_short: { campos: [], escopo: false, pesado: true, perigoso: true, depois: null },
    },
    estado: estadoCom('autonomo'),
    health: {
      ok: true, versao: 't', token: false, autenticado: true,
      daemon: { vivo: true, ultimo_tick: null, pausado: false, tick_segundos: 60 },
    },
    erro: null,
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const noRouter = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>)

describe('R3-1 · canal em «só observar» não promete o daemon', () => {
  it('o pedido diz que nada roda até ligar', async () => {
    useAutopilotStore.setState({ estado: estadoCom('observar') })
    const { fn } = fetchFalso({ '/autopilot/acoes/ajustes': { ok: true, depois_pedido: 5, mensagem: '✅ ajustes' } })
    vi.stubGlobal('fetch', fn)
    noRouter(<Botoes item={item({ gate: { instrucao: 'x', botoes: ['ajustes'], links: [] } })} />)
    fireEvent.click(screen.getByRole('button', { name: /Responder/ }))
    fireEvent.change(screen.getByLabelText('Sua resposta'), { target: { value: 'corta o bloco 3' } })
    fireEvent.click(screen.getByRole('button', { name: /Enviar/ }))
    const st = await screen.findByRole('status')
    expect(st).toHaveTextContent('só observar')
    expect(st).not.toHaveTextContent('pega em até')
  })

  it('itens que ninguém roda ficam à parte, recolhidos', () => {
    const parado = item({ item: 'J.013', etapa: 'roteiro.outline', rotulo: 'Outline + revisão', ator: 'ia', dele: false,
      gate: null, sem_dono: 'ninguém roda: o projeto está em «só observar»' })
    const ib = inboxCom(item())
    ib.grupos[0].etapas.push({ etapa: '(ninguém roda)', rotulo: 'Ninguém roda', itens: [parado], sem_dono: true })
    ib.sem_dono = 1
    useAutopilotStore.setState({ inbox: ib })
    noRouter(<InboxBlock />)
    verTudo()
    expect(screen.getByText('Ninguém roda (1)')).toBeInTheDocument()
    expect(screen.getByTestId('sem-dono-J.013')).toHaveTextContent('só observar')
    expect(screen.getByRole('heading', { name: /Esperando você/ })).toHaveTextContent('1 que ninguém roda')
  })
})

describe('R3-2 · parada diz o que fazer', () => {
  it('montagem parada: erro + o que fazer + instrução do gate', () => {
    const it_ = item({ item: 'J.004', etapa: 'montagem.parada', rotulo: 'Montagem parada',
      gate: { instrucao: 'Conserte a parada no painel do painel de edição', botoes: [], links: ['painel_projeto'] },
      links: ['painel_projeto'], links_abriveis: ['painel_projeto'],
      parada: { origem: 'painel', erro: 'gate de `audio`: E1' },
      o_que_fazer: 'Abra o painel do painel de edição neste vídeo e use «Consertar a parada»' })
    useAutopilotStore.setState({ inbox: inboxCom(it_) })
    noRouter(<InboxBlock />)
    verTudo()
    const linha = screen.getByTestId('inbox-J.004')
    expect(within(linha).getByTestId('o-que-fazer-J.004')).toHaveTextContent('Consertar a parada')
    expect(within(linha).getByText(/Conserte a parada no painel/)).toBeInTheDocument()
    expect(within(linha).getByRole('link', { name: /painel do projeto/ })).toBeInTheDocument()
  })
})

describe('R3-4 · só vira link o que abre', () => {
  it('arquivo do PC vira «ver na página do item»', () => {
    const it_ = item({ item: 'J.020', etapa: 'roteiro.verdade', rotulo: 'Conferência de verdade: decidir',
      gate: { instrucao: 'A 2ª conferência ainda achou 3 erro(s)', botoes: [], links: ['faktencheck', 'planilha'] },
      links: ['faktencheck', 'planilha'], links_abriveis: ['planilha'] })
    useAutopilotStore.setState({ inbox: inboxCom(it_) })
    noRouter(<InboxBlock />)
    verTudo()
    const linha = screen.getByTestId('inbox-J.020')
    expect(within(linha).getByRole('link', { name: /ver conferência na página do item/ })).toHaveAttribute('href', '/a/beta/J.020')
    expect(within(linha).queryByRole('link', { name: '🔗 conferência' })).toBeNull()
  })
})

describe('R3-5 · o que não se desfaz pede confirmação e não é o principal', () => {
  it('descartar: 1 toque não envia', async () => {
    const { fn, chamadas } = fetchFalso({ '/autopilot/acoes/descartar_short': { ok: true, mensagem: '✅' } })
    vi.stubGlobal('fetch', fn)
    noRouter(<Botoes item={item({ item: 'J.007-S2', tipo: 'short', gate: { instrucao: 'x', botoes: ['descartar_short'], links: [] } })} />)
    const b = screen.getByRole('button', { name: 'Descartar este short' })
    expect(b.className).not.toContain('bg-accent')
    fireEvent.click(b)
    expect(chamadas).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /Confirmar: Descartar/ }))
    await waitFor(() => expect(chamadas).toHaveLength(1))
  })

  it('no inbox, aprovar o outline vira «Ler o outline e aprovar →»', () => {
    noRouter(<Botoes compacto item={item()} />)
    expect(screen.getByRole('link', { name: /Ler o outline e aprovar/ })).toHaveAttribute('href', '/a/beta/J.011')
    expect(screen.queryByRole('button', { name: 'Aprovar outline' })).toBeNull()
  })
})

describe('R3-6 · pedido na fila', () => {
  it('esconde os botões e diz o motivo', () => {
    noRouter(<Botoes item={item({ pedido_aberto: { id: 4, acao: 'roteiro_responder', motivo: 'aguardando vaga de IA (1/1 ocupada)' } })} />)
    expect(screen.getByTestId('pedido-J.011')).toHaveTextContent('aguardando vaga de IA')
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('R3-7 · sem sessão do autopilot, sem botão de responder', () => {
  it('filtra «Responder» e diz onde responder', () => {
    noRouter(<Botoes item={item({ gate: { instrucao: 'x', botoes: ['ajustes'], links: [] }, botoes_sem_sessao: ['ajustes'] })} />)
    expect(screen.queryByRole('button', { name: /Responder/ })).toBeNull()
    expect(screen.getByTestId('sem-sessao-J.011')).toHaveTextContent('sua sessão do Claude Code')
  })
})

describe('R3-8 · recusa mostra o motivo', () => {
  it('a frase dele + o que o sistema disse', async () => {
    const fn = async () =>
      new Response(JSON.stringify({ ok: false, erro: 'O sistema do canal recusou o pedido — nada foi pedido ao autopilot. Motivo: falta --aceitar-problemas',
        saida: 'linha 1\nfalta --aceitar-problemas' }), { status: 409 })
    vi.stubGlobal('fetch', fn)
    noRouter(<Botoes item={item({ gate: { instrucao: 'x', botoes: ['escrita_final_ok'], links: [] } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Escrita final OK' }))
    const st = await screen.findByRole('status')
    expect(st).toHaveTextContent('falta --aceitar-problemas')
    expect(st).toHaveTextContent('o que o sistema disse')
  })
})

describe('R3-10 · post da comunidade diz qual é', () => {
  it('linha, tipo e o começo do texto em PT', () => {
    const post = item({ projeto: 'beta-comunidade', item: 'J-P-0004', tipo: 'post', etapa: 'comunidade.gate',
      rotulo: 'SIM / NÃO no post', detalhe: { linha: 12, tipo_post: 'enquete', previa_pt: 'Qual rio é o mais longo?' },
      gate: { instrucao: 'Escreva SIM ou NÃO na col J (DECISÃO) da linha 12 da aba COMUNIDADE', botoes: [], links: [] } })
    useAutopilotStore.setState({ inbox: inboxCom(post) })
    noRouter(<InboxBlock />)
    verTudo()
    expect(screen.getByTestId('inbox-J-P-0004')).toHaveTextContent('linha 12 · enquete · «Qual rio é o mais longo?»')
  })
})

describe('R2-02 · sonda caída', () => {
  it('o grupo mostra o erro e a hora da última leitura; o topo avisa', () => {
    const ib = inboxCom(item(), { erro: 'invalid_grant', dados_de: new Date(Date.now() - 3600_000).toISOString() })
    ib.com_erro = ['beta']
    useAutopilotStore.setState({ inbox: ib })
    noRouter(<InboxBlock />)
    verTudo()
    expect(screen.getByRole('alert')).toHaveTextContent('A leitura falhou em beta')
    expect(screen.getByTestId('erro-beta')).toHaveTextContent('última leitura boa')
    expect(screen.queryByText(/Nada esperando/)).toBeNull()
  })
})

describe('R3-12 · linha do tempo do ramo', () => {
  it('a página do short mostra as etapas do short, com rótulo', async () => {
    const sh = item({ item: 'J.004-S1', tipo: 'short', etapa: 'short.ok', rotulo: 'Short: dar o OK', sub_loop: 'short',
      gate: { instrucao: 'Leia o roteiro do short S1', botoes: ['ok_short', 'descartar_short'], links: [] } })
    const { fn } = fetchFalso({
      '/autopilot/itens/beta/J.004-S1': {
        ...detalhe(sh), arquivos: [], jobs: [],
        historico: [{ de: 'short.roteiro', para: 'short.ok', quando: new Date().toISOString(), por: 'sonda' }],
        etapas: [
          { id: 'roteiro.aprovar', rotulo: 'Aprovar o outline', ator: 'humano', ramo: '' },
          { id: 'short.roteiro', rotulo: 'Short: roteiro (na montagem)', ator: 'ia', ramo: 'short' },
          { id: 'short.ok', rotulo: 'Short: dar o OK', ator: 'humano', ramo: 'short' },
        ],
      },
    })
    vi.stubGlobal('fetch', fn)
    render(
      <MemoryRouter initialEntries={['/a/beta/J.004-S1']}>
        <Routes>
          <Route path="/a/:projeto/:item" element={<ItemView />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Short: roteiro (na montagem) → Short: dar o OK')).toBeInTheDocument()
    const linha = screen.getByRole('heading', { name: 'Linha do tempo' }).parentElement as HTMLElement
    expect(within(linha).queryByText('Aprovar o outline')).toBeNull()
    expect(within(linha).getAllByText('Short: dar o OK').length).toBeGreaterThan(0)
  })
})

describe('Também vi · copiar caminho pela rede', () => {
  it('sem clipboard, mostra o caminho para copiar à mão', () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined })
    Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true })
    render(<CopiarCaminho caminho="C:\x\outline.md" />)
    fireEvent.click(screen.getByRole('button', { name: 'copiar caminho' }))
    expect(screen.getByText(/não deu para copiar daqui/)).toBeInTheDocument()
  })
})
