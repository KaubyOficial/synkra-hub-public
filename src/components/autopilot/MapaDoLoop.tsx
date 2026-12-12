import { useLayoutEffect, useRef, useState } from 'react'
import type { ApGrafo } from '../../lib/autopilot.ts'
import { escolherLayout } from '../../lib/loopLayout.ts'
import type { FiltroMapa } from '../../lib/mapaFiltro.ts'
import { LoopMap } from './LoopMap.tsx'
import { LoopMapColuna } from './LoopMapColuna.tsx'

/** padding interno do quadro (p-2 dos dois lados) */
const PAD_QUADRO = 16

interface Props {
  grafo: ApGrafo
  onNo?: (id: string) => void
  /** 09.2: clique/toque na etapa abre o menu de dono */
  onDono?: (id: string) => void
  selecionado?: string | null
  filtro?: FiltroMapa | null
}

/**
 * 04.3 — o quadro do mapa: mede a largura que tem e escolhe entre o mapa em linha (cartão de 96 px, ou menor
 * até 80 px para não rolar de lado — 1280 px cabe inteiro) e o mapa em coluna (celular). Remede quando a janela
 * muda de tamanho. A borda existe nos dois modos (transparente na coluna): trocar de modo não muda a largura
 * medida, então não fica pulando entre um e outro na fronteira.
 */
export function MapaDoLoop({ grafo, onNo, onDono, selecionado, filtro }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [largura, setLargura] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const medir = () => setLargura(Math.max(0, el.clientWidth - PAD_QUADRO))
    medir()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const layout = largura == null ? null : escolherLayout(largura, grafo.grade)
  return (
    <div
      ref={ref}
      data-layout={layout?.modo}
      style={layout?.modo === 'coluna' ? { borderColor: 'transparent' } : undefined}
      className={
        layout?.modo === 'coluna'
          ? 'border p-2'
          : 'overflow-x-auto rounded-[var(--radius-card)] border border-border bg-bg p-2'
      }
    >
      {layout?.modo === 'linha' && (
        <div className="mx-auto w-max">
          <LoopMap grafo={grafo} onNo={onNo} onDono={onDono} selecionado={selecionado} geo={layout.geo} filtro={filtro} />
        </div>
      )}
      {layout?.modo === 'coluna' && <LoopMapColuna grafo={grafo} onNo={onNo} onDono={onDono} selecionado={selecionado} filtro={filtro} />}
    </div>
  )
}
