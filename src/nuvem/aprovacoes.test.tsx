import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Esta suíte roda o app COMO SE o build fosse `VITE_MODO=nuvem`.
vi.mock('../lib/modo.ts', () => ({ MODO_NUVEM: true }))

import { Leitor } from '../lib/nuvem/leitor.ts'
import { useComandosStore } from '../lib/nuvem/comandos.ts'
import { definirCliente, definirPessoa, leitorAtual } from '../lib/nuvem/sessao.ts'
import { chaveDoItem, useVistoStore, lerProvaDoOutline, lerProvaDaEscrita, provaDaAprovacao, type ProvaOutline } from '../lib/nuvem/visto.ts'
import { rotuloStatus, terminouRecente } from '../lib/nuvem/pedidos.ts'
import { criarClienteFalso, type ClienteFalso } from '../dev/clienteFalso.ts'
import { PESSOA_B, PESSOA_A } from '../dev/dadosExemplo.ts'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { useNuvemStore } from '../store/useNuvemStore.ts'
import { Botoes } from '../components/autopilot/Botoes.tsx'
import { OutlineInline } from '../views/ItemView.tsx'
import { BOTOES, item } from '../test/autopilotFixtures.ts'
import { ligarGanchos } from './ligarGanchos.ts'

ligarGanchos()

let c: ClienteFalso

const CH_OUTLINE = '/autopilot/itens/beta/J.011/arquivo/outline'
const ARQUIVOS = [{ nome: 'outline', rotulo: 'Outline', tipo: 'arquivo' as const, caminho: 'C:/x/outline.v1.md', ver: CH_OUTLINE }]
const prova = (letra: string, versao = 1): ProvaOutline => ({
  v: 1,
  etapa: 'roteiro.aprovar',
  outline: { arquivo: `outline.v${versao}.md`, versao, sha256: letra.repeat(64) },
})
const TEXTO_A = '# Outline versão A\n\n1. Abertura do Reno\n'
const TEXTO_B = '# Outline versão B\n\n1. Abertura do Danúbio\n'

const itemOutline = () =>
  item({
    projeto: 'beta',
    item: 'J.011',
    etapa: 'roteiro.aprovar',
    gate: { instrucao: 'Leia e aprove', botoes: ['aprovar_outline', 'aprovar_outline_com_problemas', 'ajustes'], links: ['outline'] },
  })
const itemEscrita = (doc: unknown = 'ab'.repeat(16)) =>
  item({
    projeto: 'gamma',
    item: 'H.009',
    etapa: 'roteiro.otimizar',
    gate: { instrucao: 'Lapide', botoes: ['escrita_final_ok'], links: [] },
    prova_escrita: doc === null ? null : { v: 1, etapa: 'roteiro.otimizar', doc },
  })

function subirOutline(texto: string, p: ProvaOutline | null) {
  c.subir(CH_OUTLINE, p ? { texto, prova: p } : { texto })
}

function preparar() {
  c = criarClienteFalso({
    pessoas: [PESSOA_B, PESSOA_A],
    sessao: { userId: PESSOA_B.id, email: 'x@exemplo.com' },
  })
  c.subir('/_leitura', { versao: '1', ultimo_tick: new Date().toISOString(), gerado_em: new Date().toISOString(), pausado: false, tick_segundos: 60, dados_de: {} })
  c.baterCoracao(new Date().toISOString())
  definirCliente(c, new Leitor(c))
  definirPessoa(PESSOA_B)
  useNuvemStore.setState({ status: 'ok', pessoa: PESSOA_B, pessoas: [PESSOA_B, PESSOA_A], aviso: null, conexao: true })
  useAutopilotStore.setState({ online: true, botoes: BOTOES, estado: null, health: null })
}

beforeEach(() => {
  useHubStore.getState().reiniciar()
  useComandosStore.getState().limpar()
  useVistoStore.getState().limpar()
  preparar()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  definirCliente(null, null)
  definirPessoa(null)
})

const tela = (it = itemOutline(), comTexto = true) =>
  render(
    <MemoryRouter>
      {comTexto && <OutlineInline arquivos={ARQUIVOS} itemDoOutline={{ projeto: 'beta', item: 'J.011' }} />}
      <Botoes item={it} />
    </MemoryRouter>,
  )

describe('a prova é só a do que está DESENHADO na tela', () => {
  it('sem o texto do outline carregado o botão online fica desligado, com a razão escrita', async () => {
    tela(itemOutline(), false)
    const botao = screen.getByRole('button', { name: /Aprovar outline/ })
    expect(botao).toBeDisabled()
    expect(screen.getByTestId('sem-prova-aprovar_outline-J.011')).toHaveTextContent('o texto do outline precisa estar carregado')
    fireEvent.click(botao)
    expect(c.banco.comandos).toHaveLength(0)
  })

  it('o texto aparece, o botão liga e o pedido leva a prova DAQUELE texto (e nada mais em args.prova)', async () => {
    subirOutline(TEXTO_A, prova('a'))
    tela()
    const botao = await screen.findByRole('button', { name: /^Aprovar outline$/ })
    await screen.findByText('Outline versão A')
    await waitFor(() => expect(botao).toBeEnabled())
    expect(screen.queryByTestId('sem-prova-aprovar_outline-J.011')).toBeNull()
    fireEvent.click(botao)
    await waitFor(() => expect(c.banco.comandos).toHaveLength(1))
    expect(c.banco.comandos[0]).toMatchObject({ tipo: 'acao', nome: 'aprovar_outline', projeto: 'beta', item: 'J.011' })
    expect(c.banco.comandos[0].args).toEqual({ prova: prova('a') })
  })

  it('uma leitura mais nova que CHEGA mas ainda não foi desenhada não troca a impressão enviada', async () => {
    subirOutline(TEXTO_A, prova('a'))
    tela()
    await screen.findByText('Outline versão A')
    await waitFor(() => expect(useVistoStore.getState().outline[chaveDoItem('beta', 'J.011')]).toEqual(prova('a')))
    // o PC publica outro outline e a leitura chega ao leitor, mas a tela ainda mostra o A
    subirOutline(TEXTO_B, prova('b', 2))
    await act(() => leitorAtual().atualizar())
    expect(screen.getByText('Outline versão A')).toBeInTheDocument()
    expect(screen.queryByText('Outline versão B')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: /^Aprovar outline$/ }))
    await waitFor(() => expect(c.banco.comandos).toHaveLength(1))
    expect(c.banco.comandos[0].args).toEqual({ prova: prova('a') })
  })

  it('quando a tela passa a mostrar o texto novo, a prova vai junto com ele', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    subirOutline(TEXTO_A, prova('a'))
    tela()
    await screen.findByText('Outline versão A')
    subirOutline(TEXTO_B, prova('b', 2))
    await act(() => leitorAtual().atualizar())
    await act(async () => {
      vi.advanceTimersByTime(21_000)
    })
    await screen.findByText('Outline versão B')
    await waitFor(() => expect(useVistoStore.getState().outline[chaveDoItem('beta', 'J.011')]).toEqual(prova('b', 2)))
    fireEvent.click(await screen.findByRole('button', { name: /^Aprovar outline$/ }))
    await waitFor(() => expect(c.banco.comandos).toHaveLength(1))
    expect(c.banco.comandos[0].args).toEqual({ prova: prova('b', 2) })
  })

  it('o PC não mandou prova junto do texto: o texto aparece, o botão continua desligado', async () => {
    subirOutline(TEXTO_A, null)
    tela()
    await screen.findByText('Outline versão A')
    expect(screen.getByRole('button', { name: /^Aprovar outline$/ })).toBeDisabled()
    expect(useVistoStore.getState().outline[chaveDoItem('beta', 'J.011')]).toBeUndefined()
  })

  it('prova fora do formato do contrato é ignorada (chave sobrando, hash curto, versão em texto)', () => {
    expect(lerProvaDoOutline(prova('a'))).toEqual(prova('a'))
    expect(lerProvaDoOutline({ ...prova('a'), url: 'x' })).toBeNull()
    expect(lerProvaDoOutline({ ...prova('a'), outline: { ...prova('a').outline, sha256: 'abc' } })).toBeNull()
    expect(lerProvaDoOutline({ ...prova('a'), outline: { ...prova('a').outline, versao: '1' } })).toBeNull()
    expect(lerProvaDoOutline({ ...prova('a'), outline: { ...prova('a').outline, arquivo: '../x.md' } })).toBeNull()
    expect(lerProvaDoOutline({ ...prova('a'), v: 2 })).toBeNull()
    expect(lerProvaDaEscrita({ v: 1, etapa: 'roteiro.otimizar', doc: 'ab'.repeat(16) })).not.toBeNull()
    expect(lerProvaDaEscrita({ v: 1, etapa: 'roteiro.otimizar', doc: 'ab'.repeat(15) })).toBeNull()
    expect(lerProvaDaEscrita({ v: 1, etapa: 'roteiro.otimizar', doc: 'AB'.repeat(16) })).toBeNull()
  })

  it('sair da conta esquece o que estava na tela', async () => {
    subirOutline(TEXTO_A, prova('a'))
    tela()
    await screen.findByText('Outline versão A')
    await waitFor(() => expect(Object.keys(useVistoStore.getState().outline)).toHaveLength(1))
    cleanup() // a tela some: o texto e a prova saem juntos
    expect(useVistoStore.getState().outline).toEqual({})
  })
})

describe('escrita final: o Doc que o PC publicou', () => {
  it('o clique leva a impressão do Doc em args.prova', async () => {
    tela(itemEscrita(), false)
    fireEvent.click(screen.getByRole('button', { name: /Escrita final OK/ }))
    await waitFor(() => expect(c.banco.comandos).toHaveLength(1))
    expect(c.banco.comandos[0].args).toEqual({ prova: { v: 1, etapa: 'roteiro.otimizar', doc: 'ab'.repeat(16) } })
  })

  it('sem a impressão do Doc o botão fica desligado e a tela diz por quê', () => {
    tela(itemEscrita(null), false)
    expect(screen.getByRole('button', { name: /Escrita final OK/ })).toBeDisabled()
    expect(screen.getByTestId('sem-prova-escrita_final_ok-H.009')).toHaveTextContent('não informou qual é o Doc')
  })

  it('o motivo de cada botão sem prova', () => {
    expect(provaDaAprovacao('escrita_final_ok', itemEscrita(), undefined).prova).not.toBeNull()
    expect(provaDaAprovacao('ajustes', itemOutline(), undefined)).toEqual({ prova: null, motivo: null })
    expect(provaDaAprovacao('aprovar_outline', { ...itemOutline(), etapa: 'roteiro.escrita' }, prova('a')).motivo).toMatch(/já não está na etapa/)
  })
})

describe('Aprovado, esperando o PC — guardado, à vista e honesto', () => {
  const velho = (horas: number, extra: Partial<Parameters<typeof c.banco.comandos.push>[0]> = {}) => ({
    id: 40,
    criado_por: PESSOA_A.id,
    criado_em: new Date(Date.now() - horas * 3600_000).toISOString(),
    tipo: 'acao' as const,
    nome: 'escrita_final_ok',
    projeto: 'gamma',
    item: 'H.009',
    args: { prova: { v: 1, etapa: 'roteiro.otimizar', doc: 'ab'.repeat(16) } },
    status: 'pendente' as const,
    mensagem: null,
    executado_em: null,
    ...extra,
  })

  it('depois do clique: «Aprovado, esperando o PC», sem «feito» antes de o PC confirmar', async () => {
    tela(itemEscrita(), false)
    fireEvent.click(screen.getByRole('button', { name: /Escrita final OK/ }))
    expect(await screen.findByRole('button', { name: /Escrita final OK · Aprovado, esperando o PC/ })).toBeDisabled()
    const linha = screen.getByTestId('pedidos-H.009')
    expect(linha).toHaveTextContent('Aprovado, esperando o PC')
    expect(linha).toHaveTextContent('mesmo com o PC desligado')
    expect(linha).not.toHaveTextContent(/Pronto:/)
    expect(linha).not.toHaveTextContent(/feito/)
  })

  it('sobrevive a recarregar a página e vale para a outra pessoa, MESMO mais velha que a janela de 24 h dos recentes', async () => {
    c.banco.comandos.push(velho(30))
    c.banco.comandos.push(velho(100, { id: 41, projeto: 'gamma', item: 'H.010' }))
    useComandosStore.getState().limpar() // «recarregar»
    tela(itemEscrita(), false)
    await act(() => useComandosStore.getState().atualizar())
    expect(await screen.findByRole('button', { name: /Escrita final OK · Aprovado, esperando o PC/ })).toBeDisabled()
    expect(screen.getByTestId('pedidos-H.009')).toHaveTextContent('pedido de Alex')
    expect(useComandosStore.getState().lista[41]).toBeDefined()
    const consultas = c.chamadas.map((x) => x.metodo)
    expect(consultas).toContain('comandosDuraveisAbertos')
  })

  it('o pedido COMUM mais velho que 24 h não é carregado: a janela dos recentes continua valendo para ele', async () => {
    c.banco.comandos.push(velho(30, { id: 50, nome: 'ajustes', args: { fala: 'x' } }))
    useComandosStore.getState().limpar()
    await act(() => useComandosStore.getState().atualizar())
    expect(useComandosStore.getState().lista[50]).toBeUndefined()
  })

  it('o pedido comum continua dizendo «na fila» e que vence em 24 horas', async () => {
    const it = item({ projeto: 'beta', item: 'J.011', etapa: 'roteiro.aprovar', gate: { instrucao: 'x', botoes: ['aceitar_material'], links: [] } })
    c.banco.comandos.push({ ...velho(1, { id: 60, nome: 'aceitar_material', projeto: 'beta', item: 'J.011', args: { fala: 'seguir assim' } }) })
    tela(it, false)
    await act(() => useComandosStore.getState().atualizar())
    const linha = await screen.findByTestId('pedido-60')
    expect(linha).toHaveTextContent('na fila')
    expect(linha).toHaveTextContent('o pedido vence em 24 horas')
    expect(linha).not.toHaveTextContent('Aprovado, esperando o PC')
  })

  it('depois que o PC recusa («Mudou depois da sua aprovação…») a frase aparece e a pessoa pode aprovar de novo', async () => {
    const msg = 'Mudou depois da sua aprovação: revise e aprove de novo (o Doc foi editado às 14:03, depois da sua aprovação das 13:50).'
    c.banco.comandos.push(velho(2, { status: 'erro', mensagem: msg, executado_em: new Date().toISOString() }))
    tela(itemEscrita(), false)
    await act(() => useComandosStore.getState().atualizar())
    const linha = await screen.findByTestId('pedido-40')
    expect(linha).toHaveTextContent('Mudou depois da sua aprovação: revise e aprove de novo')
    expect(linha).toHaveTextContent('Você pode aprovar de novo')
    expect(linha).not.toHaveTextContent('deu erro')
    const botao = screen.getByRole('button', { name: /^Escrita final OK$/ })
    expect(botao).toBeEnabled()
    fireEvent.click(botao)
    await waitFor(() => expect(c.banco.comandos.filter((x) => x.id !== 40)).toHaveLength(1))
  })

  it('a recusa fica à vista por 24 h (o pedido comum some em 10 min)', () => {
    const base = velho(0.5, { status: 'erro', mensagem: 'Mudou depois da sua aprovação: revise e aprove de novo.', executado_em: new Date(Date.now() - 3 * 3600_000).toISOString() })
    expect(terminouRecente(base)).toBe(true)
    expect(terminouRecente({ ...base, nome: 'ajustes' })).toBe(false)
    expect(rotuloStatus(base)).toMatch(/^Mudou depois da sua aprovação/)
    expect(rotuloStatus({ ...base, nome: 'ajustes', mensagem: 'algo' })).toBe('deu erro: algo')
  })

  it('o PC ligado que ainda não conseguiu conferir explica na própria linha', async () => {
    c.banco.comandos.push(velho(3, { mensagem: 'O PC está ligado, mas ainda não conseguiu conferir sua aprovação (HTTP 503). Tenta de novo sozinho; ela continua guardada.' }))
    tela(itemEscrita(), false)
    await act(() => useComandosStore.getState().atualizar())
    expect(await screen.findByTestId('pedido-40')).toHaveTextContent('ainda não conseguiu conferir sua aprovação')
  })

  it('a aprovação guardada que só espera o PC não liga o ciclo curto de 5 s', async () => {
    const { soEsperaOPc } = await import('../lib/nuvem/pedidos.ts')
    expect(soEsperaOPc(velho(3))).toBe(true)
    expect(soEsperaOPc({ ...velho(3), status: 'executando' })).toBe(false)
    expect(soEsperaOPc({ ...velho(3), nome: 'ajustes' })).toBe(false)
  })

  it('o resultado de uma aprovação repetida («Já aprovado por outro pedido…») aparece como o PC o escreveu', async () => {
    c.banco.comandos.push(velho(1, { status: 'feito', mensagem: 'Já aprovado por outro pedido às 14:01; nada foi feito de novo.', executado_em: new Date().toISOString() }))
    tela(itemEscrita(), false)
    await act(() => useComandosStore.getState().atualizar())
    expect(await screen.findByTestId('pedido-40')).toHaveTextContent('Já aprovado por outro pedido às 14:01; nada foi feito de novo.')
  })
})
