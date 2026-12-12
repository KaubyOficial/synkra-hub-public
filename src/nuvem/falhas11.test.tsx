import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Esta suíte roda o app COMO SE o build fosse `VITE_MODO=nuvem`.
vi.mock('../lib/modo.ts', () => ({ MODO_NUVEM: true }))

import { type ApInbox } from '../lib/autopilot.ts'
import { atualizarTudo } from '../lib/nuvem/ciclo.ts'
import { Leitor } from '../lib/nuvem/leitor.ts'
import { useComandosStore } from '../lib/nuvem/comandos.ts'
import { definirCliente, definirPessoa } from '../lib/nuvem/sessao.ts'
import { ErroNuvem } from '../lib/nuvem/tipos.ts'
import { useVisaoStore } from '../lib/nuvem/visaoStore.ts'
import { abrirCliente } from '../lib/nuvem/clienteSupabase.ts'
import { criarClienteFalso, type ClienteFalso } from '../dev/clienteFalso.ts'
import { PESSOA_B, PESSOA_A, SENHA_EXEMPLO, dadosExemplo } from '../dev/dadosExemplo.ts'
import { Botoes } from '../components/autopilot/Botoes.tsx'
import { FaixaNuvem, linhasDaFaixa } from '../components/nuvem/FaixaNuvem.tsx'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { useNuvemStore } from '../store/useNuvemStore.ts'
import { BOTOES, item } from '../test/autopilotFixtures.ts'
import { EntrarView } from './EntrarView.tsx'
import { ligarGanchos } from './ligarGanchos.ts'
import { calcularProcessos, type LinhaFeito, type LinhaProcesso } from '../lib/processos.ts'

ligarGanchos()

/**
 * Épico 11 · Story 11.2 — ensaios de falha do SITE. Resultado de cada um: `docs/nuvem/medicoes/11-falhas.md`.
 *
 *  · «Supabase fora» = o `supabase-js` DE VERDADE apontado para um endereço que ninguém escuta (porta 1 do próprio PC): nada de
 *    rede, nada do Supabase real. As frases que a pessoa lê saem do código de produção.
 *  · «25 h na fila» = o PC devolve o erro `venceu sem o PC ligado` (a frase é a de `autopilot/comandos.py`).
 *  · As viradas usam `Date` fixo (a Vitest troca só o relógio): mesmas funções de dados que a tela chama.
 */

const BR = (iso: string) => Date.parse(`${iso}-03:00`)
const INBOX = dadosExemplo(Date.now())['/autopilot/inbox'] as ApInbox
const J = PESSOA_B.id
let c: ClienteFalso

function preparar() {
  c = criarClienteFalso({
    pessoas: [PESSOA_B, PESSOA_A],
    contas: [{ email: 'person_b@exemplo.com', senha: SENHA_EXEMPLO, userId: J }],
    sessao: { userId: J, email: 'x@exemplo.com' },
  })
  for (const [k, v] of Object.entries(dadosExemplo(Date.now()))) c.subir(k, v)
  c.baterCoracao(new Date().toISOString())
  definirCliente(c, new Leitor(c))
  definirPessoa(PESSOA_B)
  useNuvemStore.setState({ status: 'ok', pessoa: PESSOA_B, pessoas: [PESSOA_B, PESSOA_A], aviso: null, conexao: true })
}

beforeEach(() => {
  useHubStore.getState().reiniciar()
  useComandosStore.getState().limpar()
  useNuvemStore.getState().zerarInicio()
  useVisaoStore.getState().reiniciar()
  useAutopilotStore.setState({ online: true, inbox: INBOX, estado: null, erro: null, botoes: BOTOES, health: null, ligarSSE: () => () => undefined })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  definirCliente(null, null)
  definirPessoa(null)
})

// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// AC 4 — comando com 25 h na fila: o PC não executa e devolve «venceu»; a tela mostra
describe('comando que venceu na fila', () => {
  it('a tela mostra «venceu sem o PC ligado» e o botão volta a ficar livre', async () => {
    preparar()
    const it = item({
      projeto: 'gamma',
      item: 'H.009',
      etapa: 'roteiro.otimizar',
      gate: { instrucao: 'Lapide', botoes: ['escrita_final_ok'], links: [] },
      links: [],
      prova_escrita: { v: 1, etapa: 'roteiro.otimizar', doc: 'ab'.repeat(16) },
    })
    render(
      <MemoryRouter>
        <Botoes item={it} />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Escrita final OK/ }))
    await waitFor(() => expect(c.banco.comandos).toHaveLength(1))
    c.andar(c.banco.comandos[0].id, 'erro', 'venceu sem o PC ligado')
    await act(() => useComandosStore.getState().atualizar())
    await waitFor(() => expect(screen.getByTestId('pedidos-H.009')).toHaveTextContent('deu erro: venceu sem o PC ligado'))
    expect(screen.getByRole('button', { name: 'Escrita final OK' })).toBeEnabled()
  })
})

// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// AC 5 — Supabase fora: o site mostra erro legível (supabase-js DE VERDADE contra um endereço morto)
describe('Supabase fora do ar', () => {
  const MORTO = 'http://127.0.0.1:1'
  const CHAVE = 'sb_publishable_' + 'x'.repeat(32)                    // valor de EXEMPLO: nunca vai a lugar nenhum

  it('entrar: a frase é «Sem conexão com a internet…», em português, sem jargão', async () => {
    const real = await abrirCliente(MORTO, CHAVE)
    definirCliente(real, new Leitor(real))
    useNuvemStore.setState({ status: 'sem-sessao', aviso: null })
    await useNuvemStore.getState().iniciar(async () => real)
    render(<EntrarView />)
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'person_b@exemplo.com' } })
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'qualquer-senha' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByText('Sem conexão com a internet. Tente de novo em instantes.', {}, { timeout: 20_000 })).toBeInTheDocument()
    expect(useNuvemStore.getState().status).toBe('sem-sessao')
  }, 30_000)

  it('já logado, ao abrir com o Supabase fora: a tela de entrada diz que não deu para conferir a conta (não fica em branco)', async () => {
    preparar()
    useNuvemStore.setState({ status: 'iniciando' })
    c.falharProxima('pessoas', new ErroNuvem('rede', 'Sem conexão com a internet. Tente de novo em instantes.', false))
    await useNuvemStore.getState().iniciar(async () => c)
    expect(useNuvemStore.getState().status).toBe('sem-sessao')
    expect(useNuvemStore.getState().aviso).toBe('Não deu para conferir a sua conta agora. Veja a internet e entre de novo.')
    render(<EntrarView />)
    expect(screen.getByText(/Não deu para conferir a sua conta agora/)).toBeInTheDocument()
  })

  it('já dentro, com o Supabase caindo: a última leitura continua na tela, a faixa avisa e a volta é sozinha', async () => {
    preparar()
    await act(() => atualizarTudo())
    expect(useNuvemStore.getState().conexao).toBe(true)
    expect(useAutopilotStore.getState().inbox).not.toBeNull()
    const totalAntes = useAutopilotStore.getState().inbox?.total
    // o Supabase cai: a leitura falha como o PostgREST fora do ar (HTTP 5xx → «não deu certo agora»)
    c.falharProxima('metaSnapshot', new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.', false))
    await act(() => atualizarTudo())
    expect(useNuvemStore.getState().conexao).toBe(false)
    expect(useNuvemStore.getState().status).toBe('ok')
    expect(useAutopilotStore.getState().inbox?.total).toBe(totalAntes)            // a lista de antes continua à vista
    useNuvemStore.setState({ pulso: { temBatimento: true, visto_em: new Date().toISOString(), ultimo_tick: new Date().toISOString(), pausado: false } })
    render(<FaixaNuvem />)
    expect(screen.getByRole('status')).toHaveTextContent('Sem internet neste aparelho: estou mostrando o que já estava carregado e tentando de novo.')
    // o Supabase volta: o próximo ciclo (20 s) limpa a faixa sozinho
    await act(() => atualizarTudo())
    expect(useNuvemStore.getState().conexao).toBe(true)
    expect(linhasDaFaixa({ temBatimento: true, visto_em: new Date().toISOString(), ultimo_tick: new Date().toISOString(), pausado: false }, true, Date.now())).toEqual([])
  })

  it('o clique com o Supabase fora diz que não confirmou o envio, sem prometer nem dar por feito', async () => {
    const real = await abrirCliente(MORTO, CHAVE)
    preparar()
    definirCliente(real, new Leitor(real))                               // o cliente de verdade, morto
    const it = item({ projeto: 'gamma', item: 'H.009', etapa: 'roteiro.otimizar', gate: { instrucao: 'x', botoes: ['escrita_final_ok'], links: [] }, links: [],
      prova_escrita: { v: 1, etapa: 'roteiro.otimizar', doc: 'ab'.repeat(16) } })
    render(
      <MemoryRouter>
        <Botoes item={it} />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Escrita final OK/ }))
    // a resposta pode ter se perdido: a frase diz que o PC está conferindo (não «deu certo» nem «deu erro»); nada fica em branco
    expect(await screen.findByText(/Sem conexão com a internet|Sem internet para confirmar/, {}, { timeout: 20_000 })).toBeInTheDocument()
    expect(screen.queryByText(/Pronto:/)).toBeNull()
    expect(c.banco.comandos).toHaveLength(0)
  }, 30_000)
})

// ═════════════════════════════════════════════════════════════════════════════════════════════════════
// AC 7 e AC 10 — viradas de dia, semana e mês pelas funções de dados do site (relógio de Brasília)
describe('virada de mês, de semana e de ano pelas funções de dados', () => {
  const proc = (over: Partial<LinhaProcesso>): LinhaProcesso => ({
    id: 'p', area: 'Financeiro', nome: 'Processo', instrucao: '', link: null, dono: 'person_a', quem: null, responsavel: 'person_a', cadencia: 'mensal', dia: 5,
    prazo: null, ativo: true, parou_em: null, atualizado_por: null, atualizado_em: null, ...over,
  })
  const feito = (p: LinhaProcesso, periodo: string): LinhaFeito => ({ processo_id: p.id, periodo, feito_por: 'u1', feito_em: '2026-12-31T10:00:00Z', nota: null })
  const diario = proc({ id: 'dia', nome: 'Conferir o caixa', cadencia: 'diaria', dia: null })
  const semanal = proc({ id: 'sem', nome: 'Fechar a semana', cadencia: 'semanal', dia: 1, dono: 'ambos' })          // segunda
  const mensal = proc({ id: 'mes', nome: 'Enviar a fatura', cadencia: 'mensal', dia: 5, dono: 'person_b', responsavel: 'person_b' })
  const todos = [diario, semanal, mensal]

  const quando = (iso: string) => BR(iso)

  it('processos: cada cadência troca de período no instante certo e o «feito» do período velho não vale no novo', () => {
    const a = calcularProcessos(todos, [], quando('2026-12-31T23:59'))
    const b = calcularProcessos(todos, [], quando('2027-01-01T00:01'))
    const d = calcularProcessos(todos, [], quando('2027-01-03T23:59'))                   // domingo
    const e = calcularProcessos(todos, [], quando('2027-01-04T00:01'))                   // segunda
    const per = (calc: ReturnType<typeof calcularProcessos>, id: string) => calc.situacoes.get(id)!.periodo
    expect([per(a, 'dia'), per(b, 'dia')]).toEqual(['2026-12-31', '2027-01-01'])
    expect([per(a, 'sem'), per(b, 'sem'), per(d, 'sem'), per(e, 'sem')]).toEqual(['2026-W53', '2026-W53', '2026-W53', '2027-W01'])
    expect([per(a, 'mes'), per(b, 'mes')]).toEqual(['2026-12', '2027-01'])
    // o que foi marcado em dezembro NÃO conta como feito em janeiro
    const marcado = [feito(diario, '2026-12-31'), feito(semanal, '2026-W53'), feito(mensal, '2026-12')]
    const antes = calcularProcessos(todos, marcado, quando('2026-12-31T23:59'))
    expect(antes.pendencias).toHaveLength(0)
    const depois = calcularProcessos(todos, marcado, quando('2027-01-01T00:01'))
    expect(depois.pendencias.map((x) => `${x.processo.id}:${x.pessoa}:${x.periodo}`).sort()).toEqual(['dia:person_a:2027-01-01', 'mes:person_b:2027-01'])
    const segunda = calcularProcessos(todos, marcado, quando('2027-01-04T00:01'))
    expect(segunda.pendencias.map((x) => `${x.processo.id}:${x.pessoa}:${x.periodo}`).sort()).toEqual([
      'dia:person_a:2027-01-04', 'mes:person_b:2027-01', 'sem:person_a:2027-W01', 'sem:person_b:2027-W01',
    ])
    expect(segunda.pendenciasUnicas).toBe(3)
  })
})
