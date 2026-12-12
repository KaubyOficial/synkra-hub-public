import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { desde, type ApFicha } from '../../lib/autopilot.ts'
import { ganchos } from '../../lib/nuvem/ganchos.ts'
import { donoDe, palavraDoDono } from '../../lib/pessoa.ts'

/** Quanto o dedo fica parado na ficha para virar «toque longo» (o padrão dos celulares fica entre 400 e 500 ms). */
export const TOQUE_LONGO_MS = 450
/** Mexer o dedo mais que isto cancela o toque longo (é rolagem, não toque). */
const TOLERANCIA_PX = 10

export function linkDaFicha(f: Pick<ApFicha, 'projeto' | 'item'>) {
  return `/a/${encodeURIComponent(f.projeto)}/${encodeURIComponent(f.item)}`
}

interface Dica {
  f: ApFicha
  rotulo: string
  /** a caixa da ficha na tela, para a dica ficar logo abaixo (ou acima, se não couber) */
  ancora: { left: number; top: number; bottom: number; width: number }
  toque: boolean
}

/**
 * 04.3 — a dica da ficha: passar o mouse (ou focar pelo teclado) mostra; no celular, o toque longo mostra e o
 * toque seguinte fora fecha. O clique normal continua abrindo o item; o clique que encerra um toque longo não.
 */
export function useDicaFicha() {
  const [dica, setDica] = useState<Dica | null>(null)
  const timer = useRef<number | null>(null)
  const inicio = useRef<{ x: number; y: number } | null>(null)
  const longo = useRef(false)

  const parar = () => {
    if (timer.current != null) window.clearTimeout(timer.current)
    timer.current = null
    inicio.current = null
  }
  const fechar = useCallback(() => setDica(null), [])

  useEffect(() => parar, [])
  // a dica do toque longo fecha no próximo toque fora dela ou quando a tela rola
  useEffect(() => {
    if (!dica?.toque) return
    const fora = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.('[data-dica-ficha]')) setDica(null)
    }
    const t = window.setTimeout(() => document.addEventListener('pointerdown', fora), 0)
    window.addEventListener('scroll', fechar, true)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('pointerdown', fora)
      window.removeEventListener('scroll', fechar, true)
    }
  }, [dica, fechar])

  function ancoraDe(el: Element) {
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, bottom: r.bottom, width: r.width }
  }

  /** Os eventos que a ficha (SVG ou HTML) espalha; `abrir` = o clique normal (navega). */
  function eventos(f: ApFicha, rotulo: string, abrir: () => void) {
    return {
      onPointerEnter: (e: RPointerEvent<Element>) => {
        if (e.pointerType === 'mouse') setDica({ f, rotulo, ancora: ancoraDe(e.currentTarget), toque: false })
      },
      onPointerLeave: (e: RPointerEvent<Element>) => {
        if (e.pointerType === 'mouse') setDica((d) => (d && !d.toque ? null : d))
      },
      onPointerDown: (e: RPointerEvent<Element>) => {
        longo.current = false
        if (e.pointerType === 'mouse') return
        parar()
        inicio.current = { x: e.clientX, y: e.clientY }
        const el = e.currentTarget
        timer.current = window.setTimeout(() => {
          longo.current = true
          timer.current = null
          setDica({ f, rotulo, ancora: ancoraDe(el), toque: true })
          navigator.vibrate?.(10)
        }, TOQUE_LONGO_MS)
      },
      onPointerMove: (e: RPointerEvent<Element>) => {
        const i = inicio.current
        if (i && Math.hypot(e.clientX - i.x, e.clientY - i.y) > TOLERANCIA_PX) parar()
      },
      onPointerUp: parar,
      onPointerCancel: parar,
      // Android abre o menu do navegador no toque longo; aqui o toque longo é nosso
      onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
      // foco pelo teclado mostra; o foco que o toque dá de brinde não apaga a dica do toque longo
      onFocus: (e: { currentTarget: Element }) => {
        if (!focoDeTeclado(e.currentTarget)) return
        const ancora = ancoraDe(e.currentTarget)
        setDica((d) => (d?.toque ? d : { f, rotulo, ancora, toque: false }))
      },
      onBlur: () => setDica((d) => (d && !d.toque ? null : d)),
      onClick: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
        e.stopPropagation()
        if (longo.current) {
          // o dedo saiu depois do toque longo: a dica fica aberta, não navega
          e.preventDefault()
          longo.current = false
          return
        }
        setDica(null)
        abrir()
      },
    }
  }

  return { dica, fechar, eventos }
}

function focoDeTeclado(el: Element): boolean {
  try {
    return el.matches(':focus-visible')
  } catch {
    return true
  }
}

const LARGURA = 260

/** A caixa da dica (fora do SVG, por cima de tudo). */
export function DicaFicha({ dica, onFechar }: { dica: Dica | null; onFechar: () => void }) {
  const olhar = ganchos.useOlhar()
  if (!dica) return null
  const { f, rotulo, ancora, toque } = dica
  const d = desde(f.desde)
  const vw = window.innerWidth
  const vh = window.innerHeight
  const left = Math.max(8, Math.min(ancora.left + ancora.width / 2 - LARGURA / 2, vw - LARGURA - 8))
  const embaixo = ancora.bottom + 6
  const style: React.CSSProperties =
    embaixo + 150 > vh
      ? { left, bottom: Math.max(8, vh - ancora.top + 6), width: LARGURA }
      : { left, top: embaixo, width: LARGURA }
  return createPortal(
    <div
      role="tooltip"
      data-dica-ficha=""
      data-testid="dica-ficha"
      className="fixed z-50 rounded-lg border border-border bg-surface p-3 text-sm shadow-xl"
      style={style}
    >
      <p className="font-mono font-semibold">{f.item}</p>
      {f.titulo && <p className="mt-0.5">{f.titulo}</p>}
      <p className="mt-1 text-xs text-muted">{rotulo}</p>
      {d.texto && (
        <p className="text-xs text-muted">
          desde {d.hora} ({d.texto})
        </p>
      )}
      {f.rodando && (
        <p className="mt-1 text-xs">
          ▶ rodando{f.agente ? ` · ${f.agente}` : ''}
          {f.acao ? ` (${f.acao})` : ''}
        </p>
      )}
      {f.parada && (
        <p className="mt-1 text-xs font-semibold" style={{ color: 'var(--parada)' }}>
          PARADO — abra o item para ver o erro
        </p>
      )}
      {f.dele && !f.parada && <p className="mt-1 text-xs font-semibold" style={{ color: 'var(--ator-humano)' }}>espera {palavraDoDono(donoDe(f), olhar)}</p>}
      {toque && (
        <div className="mt-2 flex items-center gap-3">
          <Link to={linkDaFicha(f)} onClick={onFechar} className="inline-flex min-h-11 items-center font-semibold text-accent">
            abrir o item →
          </Link>
          <button type="button" onClick={onFechar} className="ml-auto min-h-11 px-2 text-xs text-muted">
            fechar
          </button>
        </div>
      )}
    </div>,
    document.body,
  )
}
