import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useHubStore } from '../store/useHubStore.ts'
import { ap, type ApPendencias } from '../lib/autopilot.ts'
import { Cartao } from '../components/autopilot/Pecas.tsx'

/** Q11: só leitura. As seções do PENDENCIAS.md na ordem do arquivo + os lembretes do MEMORY.md (os do
 *  parser do hub, que já estão no hub-data.json). Para mexer, abre-se o .md. */
export default function PendenciasView() {
  const lembretes = useHubStore((s) => s.data.reminders)
  const [d, setD] = useState<ApPendencias | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [filtro, setFiltro] = useState('')

  useEffect(() => {
    ap.pendencias().then(setD, (e) => setErro(e instanceof Error ? e.message : String(e)))
  }, [])

  const projetos = useMemo(
    () => [...new Set((d?.secoes ?? []).map((s) => s.projeto).filter(Boolean) as string[])].sort(),
    [d],
  )
  const secoes = (d?.secoes ?? []).filter((s) => !filtro || s.projeto === filtro)
  const abertos = secoes.reduce((n, s) => n + s.itens.length, 0)

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-5">
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold">Pendências</h1>
        <span className="text-sm text-muted">
          {secoes.length} seções · {abertos} itens ⬜
        </span>
        <select
          aria-label="Filtrar por projeto"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          className="ml-auto min-h-[44px] rounded-lg border border-border bg-surface px-2 text-sm sm:min-h-0 sm:py-1"
        >
          <option value="">todos os projetos</option>
          {projetos.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      </div>
      <p className="mb-4 text-xs text-muted">
        Só leitura — fonte: <code>{d?.arquivo ?? 'PENDENCIAS.md'}</code>
        {d?.mtime ? ` · mudou em ${new Date(d.mtime * 1000).toLocaleString('pt-BR')}` : ''}. Para marcar algo, edite o .md.
      </p>
      {erro && <p className="text-sm" style={{ color: 'var(--parada)' }}>{erro}</p>}
      {d?.erro && <p className="text-sm" style={{ color: 'var(--parada)' }}>{d.erro}</p>}

      {lembretes.length > 0 && !filtro && (
        <Cartao className="mb-4">
          <h2 className="mb-2 text-sm font-semibold">📌 Lembretes da memória</h2>
          <ul className="space-y-1 text-sm">
            {lembretes.map((r) => (
              <li key={r.id} className="text-muted">
                {r.date && <span className="mr-1 rounded bg-surface-2 px-1 text-xs">{r.date}</span>}
                {r.text.slice(0, 260)}
              </li>
            ))}
          </ul>
        </Cartao>
      )}

      <div className="space-y-3">
        {secoes.map((s, n) => (
          <Cartao key={`${s.numero}-${n}`}>
            {s.grupo && <p className="mb-1 text-[10px] uppercase tracking-wide text-muted">{s.grupo}</p>}
            <h2 className={`flex flex-wrap items-baseline gap-2 ${s.nivel === 3 ? 'text-sm' : 'text-base'} font-semibold`}>
              {s.prioridade && <span>{s.prioridade}</span>}
              {s.numero && <span className="text-muted">{s.numero}.</span>}
              <span className="min-w-0">{s.titulo}</span>
              {s.projeto && (
                <Link to={`/p/${s.projeto}`} className="text-xs font-normal text-accent hover:underline">
                  {s.projeto}
                </Link>
              )}
            </h2>
            {s.itens.length > 0 ? (
              <ul className="mt-2 space-y-1 text-sm">
                {s.itens.map((i, k) => (
                  <li key={k} className="flex gap-2">
                    <span aria-hidden>⬜</span>
                    <span className="min-w-0">{i}</span>
                  </li>
                ))}
              </ul>
            ) : (
              s.resumo && <p className="mt-2 text-sm text-muted">{s.resumo}</p>
            )}
          </Cartao>
        ))}
      </div>
    </div>
  )
}
