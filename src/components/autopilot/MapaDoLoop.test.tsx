import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ApGrafo } from '../../lib/autopilot.ts'
import {
  CARD_W,
  CARD_W_MIN,
  CHIP_H,
  FONTE_MIN,
  GEO_PADRAO,
  cabe,
  caixa,
  escolherLayout,
  ordemEmColuna,
  pilhas,
  posFicha,
  tamanho,
} from '../../lib/loopLayout.ts'
import { contar, lerFiltro, passa } from '../../lib/mapaFiltro.ts'
import { LoopMap } from './LoopMap.tsx'
import { LoopMapColuna } from './LoopMapColuna.tsx'
import { MapaDoLoop } from './MapaDoLoop.tsx'
import { TOQUE_LONGO_MS } from './DicaFicha.tsx'
import alpha from '../../test/grafo-alpha.json'
import gamma from '../../test/grafo-gamma.json'

const ALPHA = alpha as unknown as ApGrafo
const GAMMA = gamma as unknown as ApGrafo

function rota(el: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={['/a/x']}>
      <Routes>
        <Route path="/a/x" element={el} />
        <Route path="/a/:projeto/:item" element={<p data-testid="item-aberto">aberto</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => vi.useRealTimers())

describe('escolherLayout — o breakpoint do mapa (04.3)', () => {
  // a largura que o quadro tem a 1280 px: sem o trilho, menos a barra de rolagem, o padding da página e o do quadro
  const A_1280 = 1280 - 15 - 40 - 2 - 16

  it('tela larga: o cartão do 04.2 (96 px)', () => {
    expect(escolherLayout(1500, ALPHA.grade)).toEqual({ modo: 'linha', geo: GEO_PADRAO })
    expect(escolherLayout(tamanho(ALPHA.grade).w, ALPHA.grade)).toEqual({ modo: 'linha', geo: GEO_PADRAO })
  })

  it('1280 px: em linha, cartão encolhido mas ≥ o mínimo, e cabe sem rolar', () => {
    const l = escolherLayout(A_1280, ALPHA.grade)
    expect(l.modo).toBe('linha')
    if (l.modo !== 'linha') return
    expect(l.geo.cardW).toBeGreaterThanOrEqual(CARD_W_MIN)
    expect(l.geo.cardW).toBeLessThan(CARD_W)
    expect(tamanho(ALPHA.grade, l.geo).w).toBeLessThanOrEqual(A_1280)
  })

  it('390 px (e um tablet estreito): coluna', () => {
    expect(escolherLayout(390 - 32 - 16, ALPHA.grade).modo).toBe('coluna')
    expect(escolherLayout(900, ALPHA.grade).modo).toBe('coluna')
  })

  it('o cartão compacto não sobrepõe nada e a fonte continua ≥ 12 px', () => {
    const l = escolherLayout(1200, ALPHA.grade)
    if (l.modo !== 'linha') throw new Error('devia caber em linha')
    const ret: { x: number; y: number; w: number; h: number }[] = ALPHA.nos.map((n) => caixa(n, ALPHA.grade, l.geo))
    for (const [no, p] of pilhas(ALPHA.fichas)) {
      const c = caixa(ALPHA.nos.find((n) => n.id === no)!, ALPHA.grade, l.geo)
      for (let i = 0; i < p.visiveis.length + (p.grupo ? 1 : 0); i++) ret.push({ ...posFicha(c, i), w: c.w, h: CHIP_H })
    }
    for (let i = 0; i < ret.length; i++)
      for (let j = i + 1; j < ret.length; j++) {
        const a = ret[i]
        const b = ret[j]
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false)
      }
    const { container } = rota(<LoopMap grafo={ALPHA} geo={l.geo} />)
    const tamanhos = [...container.querySelectorAll('text')].map((t) => Number(t.getAttribute('font-size')))
    expect(Math.min(...tamanhos)).toBeGreaterThanOrEqual(FONTE_MIN)
    expect(container.querySelector('svg')!.getAttribute('width')).toBe(String(tamanho(ALPHA.grade, l.geo).w))
  })

  it('o que cabe no cartão: 96 px = o medido no 04.2; o menor cartão ainda cabe «K.007-S1»', () => {
    expect(cabe(96)).toEqual({ rotulo: 13, ator: 12, ficha: 9 })
    expect(cabe(CARD_W_MIN).ficha).toBeGreaterThanOrEqual('K.007-S1'.length)
  })

  it('o quadro escolhe sozinho pela largura medida (jsdom mede 0 → coluna)', () => {
    rota(<MapaDoLoop grafo={ALPHA} />)
    expect(screen.getByTestId('loop-map-coluna')).toBeTruthy()
    expect(screen.queryByTestId('loop-map')).toBeNull()
  })
})

describe('ordemEmColuna — o mapa do celular', () => {
  for (const g of [ALPHA, GAMMA]) {
    it(`${g.projeto}: todo nó aparece uma vez, a espinha em ordem, cada ramo depois da âncora`, () => {
      const blocos = ordemEmColuna(g)
      const ids = blocos.flatMap((b) => (b.tipo === 'no' ? [b.no.id] : b.nos.map((n) => n.no.id)))
      expect([...ids].sort()).toEqual(g.nos.map((n) => n.id).sort())
      const espinha = g.nos.filter((n) => n.y === 0).sort((a, b) => a.x - b.x).map((n) => n.id)
      expect(ids.filter((i) => espinha.includes(i))).toEqual(espinha)
      for (const r of g.ramos) {
        const iRamo = blocos.findIndex((b) => b.tipo === 'ramo' && b.ramo.id === r.id)
        const iAncora = blocos.findIndex((b) => b.tipo === 'no' && b.no.id === r.ancora)
        expect(iRamo).toBeGreaterThan(iAncora)
      }
    })
  }

  it('desvio logo abaixo da etapa de onde sai; retorno vira «volta para»', () => {
    const blocos = ordemEmColuna(ALPHA)
    const i = blocos.findIndex((b) => b.tipo === 'no' && b.no.id === 'montagem.parada')
    const antes = blocos[i - 1]
    expect(antes.tipo === 'no' && antes.no.id).toBe('montagem.rodando')
    const pub = blocos.find((b) => b.tipo === 'no' && b.no.id === 'publicar')
    expect(pub?.tipo === 'no' && pub.voltas).toContain('Falta título')
  })

  it('coluna: toda ficha está lá (visível ou no «×N»), ramo recolhível com o resumo', () => {
    const { container } = rota(<LoopMapColuna grafo={ALPHA} />)
    expect(container.querySelectorAll('[data-no]').length).toBe(ALPHA.nos.length)
    const visiveis = container.querySelectorAll('[data-ficha]').length
    expect(visiveis).toBe(ALPHA.fichas.length)
    const short = container.querySelector('details[data-ramo="short"]') as HTMLDetailsElement
    expect(short.open).toBe(true)
    expect(short.querySelector('[data-resumo-ramo]')!.textContent).toContain('1 item')
  })
})

describe('filtro do mapa (04.3)', () => {
  it('lê só os 3 valores da URL', () => {
    expect(lerFiltro('meus')).toBe('meus')
    expect(lerFiltro('parados')).toBe('parados')
    expect(lerFiltro('x')).toBeNull()
    expect(lerFiltro(null)).toBeNull()
  })

  it('passa e conta', () => {
    const f = { dele: true, rodando: false, parada: true }
    expect(passa(f, null)).toBe(true)
    expect(passa(f, 'meus')).toBe(true)
    expect(passa(f, 'rodando')).toBe(false)
    expect(contar(ALPHA.fichas)).toEqual({ meus: 5, rodando: 1, parados: 1 })
  })

  it('no mapa: as outras fichas somem e os nós sem ficha ficam apagados', () => {
    const { container } = rota(<LoopMap grafo={ALPHA} filtro="parados" />)
    expect([...container.querySelectorAll('[data-ficha]')].map((e) => e.getAttribute('data-ficha'))).toEqual(['K.006'])
    expect(container.querySelector('[data-no="montagem.parada"]')!.hasAttribute('data-apagado')).toBe(false)
    expect(container.querySelector('[data-no="roteiro.aprovar"]')!.hasAttribute('data-apagado')).toBe(true)
  })
})

describe('dica da ficha: toque longo (04.3)', () => {
  const toque = { pointerType: 'touch', clientX: 10, clientY: 10 }

  it('toque longo mostra a dica e NÃO abre o item; o link da dica abre', () => {
    vi.useFakeTimers()
    const { container } = rota(<LoopMap grafo={ALPHA} />)
    const ficha = container.querySelector('[data-ficha="K.006"]')!
    fireEvent.pointerDown(ficha, toque)
    act(() => vi.advanceTimersByTime(TOQUE_LONGO_MS + 10))
    fireEvent.pointerUp(ficha, toque)
    fireEvent.click(ficha)
    const dica = screen.getByTestId('dica-ficha')
    expect(dica.textContent).toContain('K.006')
    expect(dica.textContent).toContain('PARADO')
    expect(screen.queryByTestId('item-aberto')).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: /abrir o item/ }))
    expect(screen.getByTestId('item-aberto')).toBeTruthy()
  })

  it('toque curto abre o item direto; arrastar o dedo cancela o toque longo', () => {
    vi.useFakeTimers()
    const { container } = rota(<LoopMap grafo={ALPHA} />)
    const ficha = container.querySelector('[data-ficha="K.007"]')!
    fireEvent.pointerDown(ficha, toque)
    fireEvent.pointerMove(ficha, { ...toque, clientY: 60 })
    act(() => vi.advanceTimersByTime(TOQUE_LONGO_MS + 10))
    expect(screen.queryByTestId('dica-ficha')).toBeNull()
    fireEvent.pointerUp(ficha, toque)
    fireEvent.click(ficha)
    expect(screen.getByTestId('item-aberto')).toBeTruthy()
  })

  it('mouse: passar por cima mostra, sair esconde', () => {
    const { container } = rota(<LoopMap grafo={ALPHA} />)
    const ficha = container.querySelector('[data-ficha="K.007"]')!
    fireEvent.pointerEnter(ficha, { pointerType: 'mouse' })
    expect(screen.getByTestId('dica-ficha').textContent).toContain('rodando')
    fireEvent.pointerLeave(ficha, { pointerType: 'mouse' })
    expect(screen.queryByTestId('dica-ficha')).toBeNull()
  })
})
