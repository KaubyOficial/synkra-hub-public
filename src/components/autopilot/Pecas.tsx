import { PESSOA_A, PESSOA_B } from '../../lib/pessoa.ts'
import { useState, type ReactNode } from 'react'
import { ROTULO_ATOR, desde, type ApRitmo, type Ator } from '../../lib/autopilot.ts'
import type { Dono } from '../../lib/pessoa.ts'

export const COR_ATOR: Record<string, string> = {
  humano: 'var(--ator-humano)',
  ia: 'var(--ator-ia)',
  codigo: 'var(--ator-codigo)',
  terceiro: 'var(--ator-terceiro)',
}

/** A cor do DONO da etapa/item (o mapa e o chip seguem quem é o dono). `ambos` não existe no tipo `Dono`. */
export const COR_DONO: Record<Dono, string> = {
  [PESSOA_A]: 'var(--dono-a)',
  [PESSOA_B]: 'var(--dono-b)',
  terceiro: 'var(--dono-terceiro)',
  maquina: 'var(--dono-maquina)',
}

export function corDoDono(dono: Dono): string {
  return COR_DONO[dono]
}

/** `rotulo`: o texto no lugar do nome do ator (online, o chip diz o DONO por extenso: «Alex», «Sam»…).
 *  `dono` (opcional): quando vem, a cor segue o DONO (`COR_DONO`); sem ele, a cor segue o ator, como antes. */
export function AtorChip({
  ator,
  parada,
  rotulo,
  dono,
}: {
  ator: Ator | null | string
  parada?: boolean
  rotulo?: string
  dono?: Dono
}) {
  const cor = parada ? 'var(--parada)' : dono ? corDoDono(dono) : COR_ATOR[ator ?? ''] ?? 'var(--ator-terceiro)'
  const texto = parada ? 'parado' : rotulo ?? ROTULO_ATOR[ator ?? ''] ?? '—'
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ color: cor, background: `color-mix(in srgb, ${cor} 14%, transparent)` }}
    >
      <span className="size-1.5 rounded-full" style={{ background: cor }} />
      {texto}
    </span>
  )
}

export function Desde({ iso, prefixo = 'desde' }: { iso: string | null | undefined; prefixo?: string }) {
  const d = desde(iso)
  if (!d.texto) return null
  return (
    <span
      className="shrink-0 text-xs tabular-nums"
      title={`${prefixo} ${d.hora}`}
      style={{ color: d.velho ? 'var(--parada)' : 'var(--color-muted)' }}
    >
      {d.hora} · {d.texto}
    </span>
  )
}

/** Épico 10 · 10.3: o aviso de ritmo do canal («o que falta publicar não cabe nos dias que restam»). Fica FORA da contagem de
 *  pendências: é só o texto, sem número que entre em «esperando você». Sem aviso, não desenha nada. */
export function AvisoDeRitmo({ projeto, ritmo }: { projeto: string; ritmo: readonly ApRitmo[] | null | undefined }) {
  if (!ritmo?.length) return null
  return (
    <ul className="mt-0.5 space-y-0.5 text-xs" style={{ color: 'var(--color-st-wip)' }} data-testid={`ritmo-${projeto}`}>
      {ritmo.map((r) => (
        <li key={r.canal} data-testid={`ritmo-${projeto}-${r.canal}`}>
          ⏱ {r.texto}
        </li>
      ))}
    </ul>
  )
}

export function Cartao({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow)] ${className}`}>
      {children}
    </div>
  )
}

/** Copia pelo jeito antigo (textarea + execCommand): pela rede de casa (http, sem https) o
 *  `navigator.clipboard` não existe. */
function copiarAntigo(texto: string): boolean {
  try {
    const t = document.createElement('textarea')
    t.value = texto
    t.setAttribute('readonly', '')
    t.style.position = 'fixed'
    t.style.opacity = '0'
    document.body.appendChild(t)
    t.select()
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy')
    document.body.removeChild(t)
    return ok
  } catch {
    return false
  }
}

/** Caminho local: mostra e copia (o navegador não abre arquivo do disco). Sem cópia possível, mostra o caminho
 *  selecionável e diz para copiar à mão (06.1: antes o clique não fazia nada pela rede). */
export function CopiarCaminho({ caminho }: { caminho: string }) {
  const [estado, setEstado] = useState<'' | 'ok' | 'mao'>('')
  const feito = (ok: boolean) => {
    setEstado(ok ? 'ok' : 'mao')
    if (ok) setTimeout(() => setEstado(''), 1500)
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button
        type="button"
        onClick={() => {
          if (navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(caminho).then(
              () => feito(true),
              () => feito(copiarAntigo(caminho)),
            )
          } else feito(copiarAntigo(caminho))
        }}
        className="min-h-[44px] rounded-lg border border-border px-3 text-xs text-muted hover:text-text sm:min-h-0 sm:py-1"
        title={caminho}
      >
        {estado === 'ok' ? 'copiado ✓' : 'copiar caminho'}
      </button>
      {estado === 'mao' && (
        <span className="text-[11px] text-muted">
          não deu para copiar daqui — selecione e copie: <span className="select-all break-all font-mono">{caminho}</span>
        </span>
      )}
    </span>
  )
}
