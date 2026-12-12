import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ApGrafo } from '../lib/autopilot.ts'
import { miniMapa, ordenar, resumo, MINI_PONTOS } from '../lib/mapaGlobal.ts'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { fetchFalso, mapaGlobal } from '../test/autopilotFixtures.ts'
import GlobalView from './GlobalView.tsx'
import alpha from '../test/grafo-alpha.json'
import gamma from '../test/grafo-gamma.json'

const ALPHA = alpha as unknown as ApGrafo
const GAMMA = gamma as unknown as ApGrafo
const NOVE = mapaGlobal(ALPHA, GAMMA)

beforeEach(() => useAutopilotStore.setState({ ligarSSE: () => () => undefined }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('visão global — ordem e contagens (04.4)', () => {
  it('a fixture tem os 9 projetos', () => {
    expect(NOVE.map((p) => p.projeto).sort()).toEqual(
      ['delta', 'alpha', 'epsilon', 'beta', 'theta', 'omega', 'zeta', 'gamma', 'kappa'].sort(),
    )
  })

  it('mais paradas → mais esperas → nome; pausado no fim', () => {
    const ordem = ordenar(NOVE).map((p) => p.projeto)
    expect(ordem[0]).toBe('omega') // 2 paradas
    expect(ordem[1]).toBe('alpha') // 1 parada
    expect(ordem.at(-1)).toBe('kappa')
    // sem parada: delta (4 seus) antes de beta/gamma (1 seu), que vêm por nome; depois os sem nada
    expect(ordem.slice(2)).toEqual(['delta', 'beta', 'gamma', 'epsilon', 'theta', 'zeta', 'kappa'])
  })

  it('resumo: esperam você, rodando, parados', () => {
    const r = (id: string) => resumo(NOVE.find((p) => p.projeto === id)!)
    expect(r('alpha')).toEqual({ meus: 4, rodando: 1, parados: 1, pausado: false })
    expect(r('theta')).toMatchObject({ meus: 0, rodando: 1, parados: 0 })
    expect(r('kappa').pausado).toBe(true)
  })
})

describe('mini-mapa (04.4)', () => {
  const g = NOVE.find((p) => p.projeto === 'alpha')!
  it('só a espinha e os ramos (o desvio não ganha faixa); concluídos não viram ponto', () => {
    const m = miniMapa(g)
    expect(m.segmentos.length).toBe(ALPHA.nos.filter((n) => n.y >= 0).length)
    const vivos = ALPHA.fichas.filter((f) => !f.fim).length
    expect(m.pontos.length).toBe(vivos)
  })

  it('a parada do desvio «Montagem parada» cai na espinha, na coluna dela', () => {
    const m = miniMapa(g)
    const parada = m.pontos.find((p) => p.estado === 'parada')!
    const rodando = m.segmentos.find((s) => s.id === 'montagem.rodando')!
    expect(parada.y).toBeLessThan(m.segmentos.find((s) => s.id === 'short.roteiro')!.y)
    expect(Math.abs(parada.x - (rodando.x + 6))).toBeLessThan(0.01)
  })

  it(`no máximo ${MINI_PONTOS} pontos por etapa; o último vira o anel «tem mais»`, () => {
    const cheio = { ...g, fichas: Array.from({ length: 7 }, (_, i) => ({ ...ALPHA.fichas[0], item: `x${i}`, no: 'narracao', projeto: 'alpha' })) }
    const m = miniMapa(cheio)
    expect(m.pontos.length).toBe(MINI_PONTOS)
    expect(m.pontos.at(-1)!.mais).toBe(7 - (MINI_PONTOS - 1))
  })
})

describe('GlobalView (04.4)', () => {
  function abrir() {
    const { fn } = fetchFalso({ '/autopilot/mapa': { gerado_em: '', daemon: { vivo: true }, projetos: NOVE } })
    vi.stubGlobal('fetch', fn)
    return render(
      <MemoryRouter initialEntries={['/mapa']}>
        <Routes>
          <Route path="/mapa" element={<GlobalView />} />
          <Route path="/a/:projeto" element={<p data-testid="mapa-cheio">cheio</p>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('um card por projeto, na ordem; o pausado cinza com a nota de retomada', async () => {
    abrir()
    await screen.findByTestId('mapa-card-alpha')
    const cards = screen.getAllByTestId(/^mapa-card-/).map((c) => c.getAttribute('data-testid')!.replace('mapa-card-', ''))
    expect(cards).toEqual(ordenar(NOVE).map((p) => p.projeto))
    const kappa = screen.getByTestId('mapa-card-kappa')
    expect(kappa.hasAttribute('data-pausado')).toBe(true)
    expect(kappa.textContent).toContain('retomar quando o certificado sair')
    expect(within(kappa).queryByRole('img')).toBeNull()
    expect(screen.getAllByRole('img', { name: /^Mini-mapa/ }).length).toBe(8)
  })

  it('contagens e a espera mais antiga; o total no topo', async () => {
    abrir()
    const c = await screen.findByTestId('contagens-alpha')
    expect(c.textContent).toContain('4 esperam você')
    expect(c.textContent).toContain('1 rodando')
    expect(c.textContent).toContain('1 parados')
    expect(screen.getByTestId('mapa-card-omega').textContent).toMatch(/espera mais antiga há \d+ d/)
    const total = NOVE.reduce((t, p) => t + resumo(p).meus, 0)
    expect(screen.getByTestId('mapa-total').textContent).toContain(`${total} esperam você`)
    expect(screen.getByTestId('mapa-total').textContent).toContain('9 projetos')
  })

  it('o card leva ao mapa cheio do projeto', async () => {
    abrir()
    const card = await screen.findByTestId('mapa-card-alpha')
    expect(card.getAttribute('href')).toBe('/a/alpha')
  })
})
