import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import type { ApComTerceiro, ApInbox, ApItem } from '../../lib/autopilot.ts'
import { inboxComDonos } from '../../dev/refletirDonos.ts'
import type { LinhaDono } from '../../lib/donos.ts'
import { item } from '../../test/autopilotFixtures.ts'
import { ComTerceiros, fraseDoPrazo, frasePrazoDias } from './ComTerceiros.tsx'
import { InboxBlock } from './Inbox.tsx'

/**
 * Story 09.3 — a lista «Com terceiros» (Início e «Empresa»), a linha «Cobrar <quem>: <item>» e a parada do automático. Os dados
 * (dias, prazo, vencido, de quem é a cobrança) vêm prontos do PC; aqui se confere o que a tela escreve com eles.
 */

const AGORA = Date.parse('2026-12-10T12:00:00-03:00')
const dias = (n: number) => new Date(AGORA - n * 86_400_000).toISOString()

const T = (over: Partial<ApComTerceiro> = {}): ApComTerceiro => ({
  projeto: 'alpha',
  item: 'K.004',
  etapa: 'roteiro.aprovar',
  rotulo: 'Aprovar o outline',
  titulo: 'Os 10 rios',
  quem: 'Ana (edição)',
  desde: dias(3),
  dias: 3,
  prazo_dias: 5,
  vencido: false,
  responsavel: 'person_a',
  ...over,
})

const antes = () => {
  useAutopilotStore.setState({ online: true, erro: null })
}
beforeEach(antes)
afterEach(() => cleanup())

const dentro = (el: React.ReactElement) => render(<MemoryRouter>{el}</MemoryRouter>)

describe('«Com terceiros»', () => {
  it('cada linha diz o item, com quem, há quantos dias e o prazo', () => {
    dentro(<ComTerceiros lista={[T()]} />)
    const linha = screen.getByTestId('com-terceiro-K.004')
    expect(within(linha).getByTestId('com-terceiro-K.004-linha')).toHaveTextContent(
      'com Ana (edição) · há 3 dias em «Aprovar o outline» · prazo de 5 dias',
    )
    expect(linha).not.toHaveAttribute('data-vencido')
    expect(screen.queryByTestId('com-terceiro-K.004-vencido')).toBeNull()
    expect(screen.getByRole('link', { name: 'K.004' })).toHaveAttribute('href', '/a/alpha/K.004')
    expect(screen.getByRole('heading', { name: /Com terceiros/ })).toHaveTextContent('Com terceiros 1')
  })

  it('sem prazo = sem cobrança, dito por extenso; no dia da entrada «entrou hoje»', () => {
    dentro(<ComTerceiros lista={[T({ dias: 0, prazo_dias: null, quem: 'o locutor (freelancer)' })]} />)
    expect(screen.getByTestId('com-terceiro-K.004-linha')).toHaveTextContent('entrou hoje')
    expect(screen.getByTestId('com-terceiro-K.004-linha')).toHaveTextContent('sem prazo (sem cobrança)')
    expect(frasePrazoDias(1)).toBe('há 1 dia')
    expect(frasePrazoDias(null)).toBe('sem data de entrada')
    expect(fraseDoPrazo(1)).toBe('prazo de 1 dia')
  })

  it('passou do prazo: a linha avisa quem recebeu o «Cobrar»', () => {
    dentro(<ComTerceiros lista={[T({ dias: 8, vencido: true, responsavel: 'person_b' })]} />)
    expect(screen.getByTestId('com-terceiro-K.004')).toHaveAttribute('data-vencido')
    expect(screen.getByTestId('com-terceiro-K.004-vencido')).toHaveTextContent('Passou do prazo: «Cobrar Ana (edição)» está na lista de Sam.')
  })

  it('lista vazia: some no Início e diz «nada com terceiros» na Empresa', () => {
    const { container, rerender } = dentro(<ComTerceiros lista={[]} />)
    expect(container).toBeEmptyDOMElement()
    rerender(
      <MemoryRouter>
        <ComTerceiros lista={undefined} mostrarVazia />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('com-terceiros-vazio')).toHaveTextContent('Nada com terceiros agora.')
  })
})

describe('no Início (hub local): «Com terceiros», «Cobrar» e a parada do automático', () => {
  const inbox = (itens: ApItem[], com: ApComTerceiro[]): ApInbox => ({
    total: itens.length,
    gerado_em: new Date().toISOString(),
    com_terceiros: com,
    grupos: [
      {
        projeto: 'alpha',
        tipo: 'fila',
        modo: 'autonomo',
        total: itens.length,
        etapas: [{ etapa: 'roteiro.aprovar', rotulo: 'Aprovar o outline', itens }],
      },
    ],
  })

  it('a lista aparece abaixo do «Esperando» e fora da contagem', () => {
    useAutopilotStore.setState({ inbox: inbox([], [T()]) })
    dentro(<InboxBlock />)
    expect(screen.getByTestId('com-terceiros')).toBeInTheDocument()
    expect(screen.getByTestId('com-terceiro-K.004')).toBeInTheDocument()
  })

  it('«Cobrar <quem>: <item>» entra na lista de quem cobra, com os dias e o prazo', () => {
    const it = item({
      projeto: 'alpha',
      item: 'K.004',
      etapa: 'roteiro.aprovar',
      rotulo: 'Aprovar o outline',
      quem: 'Ana (edição)',
      dele: true,
      dono: 'person_a',
      cobranca: { quem: 'Ana (edição)', dias: 8, prazo_dias: 5, responsavel: 'person_a' },
    })
    useAutopilotStore.setState({ inbox: inbox([it], []) })
    dentro(<InboxBlock />)
    fireEvent.click(screen.getByTestId('ver-tudo'))
    expect(screen.getByTestId('cobrar-K.004')).toHaveTextContent('Cobrar Ana (edição): K.004 — 8 dias na etapa, o prazo era de 5')
    expect(screen.queryByTestId('terceiro-K.004')).toBeNull() // o «⏳ com …» de quem espera não repete a cobrança
  })

  it('automático que PAROU: a linha diz o motivo', () => {
    const it = item({
      projeto: 'alpha',
      item: 'K.005',
      etapa: 'roteiro.aprovar',
      rotulo: 'Aprovar o outline',
      dele: true,
      dono: 'person_a',
      parada: { origem: 'autopilot', erro: 'o claude -p saiu com rc 1' },
      auto_parou: { motivo: 'o claude -p saiu com rc 1', responsavel: 'person_a' },
    })
    useAutopilotStore.setState({ inbox: inbox([it], []) })
    dentro(<InboxBlock />)
    fireEvent.click(screen.getByTestId('ver-tudo'))
    expect(screen.getByTestId('auto-parou-K.005')).toHaveTextContent('O automático parou em K.005 — o claude -p saiu com rc 1')
  })
})

describe('o «PC» da demonstração (refletirDonos) segue a mesma regra do Python', () => {
  const linha = (over: Partial<LinhaDono> = {}): LinhaDono => ({
    projeto: 'alpha',
    etapa: 'roteiro.aprovar',
    dono: 'terceiro',
    quem: 'Ana (edição)',
    prazo_dias: 5,
    responsavel: 'person_b',
    atualizado_por: 'u1',
    atualizado_em: '2026-12-10T12:00:00Z',
    ...over,
  })
  const base = (desde: string): ApInbox => ({
    total: 1,
    gerado_em: 'x',
    grupos: [
      {
        projeto: 'alpha',
        tipo: 'fila',
        modo: 'autonomo',
        total: 1,
        etapas: [
          {
            etapa: 'roteiro.aprovar',
            rotulo: 'Aprovar o outline',
            itens: [item({ projeto: 'alpha', item: 'K.004', etapa: 'roteiro.aprovar', rotulo: 'Aprovar o outline', dele: true, dono: 'person_a', desde })],
          },
        ],
      },
    ],
  })

  it('dentro do prazo: com o terceiro, fora da conta dos dois', () => {
    const r = inboxComDonos(base(dias(3)), [linha()], AGORA)
    expect(r.por_dono).toEqual({ person_a: 0, person_b: 0, terceiro: 1 })
    expect(r.com_terceiros).toMatchObject([{ item: 'K.004', quem: 'Ana (edição)', dias: 3, prazo_dias: 5, vencido: false }])
  })

  it('passou do prazo: vira «Cobrar» do responsável (conta nele) e continua na lista, vencido', () => {
    const r = inboxComDonos(base(dias(8)), [linha()], AGORA)
    expect(r.por_dono).toEqual({ person_a: 0, person_b: 1, terceiro: 0 })
    expect(r.grupos[0].etapas[0].itens[0].cobranca).toEqual({ quem: 'Ana (edição)', dias: 8, prazo_dias: 5, responsavel: 'person_b' })
    expect(r.com_terceiros).toMatchObject([{ item: 'K.004', vencido: true, responsavel: 'person_b' }])
  })

  it('sem prazo nunca cobra; voltar ao padrão (sem linha) devolve o item ao dono de antes', () => {
    const sem = inboxComDonos(base(dias(400)), [linha({ prazo_dias: null })], AGORA)
    expect(sem.por_dono).toEqual({ person_a: 0, person_b: 0, terceiro: 1 })
    expect(sem.grupos[0].etapas[0].itens[0].cobranca).toBeNull()
    const padrao = inboxComDonos(base(dias(400)), [], AGORA)
    expect(padrao.por_dono).toEqual({ person_a: 1, person_b: 0, terceiro: 0 })
    expect(padrao.com_terceiros).toEqual([])
  })
})
