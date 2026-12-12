import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Esta suíte roda o app COMO SE o build fosse `VITE_MODO=nuvem`.
vi.mock('../lib/modo.ts', () => ({ MODO_NUVEM: true }))

import { Leitor } from '../lib/nuvem/leitor.ts'
import { useComandosStore } from '../lib/nuvem/comandos.ts'
import { chaveLinha, enderecoSeguro, useLinksStore, urlDoLinkDoHub } from '../lib/nuvem/links.ts'
import { definirCliente, definirPessoa } from '../lib/nuvem/sessao.ts'
import { ErroNuvem, type LinhaLink } from '../lib/nuvem/tipos.ts'
import { criarClienteFalso, type ClienteFalso } from '../dev/clienteFalso.ts'
import { PESSOA_B, PESSOA_A, SENHA_EXEMPLO, dadosExemplo } from '../dev/dadosExemplo.ts'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { useNuvemStore } from '../store/useNuvemStore.ts'
import { AbrirLink } from '../components/nuvem/AbrirLink.tsx'
import { LinkRow } from '../components/LinkRow.tsx'
import { CommandPalette } from '../components/CommandPalette.tsx'
import LinksView from '../views/LinksView.tsx'
import { ligarGanchos } from './ligarGanchos.ts'
import type { HubLink } from '../lib/types.ts'

ligarGanchos()

const DOC = 'https://docs.google.com/document/d/EXEMPLO-DOC-FALSO/edit'
const PLANILHA = 'https://docs.google.com/spreadsheets/d/EXEMPLO-PLANILHA-FALSA/edit#gid=3'
const REPO = 'https://github.com/exemplo/projeto-x'

let c: ClienteFalso

const linha = (projeto: string, item: string, nome: string, url: string, rotulo: string | null = null): LinhaLink => ({ projeto, item, nome, url, rotulo })

function preparar(links: LinhaLink[] = [], opts: { pcDesligado?: boolean } = {}) {
  c = criarClienteFalso({
    pessoas: [PESSOA_B, PESSOA_A],
    contas: [{ email: 'person_b@exemplo.com', senha: SENHA_EXEMPLO, userId: PESSOA_B.id }],
    sessao: { userId: PESSOA_B.id, email: 'x@exemplo.com' },
    links,
  })
  for (const [k, v] of Object.entries(dadosExemplo())) c.subir(k, v)
  // o PC pode estar desligado há horas: o batimento velho NÃO atrapalha nenhum link
  c.baterCoracao(new Date(Date.now() - (opts.pcDesligado ? 6 * 3_600_000 : 0)).toISOString())
  definirCliente(c, new Leitor(c))
  definirPessoa(PESSOA_B)
  useNuvemStore.setState({ status: 'ok', pessoa: PESSOA_B, pessoas: [PESSOA_B, PESSOA_A], aviso: null, conexao: true })
}

beforeEach(() => {
  useHubStore.getState().reiniciar()
  useComandosStore.getState().limpar()
  useLinksStore.getState().limpar()
  useNuvemStore.getState().zerarInicio()
  useAutopilotStore.setState({ ligarSSE: () => () => undefined })
})
afterEach(() => {
  cleanup()
  definirCliente(null, null)
  definirPessoa(null)
})

const linkDoHub = (over: Partial<HubLink> = {}): HubLink => ({
  id: 'x:link:0',
  label: 'Repo X',
  url: '',
  type: 'repo',
  projectId: 'x',
  projectName: 'Projeto X',
  ...over,
})

describe('link de ITEM abre direto da tabela `links`, com o PC desligado', () => {
  it('vira um link comum (nova aba, rel seguro) e nenhum pedido ao PC é criado', async () => {
    preparar([linha('gamma', 'H.009', 'doc_roteiro', DOC)], { pcDesligado: true })
    render(<AbrirLink projeto="gamma" item="H.009" nome="doc_roteiro" rotulo="Doc do roteiro" />)
    const a = await screen.findByRole('link', { name: /Doc do roteiro/ })
    expect(a).toHaveAttribute('href', DOC)
    expect(a).toHaveAttribute('target', '_blank')
    expect(a).toHaveAttribute('rel', 'noopener noreferrer')
    expect(c.banco.comandos).toHaveLength(0)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a planilha com linha na tabela também abre (decisão de projeto)', async () => {
    preparar([linha('beta', 'J.011', 'planilha', PLANILHA)], { pcDesligado: true })
    render(<AbrirLink projeto="beta" item="J.011" nome="planilha" rotulo="Planilha" planilha />)
    const a = await screen.findByRole('link', { name: /Planilha/ })
    expect(a).toHaveAttribute('href', PLANILHA)
    expect(c.banco.comandos).toHaveLength(0)
  })

  it('rótulo «abrir ↗» (página do item) não repete a seta', async () => {
    preparar([linha('beta', 'J.011', 'doc_roteiro', DOC)])
    render(<AbrirLink projeto="beta" item="J.011" nome="doc_roteiro" rotulo="abrir ↗" />)
    expect((await screen.findByRole('link')).textContent).toBe('🔗 abrir ↗')
  })

  it('sem linha na tabela: o clique cai no pedido `abrir_link` (o PC responde), como antes', async () => {
    preparar([linha('beta', 'J.011', 'planilha', PLANILHA)]) // o projeto tem linhas, mas não a do doc_roteiro
    render(<AbrirLink projeto="beta" item="J.011" nome="doc_roteiro" rotulo="Doc do roteiro" />)
    fireEvent.click(await screen.findByRole('button', { name: /Doc do roteiro/ }))
    await waitFor(() => expect(c.banco.comandos).toHaveLength(1))
    expect(c.banco.comandos[0]).toMatchObject({ tipo: 'abrir_link', nome: 'doc_roteiro', projeto: 'beta', item: 'J.011' })
    expect(await screen.findByText(/na fila/)).toBeInTheDocument()
  })

  it('planilha sem linha: diz que o link ainda não foi enviado, sem botão e sem pedido (o `abrir_link` a recusaria)', async () => {
    preparar([])
    render(<AbrirLink projeto="beta" item="J.012" nome="planilha" rotulo="Planilha" planilha />)
    expect(await screen.findByText(/ainda não foi enviado/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(c.banco.comandos).toHaveLength(0)
    expect(screen.queryByText(/só no PC/)).toBeNull()
  })

  it('a leitura com erro cai no pedido ao PC (não deixa o botão morto) e tenta de novo depois', async () => {
    preparar([linha('beta', 'J.011', 'doc_roteiro', DOC)])
    c.falharProxima('lerLinks', new ErroNuvem('rede', 'Sem conexão com a internet. Tente de novo em instantes.', false))
    render(<AbrirLink projeto="beta" item="J.011" nome="doc_roteiro" rotulo="Doc do roteiro" />)
    expect(await screen.findByRole('button', { name: /Doc do roteiro/ })).toBeInTheDocument()
    expect(useLinksStore.getState().escopos[Object.keys(useLinksStore.getState().escopos)[0]].estado).toBe('erro')
  })

  it('linha com endereço que não é https (javascript:, http:, texto, vazio) nunca vira link', async () => {
    for (const ruim of ['javascript:alert(1)', 'http://docs.google.com/document/d/x', 'file:///C:/Users/x/a.md', 'qualquer texto', '', '   ']) {
      cleanup()
      useLinksStore.getState().limpar()
      preparar([linha('beta', 'J.011', 'doc_roteiro', ruim)])
      render(<AbrirLink projeto="beta" item="J.011" nome="doc_roteiro" rotulo="Doc do roteiro" />)
      await screen.findByRole('button', { name: /Doc do roteiro/ }) // sem endereço válido: segue como «sem linha»
      expect(screen.queryByRole('link'), ruim).toBeNull()
    }
    expect(enderecoSeguro('javascript:alert(1)')).toBeNull()
    expect(enderecoSeguro('http://x.com')).toBeNull()
    expect(enderecoSeguro('')).toBeNull()
    expect(enderecoSeguro(null)).toBeNull()
    expect(enderecoSeguro(undefined)).toBeNull()
    expect(enderecoSeguro(DOC)).toBe(DOC)
  })

  it('conta fora de `pessoas` recebe zero linhas e nenhum link', async () => {
    preparar([linha('beta', 'J.011', 'doc_roteiro', DOC)])
    c.emitirSessao({ userId: 'quem-e-esse', email: 'x@y.com' }, 'SIGNED_IN')
    render(<AbrirLink projeto="beta" item="J.011" nome="doc_roteiro" rotulo="Doc do roteiro" />)
    await screen.findByRole('button', { name: /Doc do roteiro/ })
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('link de PROJETO (lista de links, busca) abre da tabela', () => {
  it('LinkRow: com a linha abre direto; o título tem de ser o do link', async () => {
    preparar([linha('x', '', 'x:link:0', REPO, 'Repo X')], { pcDesligado: true })
    render(<LinkRow link={linkDoHub()} />)
    const a = await screen.findByRole('link', { name: /Repo X/ })
    expect(a).toHaveAttribute('href', REPO)
    expect(a).toHaveAttribute('target', '_blank')
    expect(a).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('LinkRow: sem linha (ou com a linha de OUTRO link) fica «indisponível online», sem href e sem «copiar»', async () => {
    preparar([linha('x', '', 'x:link:0', REPO, 'Outro título qualquer')])
    render(<LinkRow link={linkDoHub()} />)
    await waitFor(() => expect(useLinksStore.getState().linhas[chaveLinha('x', '', 'x:link:0')]).toBeDefined())
    expect(screen.getByTestId('link-indisponivel')).toHaveTextContent('link indisponível online')
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByText('copiar')).toBeNull()
  })

  it('LinkRow: linha com http:/javascript: nunca vira href', async () => {
    for (const ruim of ['http://exemplo.com/x', 'javascript:alert(1)', '']) {
      cleanup()
      useLinksStore.getState().limpar()
      preparar([linha('x', '', 'x:link:0', ruim, 'Repo X')])
      render(<LinkRow link={linkDoHub()} />)
      await waitFor(() => expect(useLinksStore.getState().linhas[chaveLinha('x', '', 'x:link:0')]).toBeDefined())
      expect(screen.queryByRole('link'), ruim).toBeNull()
      expect(screen.getByTestId('link-indisponivel')).toBeInTheDocument()
    }
  })

  it('urlDoLinkDoHub: só devolve https e só do link certo', () => {
    const linhas = { [chaveLinha('x', '', 'x:link:0')]: linha('x', '', 'x:link:0', REPO, 'Repo X') }
    expect(urlDoLinkDoHub(linhas, linkDoHub())).toBe(REPO)
    expect(urlDoLinkDoHub(linhas, linkDoHub({ label: 'Mudou' }))).toBe('')
    expect(urlDoLinkDoHub(linhas, linkDoHub({ id: 'x:link:1' }))).toBe('')
    expect(urlDoLinkDoHub({}, linkDoHub())).toBe('')
  })

  it('a página «Links» abre «abrir todos» só com os que têm endereço', async () => {
    preparar([linha('proj_beta', '', 'proj_beta:link:0', REPO, 'Planilha de roteiros')], { pcDesligado: true })
    await useHubStore.getState().refresh()
    const abrir = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(
      <MemoryRouter>
        <LinksView />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getAllByRole('link').length).toBeGreaterThan(0))
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([REPO])
    expect(screen.getAllByTestId('link-indisponivel').length).toBeGreaterThan(0)
    abrir.mockRestore()
  })

  it('a busca (Ctrl+K) abre o link com o endereço da tabela e não abre o que não tem', async () => {
    preparar([linha('proj_beta', '', 'proj_beta:link:0', REPO, 'Planilha de roteiros')], { pcDesligado: true })
    await useHubStore.getState().refresh()
    const abrir = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(
      <MemoryRouter>
        <CommandPalette open onClose={() => undefined} />
      </MemoryRouter>,
    )
    const campo = await screen.findByPlaceholderText(/Buscar projetos/)
    await waitFor(() => expect(useLinksStore.getState().linhas[chaveLinha('proj_beta', '', 'proj_beta:link:0')]).toBeDefined())
    fireEvent.change(campo, { target: { value: 'Planilha de roteiros' } })
    fireEvent.keyDown(campo, { key: 'Enter' })
    expect(abrir).toHaveBeenCalledWith(REPO, '_blank', 'noopener')
    abrir.mockClear()
    fireEvent.change(campo, { target: { value: 'Pasta de mapas' } })
    expect(await screen.findByText(/link indisponível online/)).toBeInTheDocument()
    fireEvent.keyDown(campo, { key: 'Enter' })
    expect(abrir).not.toHaveBeenCalled()
    abrir.mockRestore()
  })
})

describe('sair da conta apaga os endereços da memória', () => {
  it('`sair()` esvazia a memória dos links e uma leitura em voo é descartada', async () => {
    preparar([linha('beta', 'J.011', 'doc_roteiro', DOC), linha('x', '', 'x:link:0', REPO, 'Repo X')])
    await act(async () => {
      await useLinksStore.getState().garantir({ projeto: 'beta' })
      await useLinksStore.getState().garantir({ hub: true })
    })
    expect(Object.keys(useLinksStore.getState().linhas)).toHaveLength(2)
    await useNuvemStore.getState().sair()
    expect(useLinksStore.getState().linhas).toEqual({})
    expect(useLinksStore.getState().escopos).toEqual({})

    // uma leitura que ainda estava a caminho quando a pessoa saiu não repovoa a memória
    preparar([linha('beta', 'J.011', 'doc_roteiro', DOC)])
    const segura = c.segurar('lerLinks')
    const lendo = useLinksStore.getState().garantir({ projeto: 'beta' })
    await useNuvemStore.getState().sair()
    segura.soltar()
    await lendo
    expect(useLinksStore.getState().linhas).toEqual({})
  })

  it('o ciclo de 20 s renova só o que venceu (não baixa os links a cada ciclo)', async () => {
    preparar([linha('beta', 'J.011', 'doc_roteiro', DOC)])
    await useLinksStore.getState().garantir({ projeto: 'beta' })
    const lidas = () => c.chamadas.filter((x) => x.metodo === 'lerLinks').length
    expect(lidas()).toBe(1)
    await useLinksStore.getState().renovar()
    expect(lidas()).toBe(1)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 6 * 60_000)
    await useLinksStore.getState().renovar()
    vi.useRealTimers()
    expect(lidas()).toBe(2)
  })

  it('um link que o PC apagou some na próxima leitura', async () => {
    preparar([linha('beta', 'J.011', 'doc_roteiro', DOC)])
    await useLinksStore.getState().garantir({ projeto: 'beta' })
    expect(Object.keys(useLinksStore.getState().linhas)).toHaveLength(1)
    c.apagarLink('beta', 'J.011', 'doc_roteiro')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 6 * 60_000)
    await useLinksStore.getState().renovar()
    vi.useRealTimers()
    expect(useLinksStore.getState().linhas).toEqual({})
  })
})
