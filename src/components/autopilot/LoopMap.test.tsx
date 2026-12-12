import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { LoopMap } from './LoopMap.tsx'
import type { ApGrafo } from '../../lib/autopilot.ts'
import { CARD_W, CHIP_H, FONTE_MIN, caixa, caminho, pilhas, posFicha, quebrar, tamanho } from '../../lib/loopLayout.ts'
import alpha from '../../test/grafo-alpha.json'
import gamma from '../../test/grafo-gamma.json'

const ALPHA = alpha as unknown as ApGrafo
const GAMMA = gamma as unknown as ApGrafo

function desenhar(g: ApGrafo, onNo?: (id: string) => void) {
  return render(
    <MemoryRouter initialEntries={['/a/x']}>
      <Routes>
        <Route path="/a/x" element={<LoopMap grafo={g} onNo={onNo} />} />
        <Route path="/a/:projeto/:item" element={<p data-testid="item-aberto">aberto</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** O SVG sem os <title> (levam "há N d" e a hora local: mudam com o relógio e o fuso). */
function svgEstavel(container: HTMLElement): string {
  const svg = container.querySelector('svg')!.cloneNode(true) as SVGElement
  svg.querySelectorAll('title').forEach((t) => t.remove())
  return svg.outerHTML
}

/**
 * O `aria-label` da ficha também leva "desde há N h": o snapshot roda com o relógio parado num instante fixo
 * (hora local, como as fixtures) — sem isso ele quebra sozinho com o passar das horas.
 */
function comRelogioParado(fn: () => void) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-31T19:00:00'))
  try {
    fn()
  } finally {
    vi.useRealTimers()
  }
}

describe('LoopMap — render SVG (04.2)', () => {
  it('snapshot: canal com ramo short (alpha)', () => {
    comRelogioParado(() => {
      const { container } = desenhar(ALPHA)
      expect(svgEstavel(container)).toMatchSnapshot()
    })
  })

  it('snapshot: canal sem short (gamma)', () => {
    comRelogioParado(() => {
      const { container } = desenhar(GAMMA)
      expect(svgEstavel(container)).toMatchSnapshot()
    })
  })

  it('um cartão por nó, colorido pelo ator do registro', () => {
    const { container } = desenhar(ALPHA)
    expect(container.querySelectorAll('[data-no]').length).toBe(ALPHA.nos.length)
    expect(container.querySelector('[data-no="roteiro.aprovar"]')!.getAttribute('data-ator')).toBe('humano')
    expect(container.querySelector('[data-no="narracao"]')!.getAttribute('data-ator')).toBe('codigo')
    expect(container.querySelector('[data-no="concluido"]')!.getAttribute('data-ator')).toBe('fim')
  })

  it('sem ramo short no canal sem shorts', () => {
    const { container } = desenhar(GAMMA)
    expect(container.querySelector('[data-no="short.ok"]')).toBeNull()
    expect(container.querySelector('[data-no="comunidade.gate"]')).not.toBeNull()
  })

  it('setas: retorno pontilhado, ramo pontilhado fino', () => {
    const { container } = desenhar(ALPHA)
    const tipos = [...container.querySelectorAll('[data-aresta]')].map((p) => p.getAttribute('data-aresta'))
    expect(tipos.filter((t) => t === 'ramo').length).toBe(2)
    expect(tipos).toContain('retorno')
    expect(tipos.length).toBe(ALPHA.arestas.length)
  })

  it('fichas: até 3 por nó; acima disso 2 + "×N"', () => {
    const { container } = desenhar(ALPHA)
    expect(container.querySelector('[data-ficha="K.007"]')).not.toBeNull()
    expect(container.querySelector('[data-grupo="concluido"]')!.textContent).toContain('×5')
    const noConcluido = ALPHA.fichas.filter((f) => f.no === 'concluido').map((f) => f.item)
    const visiveis = noConcluido.filter((i) => container.querySelector(`[data-ficha="${i}"]`))
    expect(visiveis.length).toBe(2)
  })

  it('job vivo pulsa; parada = borda vermelha', () => {
    const { container } = desenhar(ALPHA)
    expect(container.querySelector('[data-no="roteiro.escrita"] [data-pulsa]')).not.toBeNull()
    expect(container.querySelector('[data-no="roteiro.aprovar"] [data-pulsa]')).toBeNull()
    const rect = container.querySelectorAll('[data-no="montagem.parada"] rect')
    expect([...rect].some((r) => r.getAttribute('stroke') === 'var(--parada)')).toBe(true)
  })

  it('clique na ficha abre o item; clique no nó avisa a tela', () => {
    const onNo = vi.fn()
    const { container } = desenhar(ALPHA, onNo)
    fireEvent.click(container.querySelector('[data-no="roteiro.aprovar"]')!)
    expect(onNo).toHaveBeenCalledWith('roteiro.aprovar')
    fireEvent.click(container.querySelector('[data-ficha="K.005"]')!)
    expect(screen.getByTestId('item-aberto')).toBeTruthy()
  })

  it('nenhuma fonte abaixo de 12 px (o SVG é desenhado em escala 1)', () => {
    const { container } = desenhar(ALPHA)
    const tamanhos = [...container.querySelectorAll('text')].map((t) => Number(t.getAttribute('font-size')))
    expect(Math.min(...tamanhos)).toBeGreaterThanOrEqual(FONTE_MIN)
    expect(container.querySelector('svg')!.getAttribute('width')).toBe(String(tamanho(ALPHA.grade).w))
  })
})

describe('loopLayout — geometria', () => {
  it('nenhum cartão nem ficha sobrepõe outro', () => {
    for (const g of [ALPHA, GAMMA]) {
      const caixas = g.nos.map((n) => caixa(n, g.grade))
      const ret: { x: number; y: number; w: number; h: number }[] = [...caixas]
      for (const [no, p] of pilhas(g.fichas)) {
        const c = caixa(g.nos.find((n) => n.id === no)!, g.grade)
        for (let i = 0; i < p.visiveis.length + (p.grupo ? 1 : 0); i++) ret.push({ ...posFicha(c, i), w: CARD_W, h: CHIP_H })
      }
      for (let i = 0; i < ret.length; i++)
        for (let j = i + 1; j < ret.length; j++) {
          const a = ret[i]
          const b = ret[j]
          const sobrepoe = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
          expect(sobrepoe, `${g.projeto}: ${i} × ${j}`).toBe(false)
        }
    }
  })

  it('tudo dentro do quadro', () => {
    const { w, h } = tamanho(ALPHA.grade)
    for (const n of ALPHA.nos) {
      const c = caixa(n, ALPHA.grade)
      expect(c.x >= 0 && c.y >= 0 && c.x + c.w <= w && c.y + c.h <= h).toBe(true)
    }
  })

  it('aresta na mesma linha: vizinho = reta; pulo/volta = pela faixa de cima', () => {
    const g = ALPHA.grade
    const a = caixa({ x: 0, y: 0 }, g)
    const b = caixa({ x: 1, y: 0 }, g)
    const c = caixa({ x: 5, y: 0 }, g)
    expect(caminho({ tipo: 'principal' }, a, b)).toMatch(/^M[\d.]+,[\d.]+ L/)
    expect(caminho({ tipo: 'principal' }, a, c)).toContain(`V${a.y - 8}`)
    expect(caminho({ tipo: 'retorno' }, c, a)).toContain(`V${a.y - 16}`)
    expect(caminho({ tipo: 'principal' }, a, caixa({ x: 2, y: 1 }, g))).toContain(' C')
  })

  it('quebra o rótulo em 2 linhas com "…"', () => {
    expect(quebrar('Pesquisa (dossiê)')).toEqual(['Pesquisa', '(dossiê)'])
    expect(quebrar('No ar')).toEqual(['No ar'])
    const l = quebrar('Postagem (títulos, SEO, Doc de fontes)')
    expect(l.length).toBe(2)
    expect(l[1].endsWith('…')).toBe(true)
    expect(l.every((x) => x.length <= 14)).toBe(true)
    expect(quebrar('Supercalifragilisticexpialidocious')[0].length).toBe(14)
  })

  it('pilha: parada e rodando primeiro', () => {
    const p = pilhas(ALPHA.fichas)
    expect(p.get('roteiro.aprovar')!.visiveis.map((f) => f.item)).toEqual(['K.004', 'K.005'])
  })
})
