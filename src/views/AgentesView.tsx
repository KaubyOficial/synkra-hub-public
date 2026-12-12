import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { ap, type ApAgente } from '../lib/autopilot.ts'
import { Cartao, Desde } from '../components/autopilot/Pecas.tsx'

const TIPO: Record<string, string> = { agente: 'agente Claude', motor: 'motor Python', outro: 'painel' }
const COR: Record<string, string> = { rodando: 'var(--ator-ia)', parada: 'var(--parada)', parado: 'var(--color-muted)' }

export function CartaoAgente({ a }: { a: ApAgente }) {
  const r = a.rodando[0]
  const p = a.paradas[0]
  return (
    <Cartao>
      <div className="flex items-center gap-2">
        <span className="size-2 rounded-full" style={{ background: COR[a.estado] }} />
        <h3 className="min-w-0 flex-1 truncate font-mono text-sm font-semibold" title={a.nome}>{a.nome}</h3>
        <span className="text-[11px] text-muted">{TIPO[a.tipo] ?? a.tipo}</span>
      </div>
      <p className="mt-2 text-sm" style={{ color: COR[a.estado] }} data-testid={`agente-estado-${a.nome}`}>
        {r ? (
          <>
            rodando em{' '}
            <Link to={`/a/${r.projeto}/${r.item}`} className="underline">{r.projeto}/{r.item}</Link> ({r.etapa}) ·{' '}
            <Desde iso={r.desde} />
          </>
        ) : p ? (
          <>
            em parada em <Link to={`/a/${p.projeto}/${p.item}`} className="underline">{p.projeto}/{p.item}</Link>
          </>
        ) : (
          'parado'
        )}
      </p>
      <p className="mt-1 text-xs text-muted">
        {a.ultimo_job ? (
          <>
            último: {a.ultimo_job.acao} em {a.ultimo_job.projeto}/{a.ultimo_job.item} · rc {a.ultimo_job.rc ?? '—'}
            {a.ultimo_job.custo_usd_equivalente != null && ` · ≈ US$ ${a.ultimo_job.custo_usd_equivalente.toFixed(2)}`}
            {' · '}
            <Desde iso={a.ultimo_job.inicio} />
          </>
        ) : (
          'sem uso ainda'
        )}
      </p>
      <p className="mt-1 truncate text-[11px] text-muted" title={a.etapas.join(', ')}>
        {a.projetos.length} projeto(s) · {a.etapas.join(', ')}
      </p>
    </Cartao>
  )
}

export default function AgentesView() {
  const online = useAutopilotStore((s) => s.online)
  const ultimoEvento = useAutopilotStore((s) => s.ultimoEvento)
  const ligarSSE = useAutopilotStore((s) => s.ligarSSE)
  const [agentes, setAgentes] = useState<ApAgente[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [filtro, setFiltro] = useState('')

  useEffect(() => ligarSSE(), [ligarSSE])
  useEffect(() => {
    ap.agentes().then(
      (r) => setAgentes(r.agentes),
      (e) => setErro(e instanceof Error ? e.message : String(e)),
    )
  }, [ultimoEvento?.tipo, ultimoEvento?.quando, online])

  const projetos = useMemo(() => [...new Set((agentes ?? []).flatMap((a) => a.projetos))].sort(), [agentes])
  const visiveis = (agentes ?? []).filter((a) => !filtro || a.projetos.includes(filtro))
  const ordem = { rodando: 0, parada: 1, parado: 2 }

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-5">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold">Agentes</h1>
        <span className="text-sm text-muted">{visiveis.length}</span>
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
      {erro && <p className="text-sm" style={{ color: 'var(--parada)' }}>{erro}</p>}
      {!agentes && !erro && <p className="text-sm text-muted">carregando…</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[...visiveis]
          .sort((a, b) => ordem[a.estado] - ordem[b.estado] || a.nome.localeCompare(b.nome))
          .map((a) => (
            <CartaoAgente key={a.nome} a={a} />
          ))}
      </div>
    </div>
  )
}
