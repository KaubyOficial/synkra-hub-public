import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { ContagensTabela } from './Inbox.tsx'
import { AvisoDeRitmo } from './Pecas.tsx'
import { contarInbox } from '../../lib/pessoa.ts'
import type { ApEstado, ApInbox, ApProjeto } from '../../lib/autopilot.ts'

/** Épico 10 · 10.3: o aviso de ritmo aparece no cartão do canal e fica FORA da contagem de pendências. */

afterEach(cleanup)

const zero = { total: 0, humano: 0, ia: 0, codigo: 0, terceiro: 0, parados: 0, fim: 0 }

function proj(over: Partial<ApProjeto>): ApProjeto {
  return {
    id: 'x', tipo: 'fila', slug: null, modo: 'observar', inativo: null, erro: null, avisos: [], contagens: zero,
    rodando: [], mais_antigo_dele: null, ...over,
  }
}

const TEXTO = 'ALPHA: faltam 7 publicações para a meta de dezembro e o ritmo dos últimos 14 dias (1) não fecha até 31/12'

function estado(projetos: ApProjeto[]): ApEstado {
  return { versao: 1, gerado_em: '2026-12-02T19:00:00-03:00', daemon: { vivo: true, ultimo_tick: null, pausado: false }, projetos } as ApEstado
}

describe('aviso de ritmo no cartão do canal', () => {
  it('a linha do canal mostra a frase; o canal sem aviso não mostra nada', () => {
    useAutopilotStore.setState({
      estado: estado([proj({ id: 'alpha', ritmo: [{ canal: 'alpha', texto: TEXTO }] }), proj({ id: 'beta' }), proj({ id: 'gamma', ritmo: null })]),
    })
    render(
      <MemoryRouter>
        <ContagensTabela />
      </MemoryRouter>,
    )
    const aviso = screen.getByTestId('ritmo-alpha')
    expect(within(aviso).getByTestId('ritmo-alpha-alpha').textContent).toContain(TEXTO)
    expect(screen.queryByTestId('ritmo-beta')).toBeNull()
    expect(screen.queryByTestId('ritmo-gamma')).toBeNull()
  })

  it('a Omega mostra uma frase por canal com aviso (DE, IT…)', () => {
    render(
      <AvisoDeRitmo
        projeto="omega"
        ritmo={[
          { canal: 'omega_de', texto: 'Omega: faltam 3 publicações…' },
          { canal: 'omega_it', texto: 'Omega: faltam 2 publicações…' },
        ]}
      />,
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByTestId('ritmo-omega-omega_it')).toBeTruthy()
  })

  it('sem aviso (ausente, null ou lista vazia) não desenha nada', () => {
    for (const ritmo of [undefined, null, []]) {
      const { container, unmount } = render(<AvisoDeRitmo projeto="alpha" ritmo={ritmo} />)
      expect(container.innerHTML).toBe('')
      unmount()
    }
  })

  it('não entra na contagem: o aviso é só texto, o inbox e a coluna «esperam» seguem os de sempre', () => {
    useAutopilotStore.setState({
      estado: estado([proj({ id: 'alpha', ritmo: [{ canal: 'alpha', texto: TEXTO }], contagens: { ...zero, total: 3, humano: 0 } })]),
      inbox: { total: 0, gerado_em: '2026-12-02T19:00:00-03:00', grupos: [] } as ApInbox,
    })
    const { container } = render(
      <MemoryRouter>
        <ContagensTabela />
      </MemoryRouter>,
    )
    // a coluna «esperam você» da linha do canal é o 0 do PC (não 1 por causa do aviso)
    const celulas = container.querySelectorAll('tbody tr td')
    expect(celulas[1].textContent).toBe('0')
    expect(contarInbox({ total: 0, gerado_em: '', grupos: [] } as ApInbox).total).toBe(0)
  })
})
