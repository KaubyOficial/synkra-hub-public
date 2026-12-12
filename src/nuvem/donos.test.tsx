import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

// Esta suíte roda o app COMO SE o build fosse `VITE_MODO=nuvem`.
vi.mock('../lib/modo.ts', () => ({ MODO_NUVEM: true }))

import { Leitor } from '../lib/nuvem/leitor.ts'
import { definirCliente } from '../lib/nuvem/sessao.ts'
import { useVisaoStore } from '../lib/nuvem/visaoStore.ts'
import { useDonosNuvem } from '../lib/nuvem/donosDados.ts'
import { criarClienteFalso, type ClienteFalso } from '../dev/clienteFalso.ts'
import { PESSOA_B, PESSOA_A, dadosExemplo } from '../dev/dadosExemplo.ts'
import { FaixaNuvem } from '../components/nuvem/FaixaNuvem.tsx'
import { ErroNuvem } from '../lib/nuvem/tipos.ts'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useNuvemStore } from '../store/useNuvemStore.ts'
import AutopilotProjetoView from '../views/AutopilotProjetoView.tsx'
import { ligarGanchos } from './ligarGanchos.ts'

ligarGanchos()

/**
 * Story 09.2 — trocar o dono no mapa, ONLINE: o menu abre ao clicar na etapa, grava a tabela `donos` direto (sem o PC) e o
 * mapa já mostra o dono novo; com o PC desligado a faixa diz que a pendência só muda quando ele voltar.
 * (jsdom mede 0 px de largura: o mapa sai em coluna — o `LoopMap` em linha tem o seu teste logo abaixo.)
 */

const AGORA = Date.parse('2026-12-02T14:05:00-03:00')
let c: ClienteFalso

function preparar(como: typeof PESSOA_B, opcoes: { pcLigado?: boolean } = {}) {
  c = criarClienteFalso({
    pessoas: [PESSOA_B, PESSOA_A],
    sessao: { userId: como.id, email: 'x@exemplo.com' },
  })
  for (const [k, v] of Object.entries(dadosExemplo(AGORA))) c.subir(k, v, new Date(AGORA).toISOString())
  c.baterCoracao(new Date(opcoes.pcLigado === false ? AGORA - 25 * 60_000 : AGORA).toISOString())
  definirCliente(c, new Leitor(c))
  useNuvemStore.setState({
    status: 'ok',
    pessoa: como,
    pessoas: [PESSOA_B, PESSOA_A],
    aviso: null,
    conexao: true,
    pulso: {
      temBatimento: true,
      visto_em: new Date(opcoes.pcLigado === false ? AGORA - 25 * 60_000 : AGORA).toISOString(),
      ultimo_tick: new Date(opcoes.pcLigado === false ? AGORA - 27 * 60_000 : AGORA).toISOString(),
      pausado: false,
    },
  })
}

function abrirMapa(projeto = 'alpha') {
  return render(
    <MemoryRouter initialEntries={[`/a/${projeto}`]}>
      <FaixaNuvem />
      <Routes>
        <Route path="/a/:projeto" element={<AutopilotProjetoView />} />
        <Route path="/a/:projeto/:item" element={<p>item</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

const etapa = async (id: string) => {
  const coluna = await screen.findByTestId('loop-map-coluna')
  return coluna.querySelector(`[data-no="${id}"]`) as HTMLElement
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AGORA)
  useVisaoStore.getState().reiniciar()
  useDonosNuvem.getState().limpar()
  useAutopilotStore.setState({ online: true, estado: null, erro: null, ligarSSE: () => () => undefined })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useDonosNuvem.getState().limpar()
})

describe('trocar o dono no mapa (online)', () => {
  it('clicar na etapa abre o menu com o dono de hoje; trocar para a Sam grava a tabela e o mapa já mostra', async () => {
    preparar(PESSOA_A)
    abrirMapa()
    const aprovar = await etapa('roteiro.aprovar')
    expect(aprovar).toHaveTextContent('Alex')
    fireEvent.click(within(aprovar).getAllByRole('button')[0])

    const menu = await screen.findByTestId('menu-dono')
    expect(menu).toHaveAttribute('data-etapa', 'roteiro.aprovar')
    expect(within(menu).getByTestId('menu-dono-atual')).toHaveTextContent('Dono agora: Alex')
    // gate humano sem botão automático: o menu explica por que não há «Automático»
    expect(within(menu).getByTestId('menu-sem-auto')).toBeInTheDocument()
    expect(within(menu).getByTestId('menu-responsavel')).toHaveValue('person_a')      // quem entrou é quem troca

    fireEvent.click(within(menu).getByLabelText('Sam'))
    fireEvent.click(within(menu).getByTestId('menu-salvar'))
    await waitFor(() => expect(c.banco.donos).toHaveLength(1))
    expect(c.banco.donos[0]).toMatchObject({
      projeto: 'alpha',
      etapa: 'roteiro.aprovar',
      dono: 'person_b',
      quem: null,
      prazo_dias: null,
      responsavel: 'person_a',
      atualizado_por: PESSOA_A.id,
    })
    await screen.findByTestId('menu-gravado')
    fireEvent.click(screen.getByTestId('menu-fechar'))
    expect(screen.queryByTestId('menu-dono')).toBeNull()

    // o mapa já mostra o dono novo, por extenso, com quem e quando
    const depois = await etapa('roteiro.aprovar')
    expect(depois).toHaveTextContent('Sam')
    expect(within(depois).getByTestId('no-troca')).toHaveTextContent(/^trocado por Alex em \d\d\/\d\d \d\d:\d\d$/)
    expect(depois).toHaveAttribute('data-trocado')
  })

  it('a contagem «só os meus» acompanha a troca (2 itens saem da lista do Alex)', async () => {
    preparar(PESSOA_A)
    abrirMapa()
    await screen.findByTestId('loop-map-coluna')
    const antes = Number(screen.getByTestId('filtro-meus').textContent?.match(/(\d+)$/)?.[1])
    expect(antes).toBeGreaterThanOrEqual(2)
    fireEvent.click(within(await etapa('roteiro.aprovar')).getAllByRole('button')[0])
    const menu = await screen.findByTestId('menu-dono')
    fireEvent.click(within(menu).getByLabelText('Sam'))
    fireEvent.click(within(menu).getByTestId('menu-salvar'))
    await screen.findByTestId('menu-gravado')
    await waitFor(() => expect(Number(screen.getByTestId('filtro-meus').textContent?.match(/(\d+)$/)?.[1])).toBe(antes - 2))
  })

  it('terceirizado grava «com quem» e prazo; o mapa escreve «terceiro: <quem>»', async () => {
    preparar(PESSOA_B)
    abrirMapa()
    fireEvent.click(within(await etapa('roteiro.aprovar')).getAllByRole('button')[0])
    const menu = await screen.findByTestId('menu-dono')
    expect(within(menu).getByTestId('menu-responsavel')).toHaveValue('person_b')
    fireEvent.click(within(menu).getByLabelText('Terceirizado'))
    fireEvent.change(within(menu).getByLabelText('Com quem'), { target: { value: 'Ana (edição)' } })
    fireEvent.change(within(menu).getByLabelText('Prazo em dias'), { target: { value: '5' } })
    fireEvent.click(within(menu).getByTestId('menu-salvar'))
    await waitFor(() => expect(c.banco.donos).toHaveLength(1))
    expect(c.banco.donos[0]).toMatchObject({ dono: 'terceiro', quem: 'Ana (edição)', prazo_dias: 5, responsavel: 'person_b' })
    await screen.findByTestId('menu-gravado')
    fireEvent.click(screen.getByTestId('menu-fechar'))
    expect(await etapa('roteiro.aprovar')).toHaveTextContent('terceiro: Ana (edição)')
  })

  it('«os N canais»: grava uma linha por projeto do modelo `_fila` (a lista vem do mapa do registro)', async () => {
    preparar(PESSOA_A)
    abrirMapa()
    fireEvent.click(within(await etapa('roteiro.aprovar')).getAllByRole('button')[0])
    const menu = await screen.findByTestId('menu-dono')
    const escopo = await within(menu).findByTestId('menu-escopo')
    expect(escopo).toHaveTextContent(/os 3 canais/)                      // alpha · gamma · beta no mapa de exemplo
    fireEvent.click(within(menu).getByLabelText('os 3 canais'))
    fireEvent.click(within(menu).getByLabelText('Sam'))
    fireEvent.click(within(menu).getByTestId('menu-salvar'))
    await waitFor(() => expect(c.banco.donos).toHaveLength(3))
    expect(c.banco.donos.map((l) => l.projeto).sort()).toEqual(['alpha', 'beta', 'gamma'])
    expect(new Set(c.banco.donos.map((l) => l.etapa))).toEqual(new Set(['roteiro.aprovar']))
  })

  it('«Voltar ao padrão» apaga a linha e o mapa volta ao dono do registro', async () => {
    preparar(PESSOA_A)
    c.banco.donos.push({
      projeto: 'alpha',
      etapa: 'roteiro.aprovar',
      dono: 'person_b',
      quem: null,
      prazo_dias: null,
      responsavel: 'person_a',
      atualizado_por: PESSOA_A.id,
      atualizado_em: new Date(AGORA).toISOString(),
    })
    abrirMapa()
    const trocada = await waitFor(async () => {
      const e = await etapa('roteiro.aprovar')
      expect(e).toHaveTextContent('Sam')
      return e
    })
    fireEvent.click(within(trocada).getAllByRole('button')[0])
    const menu = await screen.findByTestId('menu-dono')
    expect(within(menu).getByTestId('menu-dono-trocado')).toHaveTextContent('trocado por Alex')
    fireEvent.click(within(menu).getByTestId('menu-padrao'))
    await waitFor(() => expect(c.banco.donos).toHaveLength(0))
    await screen.findByTestId('menu-gravado')
    fireEvent.click(screen.getByTestId('menu-fechar'))
    expect(await etapa('roteiro.aprovar')).toHaveTextContent('Alex')
  })

  it('sem rede o menu avisa que NÃO deu e a tela não troca de dono', async () => {
    preparar(PESSOA_A)
    abrirMapa()
    fireEvent.click(within(await etapa('roteiro.aprovar')).getAllByRole('button')[0])
    const menu = await screen.findByTestId('menu-dono')
    c.falharProxima('gravarDonos', new ErroNuvem('rede', 'Sem conexão com a internet. Tente de novo em instantes.', false))
    fireEvent.click(within(menu).getByLabelText('Sam'))
    fireEvent.click(within(menu).getByTestId('menu-salvar'))
    await waitFor(() => expect(screen.getByTestId('menu-erro')).toHaveTextContent('Sem conexão com a internet'))
    expect(screen.queryByTestId('menu-gravado')).toBeNull()
    expect(c.banco.donos).toHaveLength(0)
    expect(useDonosNuvem.getState().linhas ?? []).toHaveLength(0)
  })

  it('PC desligado: o mapa já mostra o dono novo e a faixa diz que a pendência só muda quando o PC voltar', async () => {
    preparar(PESSOA_A, { pcLigado: false })
    abrirMapa()
    expect(await screen.findByTestId('faixa-pc-fora')).toBeInTheDocument()
    expect(screen.queryByTestId('faixa-donos-aguardando')).toBeNull()
    fireEvent.click(within(await etapa('roteiro.aprovar')).getAllByRole('button')[0])
    const menu = await screen.findByTestId('menu-dono')
    fireEvent.click(within(menu).getByLabelText('Sam'))
    fireEvent.click(within(menu).getByTestId('menu-salvar'))
    await screen.findByTestId('menu-gravado')
    expect(screen.getByTestId('menu-gravado')).toHaveTextContent('com o PC desligado, quando ele voltar')
    fireEvent.click(screen.getByTestId('menu-fechar'))
    expect(await etapa('roteiro.aprovar')).toHaveTextContent('Sam')
    expect(screen.getByTestId('faixa-donos-aguardando')).toHaveTextContent(
      'Uma troca de dono já vale no mapa, mas a pendência só muda na lista de cada um quando o PC do Alex voltar.',
    )
  })

  it('PC desligado e a troca é só para «Terceirizado»: a mesma frase da faixa aparece', async () => {
    preparar(PESSOA_A, { pcLigado: false })
    abrirMapa()
    expect(await screen.findByTestId('faixa-pc-fora')).toBeInTheDocument()
    fireEvent.click(within(await etapa('roteiro.aprovar')).getAllByRole('button')[0])
    const menu = await screen.findByTestId('menu-dono')
    fireEvent.click(within(menu).getByLabelText('Terceirizado'))
    fireEvent.change(within(menu).getByLabelText('Com quem'), { target: { value: 'Ana (edição)' } })
    fireEvent.click(within(menu).getByTestId('menu-salvar'))
    await screen.findByTestId('menu-gravado')
    fireEvent.click(screen.getByTestId('menu-fechar'))
    expect(await etapa('roteiro.aprovar')).toHaveTextContent('terceiro: Ana (edição)')
    expect(screen.getByTestId('faixa-donos-aguardando')).toHaveTextContent('a pendência só muda na lista de cada um quando o PC do Alex voltar')
  })

  it('PC ligado e já com o dono novo no snapshot: nenhuma faixa de «aguardando»', async () => {
    preparar(PESSOA_A)
    c.banco.donos.push({
      projeto: 'alpha',
      etapa: 'roteiro.aprovar',
      dono: 'person_a',
      quem: null,
      prazo_dias: null,
      responsavel: 'person_a',
      atualizado_por: PESSOA_A.id,
      atualizado_em: new Date(AGORA).toISOString(),
    })
    abrirMapa()
    const e = await waitFor(async () => {
      const x = await etapa('roteiro.aprovar')
      expect(x).toHaveAttribute('data-trocado')
      return x
    })
    expect(e).toHaveTextContent('Alex')
    // a etapa já era do Alex no padrão: trocada para ele mesmo, o dono é o mesmo (o snapshot só não sabe que ficou «trocada»)
    expect(screen.queryByTestId('faixa-donos-aguardando')).toBeNull()
  })

  it('a leitura da tabela falhou: o mapa fica como o PC o mandou e diz isso (nunca mostra «tudo padrão» no escuro)', async () => {
    preparar(PESSOA_A)
    c.falharProxima('lerDonos', new ErroNuvem('rede', 'Sem conexão com a internet. Tente de novo em instantes.', false))
    abrirMapa()
    expect(await screen.findByTestId('donos-erro-leitura')).toHaveTextContent('Sem conexão com a internet')
    expect(await etapa('roteiro.aprovar')).toHaveTextContent('Alex')
  })
})
