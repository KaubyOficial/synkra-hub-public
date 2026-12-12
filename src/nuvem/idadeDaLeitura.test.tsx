import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// «lido das fontes há N min» da lista tem de andar com o relógio e bater com a faixa do topo (relógio fixo).
vi.mock('../lib/modo.ts', () => ({ MODO_NUVEM: true }))

import type { ApInbox } from '../lib/autopilot.ts'
import { dadosExemplo, PESSOA_A } from '../dev/dadosExemplo.ts'
import { InboxBlock } from '../components/autopilot/Inbox.tsx'
import { FaixaNuvem } from '../components/nuvem/FaixaNuvem.tsx'
import { corrigir } from '../lib/nuvem/corrigir.ts'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useNuvemStore } from '../store/useNuvemStore.ts'
import { BOTOES } from '../test/autopilotFixtures.ts'

const T0 = new Date('2026-12-01T12:00:00-03:00')
const LEITURA = T0.toISOString() // o PC leu as fontes às 12:00 e depois parou

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  const base = dadosExemplo(T0.getTime())['/autopilot/inbox'] as ApInbox
  // o que o leitor devolve: a hora da LEITURA (não a do envio) em `gerado_em`
  const inbox = corrigir('/autopilot/inbox', { ...base, gerado_em: 'envio-qualquer' }, { ultimo_tick: LEITURA }) as ApInbox
  useAutopilotStore.setState({ online: true, inbox, estado: null, erro: null, botoes: BOTOES, ligarSSE: () => () => undefined })
  useNuvemStore.setState({
    status: 'ok',
    pessoa: PESSOA_A,
    pessoas: [PESSOA_A],
    conexao: true,
    aviso: null,
    // PC parado: último sinal há 20 min, leitura das 12:00
    pulso: { temBatimento: true, visto_em: new Date(T0.getTime() - 20 * 60_000).toISOString(), ultimo_tick: LEITURA, pausado: false },
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('«lido das fontes» na lista anda com o relógio e bate com a faixa', () => {
  it('com o PC parado, a lista e a faixa dizem a mesma idade (4 min) e a lista deixa de dizer «há 0 min»', () => {
    render(
      <MemoryRouter>
        <FaixaNuvem />
        <InboxBlock />
      </MemoryRouter>,
    )
    expect(document.body.textContent).toMatch(/lido das fontes há 0 min/)
    act(() => {
      vi.advanceTimersByTime(4 * 60_000)
    })
    expect(screen.getByRole('status').textContent).toMatch(/Produção lida há 4 min/)
    const lista = document.body.textContent ?? ''
    expect(lista).toMatch(/lido das fontes há 4 min/)
    expect(lista).not.toMatch(/lido das fontes há 0 min/)
  })
})
