import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { ap, desde, type ApMapaProjeto } from '../lib/autopilot.ts'
import { MINI_BARRA, MINI_PONTO, MINI_SEG, maisAntigoNaVisao, miniMapa, ordenar, resumo, type MiniPonto } from '../lib/mapaGlobal.ts'
import { ganchos } from '../lib/nuvem/ganchos.ts'
import { donoDoNo, palavraDaVisao, type Olhar } from '../lib/pessoa.ts'
import { corDoDono } from '../components/autopilot/Pecas.tsx'
import { LegendaLoop } from '../components/autopilot/LoopMap.tsx'

const COR_PONTO: Record<MiniPonto['estado'], string> = {
  parada: 'var(--parada)',
  rodando: 'var(--accent)',
  sua: 'var(--ator-humano)',
  outro: 'var(--text-muted)',
}

/** O mini-mapa: a espinha e os ramos como faixas coloridas pelo DONO da etapa, cada item como um ponto (sem texto: escala livre). */
export function MiniMapa({ p, olhar }: { p: ApMapaProjeto; olhar?: Olhar }) {
  const m = useMemo(() => miniMapa(p, olhar), [p, olhar])
  // o segmento não leva `dono`/`quem`: a etapa completa (mesmo id) é lida do projeto para o `donoDoNo`
  const noPorId = useMemo(() => new Map(p.nos.map((n) => [n.id, n])), [p])
  return (
    <svg
      viewBox={`0 0 ${m.w} ${m.h}`}
      className="block h-auto w-full"
      // no máximo 2× (um loop de 4 etapas não vira bolhas gigantes)
      style={{ maxWidth: m.w * 2 }}
      role="img"
      aria-label={`Mini-mapa de ${p.projeto}`}
      data-testid={`mini-${p.projeto}`}
    >
      {m.segmentos.map((s) => (
        <rect
          key={s.id}
          x={s.x}
          y={s.y}
          width={MINI_SEG}
          height={MINI_BARRA}
          rx={2}
          fill={s.fim || !s.ator ? 'var(--surface-2)' : corDoDono(donoDoNo(noPorId.get(s.id) ?? s))}
          stroke={s.fim ? 'var(--border)' : undefined}
          strokeWidth={0.5}
        >
          <title>{s.rotulo}</title>
        </rect>
      ))}
      {m.pontos.map((pt) =>
        pt.mais ? (
          <circle
            key={pt.chave}
            cx={pt.x}
            cy={pt.y}
            r={MINI_PONTO / 2 - 0.4}
            fill="none"
            stroke={COR_PONTO[pt.estado]}
            strokeWidth={0.8}
            data-ponto="mais"
          />
        ) : (
          <circle
            key={pt.chave}
            cx={pt.x}
            cy={pt.y}
            r={MINI_PONTO / 2}
            fill={COR_PONTO[pt.estado]}
            className={pt.estado === 'rodando' ? 'ap-pulsa' : undefined}
            data-ponto={pt.estado}
          />
        ),
      )}
    </svg>
  )
}

function CardDoProjeto({ p, olhar }: { p: ApMapaProjeto; olhar: Olhar }) {
  const r = resumo(p, olhar)
  const espera = desde(maisAntigoNaVisao(p, olhar))
  const palavra = palavraDaVisao(olhar)
  const link = `/a/${encodeURIComponent(p.projeto)}`
  if (r.pausado)
    return (
      <Link
        to={link}
        data-testid={`mapa-card-${p.projeto}`}
        data-pausado=""
        className="block rounded-[var(--radius-card)] border border-dashed border-border bg-surface-2 p-4 text-muted transition-colors hover:text-text"
      >
        <div className="flex items-center gap-2">
          <h2 className="font-semibold">{p.projeto}</h2>
          <span className="ml-auto rounded bg-surface px-1.5 py-0.5 text-xs">⏸ pausado</span>
        </div>
        <p className="mt-2 text-sm">
          {p.nota ?? p.inativo ?? 'Pausado: o daemon nem sonda. Para retomar, mude o modo em Ajustes.'}
        </p>
        {p.doc_retomada && (
          <p className="mt-1 text-xs" data-testid={`retomada-${p.projeto}`}>
            para retomar: <span className="font-mono">{p.doc_retomada}</span>
          </p>
        )}
      </Link>
    )
  return (
    <Link
      to={link}
      data-testid={`mapa-card-${p.projeto}`}
      className="block rounded-[var(--radius-card)] border bg-surface p-4 transition-colors hover:border-accent"
      style={{ borderColor: r.parados ? 'var(--parada)' : undefined }}
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 className="font-semibold">{p.projeto}</h2>
        <span className="text-xs text-muted">{p.modo}</span>
        {espera.texto && (
          <span
            className="ml-auto text-xs"
            style={{ color: espera.velho ? 'var(--parada)' : 'var(--text-muted)' }}
            title={`a espera mais antiga por ${palavra} começou em ${espera.hora}`}
          >
            espera mais antiga {espera.texto}
          </span>
        )}
      </div>
      <p className="mt-1 flex flex-wrap gap-x-3 text-sm" data-testid={`contagens-${p.projeto}`}>
        <span style={{ color: r.meus ? 'var(--ator-humano)' : 'var(--text-muted)' }}>
          <b>{r.meus}</b> esperam {palavra}
        </span>
        <span className={r.rodando ? '' : 'text-muted'}>
          <b>{r.rodando}</b> rodando
        </span>
        <span style={{ color: r.parados ? 'var(--parada)' : 'var(--text-muted)' }}>
          <b>{r.parados}</b> parados
        </span>
      </p>
      <div className="mt-3">
        <MiniMapa p={p} olhar={olhar} />
      </div>
    </Link>
  )
}

/**
 * Épico 04 · 04.4 — todos os projetos numa tela: em 5 segundos, alguma coisa espera por mim? Um card por projeto
 * (mini-mapa + contagens + a espera mais antiga), os com parada primeiro; clique abre o mapa cheio.
 */
export default function GlobalView() {
  const ultimoEvento = useAutopilotStore((s) => s.ultimoEvento)
  const ligarSSE = useAutopilotStore((s) => s.ligarSSE)
  const olhar = ganchos.useOlhar()
  const [ps, setPs] = useState<ApMapaProjeto[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => ligarSSE(), [ligarSSE])
  useEffect(() => {
    ap.mapa().then(
      (d) => {
        setPs(d.projetos)
        setErro(null)
      },
      (e: unknown) => setErro(e instanceof Error ? e.message : String(e)),
    )
  }, [ultimoEvento])

  const lista = useMemo(() => ordenar(ps ?? [], olhar), [ps, olhar])
  const total = lista.reduce(
    (t, p) => {
      const r = resumo(p, olhar)
      return { meus: t.meus + r.meus, parados: t.parados + r.parados, rodando: t.rodando + r.rodando }
    },
    { meus: 0, parados: 0, rodando: 0 },
  )

  return (
    <div className="mx-auto max-w-[1500px] px-4 py-6 sm:px-5">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-bold">Mapa</h1>
        {ps && (
          <p className="text-sm text-muted" data-testid="mapa-total">
            {total.meus} esperam {palavraDaVisao(olhar)} · {total.rodando} rodando · {total.parados} parados · {lista.length} projetos
          </p>
        )}
      </div>
      <div className="mb-4">
        <LegendaLoop />
      </div>
      {erro && <p className="text-sm" style={{ color: 'var(--parada)' }}>{erro}</p>}
      {!ps && !erro && <p className="text-sm text-muted">carregando…</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {lista.map((p) => (
          <CardDoProjeto key={p.projeto} p={p} olhar={olhar} />
        ))}
      </div>
    </div>
  )
}
