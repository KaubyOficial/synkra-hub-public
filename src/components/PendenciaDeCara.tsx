import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { datasFixas, destaquesDaSemana } from '../lib/inicio.ts'
import { ganchos } from '../lib/nuvem/ganchos.ts'
import { souPersonA } from '../lib/pessoa.ts'

/**
 * EPIC 07 · 07.4 — a primeira coisa do Início: «Se você só fizer 1 coisa esta semana» e as datas inegociáveis do
 * `PENDENCIAS.md` (vencidas em vermelho). Vem da API do autopilot (store `pendencias`); sem API, sem arquivo
 * ou sem as seções, o cartão simplesmente não existe.
 */
export function PendenciaDeCara() {
  const pendencias = useAutopilotStore((s) => s.pendencias)
  const olhar = ganchos.useOlhar()
  const projetos = useHubStore((s) => s.data.projects)
  const destaques = useMemo(() => destaquesDaSemana(pendencias), [pendencias])
  const datas = useMemo(() => datasFixas(pendencias, new Date()), [pendencias])
  if (!destaques.length && !datas.length) return null
  const existe = (id: string | null) => !!id && projetos.some((p) => p.id === id)

  return (
    <section
      aria-label="O que importa agora"
      data-testid="pendencia-de-cara"
      className="mb-6 rounded-[var(--radius-card)] border border-accent/40 bg-surface p-4 shadow-[var(--shadow)]"
    >
      {destaques.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold">
            <Link to="/pendencias" className="hover:text-accent hover:underline">
              🔥 Se {souPersonA(olhar) ? 'você' : 'o Alex'} só fizer 1 coisa esta semana
            </Link>
          </h2>
          <ol className="space-y-2" data-testid="destaques-semana">
            {destaques.map((d, i) => (
              <li key={i} className="text-sm">
                <p className="font-semibold">{d.oQue}</p>
                {(d.tempo || d.porQue) && (
                  <p className="text-xs text-muted">
                    {d.tempo && <span className="mr-2 rounded bg-surface-2 px-1.5 py-0.5 tabular-nums">⏱ {d.tempo}</span>}
                    {d.porQue}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {datas.length > 0 && (
        <div className={destaques.length ? 'mt-4 border-t border-border pt-3' : ''}>
          <h2 className="mb-2 text-sm font-semibold">
            <Link to="/pendencias" className="hover:text-accent hover:underline">
              🗓️ Datas que não são negociáveis
            </Link>
          </h2>
          <ul className="space-y-1.5" data-testid="datas-inegociaveis">
            {datas.map((d, i) => (
              <li
                key={i}
                data-vencida={d.vencida ? 'sim' : 'nao'}
                className="flex flex-wrap items-baseline gap-x-2 text-sm"
                style={d.vencida ? { color: 'var(--parada)' } : undefined}
              >
                <span className="shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums" style={{ background: 'color-mix(in srgb, currentColor 12%, transparent)' }}>
                  {d.vencida ? '🔴 ' : ''}
                  {d.quando}
                  {d.vencida ? ' · VENCIDA' : ''}
                </span>
                <span className={`min-w-0 flex-1 line-clamp-2 ${d.vencida ? '' : 'text-muted'}`} title={d.oQue}>
                  {d.oQue}
                </span>
                {d.projeto &&
                  (existe(d.projeto) ? (
                    <Link to={`/p/${d.projeto}`} className="shrink-0 text-xs text-accent hover:underline">
                      {d.projeto}
                    </Link>
                  ) : (
                    <span className="shrink-0 text-xs text-muted">{d.projeto}</span>
                  ))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
