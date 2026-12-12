import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ApGrafo } from '../../lib/autopilot.ts'
import { sobreporDonos } from '../../lib/donos.ts'
import { LoopMap } from './LoopMap.tsx'
import { LoopMapColuna } from './LoopMapColuna.tsx'
import alpha from '../../test/grafo-alpha.json'

const ALPHA = alpha as unknown as ApGrafo

// Story 09.2 — o clique na ETAPA (mapa SVG e coluna do celular) abre o menu de dono; o «×N» e a ficha seguem como eram.
describe('clique na etapa → onDono', () => {
  it('mapa SVG: clique e Enter na etapa chamam onDono com o id; sem onDono a etapa chama onNo, como antes', () => {
    const onDono = vi.fn()
    const onNo = vi.fn()
    const { container, rerender } = render(
      <MemoryRouter>
        <LoopMap grafo={ALPHA} onNo={onNo} onDono={onDono} />
      </MemoryRouter>,
    )
    const g = container.querySelector('[data-no="roteiro.aprovar"]') as SVGGElement
    fireEvent.click(g)
    fireEvent.keyDown(g, { key: 'Enter' })
    expect(onDono.mock.calls).toEqual([['roteiro.aprovar'], ['roteiro.aprovar']])
    expect(onNo).not.toHaveBeenCalled()
    rerender(
      <MemoryRouter>
        <LoopMap grafo={ALPHA} onNo={onNo} />
      </MemoryRouter>,
    )
    fireEvent.click(container.querySelector('[data-no="roteiro.aprovar"]') as SVGGElement)
    expect(onNo).toHaveBeenCalledWith('roteiro.aprovar')
  })

  it('coluna do celular: tocar na etapa chama onDono; o «×N» continua chamando onNo', () => {
    const onDono = vi.fn()
    const onNo = vi.fn()
    const muitos: ApGrafo = {
      ...ALPHA,
      fichas: [
        ...ALPHA.fichas,
        ...Array.from({ length: 8 }, (_, i) => ({ ...ALPHA.fichas[0], item: `K.9${i}`, no: 'roteiro.aprovar' })),
      ],
    }
    const { container } = render(
      <MemoryRouter>
        <LoopMapColuna grafo={muitos} onNo={onNo} onDono={onDono} />
      </MemoryRouter>,
    )
    fireEvent.click(container.querySelector('[data-no="titulo"] > button') as HTMLButtonElement)
    expect(onDono).toHaveBeenCalledWith('titulo')
    fireEvent.click(container.querySelector('[data-grupo="roteiro.aprovar"]') as HTMLButtonElement)
    expect(onNo).toHaveBeenCalledWith('roteiro.aprovar')
    expect(onDono).toHaveBeenCalledTimes(1)
  })

  it('a etapa trocada mostra a marca, o «trocado por…» e o aviso do automático no mapa em linha e na coluna', () => {
    const g: ApGrafo = {
      ...ALPHA,
      modo: 'observar',
      nos: ALPHA.nos.map((n) => (n.id === 'roteiro.pesquisa' ? { ...n, pode_auto: true } : n)),
    }
    const { grafo } = sobreporDonos(
      g,
      [
        { projeto: 'alpha', etapa: 'roteiro.aprovar', dono: 'person_b', quem: null, prazo_dias: null, responsavel: 'person_a', atualizado_por: 'u1', atualizado_em: '2026-12-02T17:03:00Z' },
        { projeto: 'alpha', etapa: 'roteiro.pesquisa', dono: 'auto', quem: null, prazo_dias: null, responsavel: 'person_a', atualizado_por: 'u1', atualizado_em: '2026-12-02T17:03:00Z' },
      ],
      { nomes: { u1: 'Alex' } },
    )
    const linha = render(
      <MemoryRouter>
        <LoopMap grafo={grafo} />
      </MemoryRouter>,
    )
    const no = linha.container.querySelector('[data-no="roteiro.aprovar"]') as SVGGElement
    expect(no).toHaveAttribute('data-trocado')
    expect(no.querySelector('[data-marca-troca]')).not.toBeNull()
    expect(no.querySelector('title')?.textContent).toContain('trocado por Alex em 02/12 14:03')
    expect(linha.container.querySelector('[data-no="roteiro.pesquisa"] title')?.textContent).toContain(
      'automático, mas não dispara: projeto em observar',
    )
    expect(linha.container.querySelector('[data-no="titulo"]')).not.toHaveAttribute('data-trocado')
    linha.unmount()

    const col = render(
      <MemoryRouter>
        <LoopMapColuna grafo={grafo} />
      </MemoryRouter>,
    )
    expect(col.container.querySelector('[data-no="roteiro.aprovar"] [data-testid="no-troca"]')).toHaveTextContent(
      'trocado por Alex em 02/12 14:03',
    )
    expect(col.container.querySelector('[data-no="roteiro.pesquisa"] [data-testid="no-aviso-auto"]')).toHaveTextContent(
      'automático, mas não dispara: projeto em observar',
    )
  })
})
