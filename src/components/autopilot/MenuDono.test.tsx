import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ApNo } from '../../lib/autopilot.ts'
import { SEM_DONOS, type DonosUso, type LinhaDono } from '../../lib/donos.ts'
import { MenuDono } from './MenuDono.tsx'

const no = (over: Partial<ApNo> = {}): ApNo => ({
  id: 'roteiro.aprovar',
  rotulo: 'Aprovar o outline',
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

const GRAFO = { projeto: 'alpha', modo: 'autonomo' as const, ramos: [] }
const CANAIS = ['delta', 'alpha', 'epsilon', 'beta', 'zeta', 'gamma']

const linha = (over: Partial<LinhaDono> = {}): LinhaDono => ({
  projeto: 'alpha',
  etapa: 'roteiro.aprovar',
  dono: 'person_b',
  quem: null,
  prazo_dias: null,
  responsavel: 'person_a',
  atualizado_por: 'uuid-person_a',
  atualizado_em: '2026-12-02T17:03:00Z',
  ...over,
})

function donos(over: Partial<DonosUso> = {}): DonosUso {
  return {
    ...SEM_DONOS,
    linhas: [],
    nomes: { 'uuid-person_a': 'Alex', 'uuid-person_b': 'Sam' },
    gravar: vi.fn(async () => ({ ok: true as const })),
    voltarAoPadrao: vi.fn(async () => ({ ok: true as const })),
    ...over,
  }
}

function abrir(n: ApNo, d: DonosUso, extra: Partial<React.ComponentProps<typeof MenuDono>> = {}) {
  const onFechar = vi.fn()
  render(<MenuDono no={n} grafo={GRAFO} canais={[]} donos={d} onFechar={onFechar} {...extra} />)
  return { onFechar }
}

const radios = () => screen.getAllByRole('radio', { hidden: false }).map((r) => (r as HTMLInputElement).value)

describe('MenuDono — o menu por tipo de etapa', () => {
  it('gate humano sem botão automático: Alex · Sam · Terceirizado, e UMA linha explica por que não há Automático', () => {
    abrir(no(), donos())
    expect(screen.getByRole('dialog', { name: /De quem é «Aprovar o outline»\?/ })).toBeInTheDocument()
    expect(radios()).toEqual(['person_a', 'person_b', 'terceiro'])
    expect(screen.queryByTestId('menu-escolha-auto')).toBeNull()
    expect(screen.getByTestId('menu-sem-auto')).toHaveTextContent(
      'Automático não vale aqui: este é um gate de uma pessoa sem botão automático no registro.',
    )
    expect(screen.getByTestId('menu-dono-atual')).toHaveTextContent('Dono agora: Alex')
  })

  it('etapa de IA com ação: as 4 escolhas e nenhuma linha de «por quê»', () => {
    abrir(no({ id: 'roteiro.pesquisa', ator: 'ia', gate: false, pode_auto: true }), donos())
    expect(radios()).toEqual(['person_a', 'person_b', 'terceiro', 'auto'])
    expect(screen.queryByTestId('menu-sem-auto')).toBeNull()
    expect(screen.getByTestId('menu-escolha-auto')).toHaveTextContent('Automático (roda sozinho)')
  })

  it('«Automático» em projeto em observar: o menu avisa que não dispara (e não liga nada)', () => {
    abrir(no({ ator: 'ia', gate: false, pode_auto: true }), donos(), { grafo: { ...GRAFO, modo: 'observar' } })
    expect(screen.queryByTestId('menu-aviso-auto')).toBeNull()
    fireEvent.click(screen.getByLabelText(/Automático/))
    expect(screen.getByTestId('menu-aviso-auto')).toHaveTextContent('automático, mas não dispara: projeto em observar')
  })

  it('automático com o daemon pausado: a frase do daemon', () => {
    abrir(no({ ator: 'codigo', gate: false, pode_auto: true }), donos({ daemonPausado: true }))
    fireEvent.click(screen.getByLabelText(/Automático/))
    expect(screen.getByTestId('menu-aviso-auto')).toHaveTextContent('automático, mas não dispara: daemon pausado')
  })

  it('etapa final: sem escolhas, diz que ninguém espera nela', () => {
    abrir(no({ ator: null, fim: true, gate: false }), donos())
    expect(screen.getByTestId('menu-sem-dono')).toHaveTextContent('etapa final')
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByTestId('menu-salvar')).toBeNull()
  })

  it('etapa trocada: mostra «trocado por <nome> em <data>» e abre com a escolha atual marcada', () => {
    abrir(no(), donos({ linhas: [linha()] }))
    expect(screen.getByTestId('menu-dono-atual')).toHaveTextContent('Dono agora: Sam')
    expect(screen.getByTestId('menu-dono-trocado')).toHaveTextContent('trocado por Alex em 02/12 14:03')
    expect((screen.getByLabelText('Sam') as HTMLInputElement).checked).toBe(true)
  })

  it('«Voltar ao padrão» só liga quando há troca; chama voltarAoPadrao e mostra quando a pendência muda', async () => {
    const d = donos()
    const { unmount } = render(<MenuDono no={no()} grafo={GRAFO} canais={[]} donos={d} onFechar={() => undefined} />)
    expect(screen.getByTestId('menu-padrao')).toBeDisabled()
    unmount()

    const d2 = donos({ linhas: [linha()] })
    abrir(no(), d2)
    const botao = screen.getByTestId('menu-padrao')
    expect(botao).toBeEnabled()
    fireEvent.click(botao)
    await waitFor(() => expect(screen.getByTestId('menu-gravado')).toBeInTheDocument())
    expect(d2.voltarAoPadrao).toHaveBeenCalledWith(['alpha'], 'roteiro.aprovar')
    expect(screen.getByTestId('menu-gravado')).toHaveTextContent('em até 2 minutos')
    expect(screen.getByTestId('menu-gravado')).toHaveTextContent('com o PC desligado, quando ele voltar')
  })

  it('trocar para Sam manda SÓ o pedido (projeto, etapa, dono, responsável) e fecha o ciclo com a frase', async () => {
    const d = donos({ eu: 'person_b' })
    abrir(no(), d)
    expect((screen.getByTestId('menu-responsavel') as HTMLSelectElement).value).toBe('person_b')   // quem está trocando
    fireEvent.click(screen.getByLabelText('Sam'))
    fireEvent.click(screen.getByTestId('menu-salvar'))
    await waitFor(() => expect(d.gravar).toHaveBeenCalledTimes(1))
    expect(d.gravar).toHaveBeenCalledWith({
      projetos: ['alpha'],
      etapa: 'roteiro.aprovar',
      dono: 'person_b',
      quem: null,
      prazo_dias: null,
      responsavel: 'person_b',
    })
    await waitFor(() => expect(screen.getByTestId('menu-gravado')).toBeInTheDocument())
  })

  it('terceirizado: pede «com quem» e «prazo em dias»; sem o nome o Salvar fica desligado; prazo vazio = sem cobrança', async () => {
    const d = donos()
    abrir(no(), d)
    fireEvent.click(screen.getByLabelText('Terceirizado'))
    expect(screen.getByLabelText('Com quem')).toBeInTheDocument()
    expect(screen.getByLabelText('Prazo em dias')).toBeInTheDocument()
    expect(screen.getByTestId('menu-salvar')).toBeDisabled()
    expect(screen.getByTestId('menu-recusa')).toHaveTextContent(/com quem/)
    fireEvent.change(screen.getByLabelText('Com quem'), { target: { value: 'Ana (edição)' } })
    expect(screen.getByTestId('menu-salvar')).toBeEnabled()
    fireEvent.change(screen.getByLabelText('Prazo em dias'), { target: { value: '400' } })
    expect(screen.getByTestId('menu-salvar')).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Prazo em dias'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('menu-salvar'))
    await waitFor(() => expect(d.gravar).toHaveBeenCalled())
    expect(d.gravar).toHaveBeenCalledWith(expect.objectContaining({ dono: 'terceiro', quem: 'Ana (edição)', prazo_dias: null }))
  })

  it('prazo digitado vai como número', async () => {
    const d = donos()
    abrir(no(), d)
    fireEvent.click(screen.getByLabelText('Terceirizado'))
    fireEvent.change(screen.getByLabelText('Com quem'), { target: { value: 'Ana' } })
    fireEvent.change(screen.getByLabelText('Prazo em dias'), { target: { value: '7' } })
    fireEvent.click(screen.getByTestId('menu-salvar'))
    await waitFor(() => expect(d.gravar).toHaveBeenCalledWith(expect.objectContaining({ prazo_dias: 7 })))
  })

  it('sem rede a gravação falha: o menu diz que NÃO deu e fica aberto, sem a frase de sucesso', async () => {
    const d = donos({ gravar: vi.fn(async () => ({ ok: false as const, motivo: 'Sem conexão com a internet: não deu para gravar a troca.' })) })
    abrir(no(), d)
    fireEvent.click(screen.getByLabelText('Sam'))
    fireEvent.click(screen.getByTestId('menu-salvar'))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Sem conexão com a internet'))
    expect(screen.queryByTestId('menu-gravado')).toBeNull()
    expect(screen.getByTestId('menu-salvar')).toBeEnabled()          // dá para tentar de novo
  })

  it('Esc e o fundo fecham', () => {
    const { onFechar } = abrir(no(), donos())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onFechar).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(screen.getByTestId('menu-dono-fundo'))
    expect(onFechar).toHaveBeenCalledTimes(2)
  })
})

describe('MenuDono — o modelo `_fila`: «este canal» ou «os 6 canais»', () => {
  it('só aparece nos canais do modelo (2 ou mais); mostra a contagem que veio do registro', () => {
    abrir(no(), donos(), { canais: CANAIS })
    expect(screen.getByTestId('menu-escopo')).toHaveTextContent('só este canal (alpha)')
    expect(screen.getByTestId('menu-escopo')).toHaveTextContent('os 6 canais')
  })

  it('sem canais (projeto fora do modelo) ou um só: nenhuma escolha de escopo', () => {
    const { unmount } = render(<MenuDono no={no({ projeto: 'omega' })} grafo={GRAFO} canais={[]} donos={donos()} onFechar={() => undefined} />)
    expect(screen.queryByTestId('menu-escopo')).toBeNull()
    unmount()
    render(<MenuDono no={no()} grafo={GRAFO} canais={['alpha']} donos={donos()} onFechar={() => undefined} />)
    expect(screen.queryByTestId('menu-escopo')).toBeNull()
  })

  it('«os 6 canais» grava uma linha por projeto (a lista inteira vai no pedido)', async () => {
    const d = donos()
    abrir(no(), d, { canais: CANAIS })
    fireEvent.click(screen.getByLabelText('os 6 canais'))
    fireEvent.click(screen.getByLabelText('Sam'))
    fireEvent.click(screen.getByTestId('menu-salvar'))
    await waitFor(() => expect(d.gravar).toHaveBeenCalled())
    expect(d.gravar).toHaveBeenCalledWith(expect.objectContaining({ projetos: CANAIS, etapa: 'roteiro.aprovar', dono: 'person_b' }))
  })

  it('«este canal» (o padrão do menu) grava só o projeto do mapa', async () => {
    const d = donos()
    abrir(no(), d, { canais: CANAIS })
    fireEvent.click(screen.getByLabelText('Sam'))
    fireEvent.click(screen.getByTestId('menu-salvar'))
    await waitFor(() => expect(d.gravar).toHaveBeenCalledWith(expect.objectContaining({ projetos: ['alpha'] })))
  })

  it('«Voltar ao padrão» também respeita o escopo', async () => {
    const d = donos({ linhas: [linha()] })
    abrir(no(), d, { canais: CANAIS })
    fireEvent.click(screen.getByLabelText('os 6 canais'))
    fireEvent.click(screen.getByTestId('menu-padrao'))
    await waitFor(() => expect(d.voltarAoPadrao).toHaveBeenCalledWith(CANAIS, 'roteiro.aprovar'))
  })
})
