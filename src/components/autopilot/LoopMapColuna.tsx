import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { quemFaz, type ApFicha, type ApGrafo } from '../../lib/autopilot.ts'
import { ganchos } from '../../lib/nuvem/ganchos.ts'
import { donoDe, donoDoNo, esperaNaVisao, palavraDoDono, rotuloDono, rotuloSeus, type Olhar } from '../../lib/pessoa.ts'
import { ordemEmColuna, pilhas, type NoEmColuna, type PilhaDoNo } from '../../lib/loopLayout.ts'
import { passa, type FiltroMapa } from '../../lib/mapaFiltro.ts'
import { corDoDono } from './Pecas.tsx'
import { DicaFicha, linkDaFicha, useDicaFicha } from './DicaFicha.tsx'
import { rotuloDaFicha } from './LoopMap.tsx'

const ICONE_TIPO: Record<string, string> = { video: '▸', short: '▮', post: '✎' }
/** em coluna cabem mais fichas por nó (a linha quebra): até 6, acima disso 5 + «×N» */
const MAX_FICHAS_COLUNA = 6

interface Props {
  grafo: ApGrafo
  onNo?: (id: string) => void
  /** 09.2: toque na ETAPA abre o menu de dono (o «×N» continua chamando `onNo`). Sem isto a etapa chama `onNo`, como antes. */
  onDono?: (id: string) => void
  selecionado?: string | null
  filtro?: FiltroMapa | null
}

/**
 * 04.3 — o mesmo mapa no celular: as etapas em coluna (fluxo de cima para baixo), desvios recuados logo abaixo
 * da etapa de onde saem, cada ramo (short, comunidade) num bloco recolhível com a contagem das fichas dele —
 * recolher nunca esconde que há item ali. Toque na ficha abre o item; toque longo mostra a dica.
 */
export function LoopMapColuna({ grafo, onNo, onDono, selecionado, filtro = null }: Props) {
  const navigate = useNavigate()
  const olhar = ganchos.useOlhar()
  const { dica, fechar, eventos } = useDicaFicha()
  // 08.5: «espera quem?» depende de quem olha (online); no hub local é o `dele` de sempre
  const fichas = useMemo(
    () =>
      (olhar.nuvem ? grafo.fichas.map((f) => ({ ...f, dele: esperaNaVisao(f, olhar) })) : grafo.fichas).filter((f) =>
        passa(f, filtro),
      ),
    [grafo.fichas, filtro, olhar],
  )
  const porNo = useMemo(() => pilhas(fichas, MAX_FICHAS_COLUNA), [fichas])
  const blocos = useMemo(() => ordemEmColuna(grafo), [grafo])

  function cartao({ no, voltas, desvio }: NoEmColuna & { desvio?: boolean }) {
    const p = porNo.get(no.id)
    return (
      <NoColuna
        key={no.id}
        no={no}
        voltas={voltas}
        desvio={!!desvio}
        pilha={p}
        apagado={!!filtro && !p}
        selecionado={selecionado === no.id}
        onNo={onNo}
        onDono={onDono}
        ficha={(f) => (
          <button
            key={`${f.projeto}/${f.item}`}
            type="button"
            data-ficha={f.item}
            aria-label={rotuloDaFicha(f, no.rotulo, palavraDoDono(donoDe(f), olhar))}
            className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-md border bg-surface px-2 font-mono text-xs"
            style={{
              borderColor: f.parada ? 'var(--parada)' : f.dele ? 'var(--ator-humano)' : 'var(--border)',
              borderWidth: f.parada || f.dele ? 1.5 : 1,
              WebkitTouchCallout: 'none',
            }}
            {...eventos(f, no.rotulo, () => navigate(linkDaFicha(f)))}
          >
            {f.rodando && <span className="ap-pulsa inline-block size-2 rounded-full" style={{ background: 'var(--accent)' }} />}
            <span aria-hidden="true">{ICONE_TIPO[f.tipo] ?? ''}</span>
            {f.item}
            {f.parada && (
              <span className="font-bold" style={{ color: 'var(--parada)' }}>
                !
              </span>
            )}
          </button>
        )}
      />
    )
  }

  return (
    <div data-testid="loop-map-coluna" role="group" aria-label={`Mapa do loop de ${grafo.projeto}`} className="space-y-2">
      {blocos.map((b) => {
        if (b.tipo === 'no') return cartao(b)
        const doRamo = new Set(b.nos.map((n) => n.no.id))
        const fs = fichas.filter((f) => doRamo.has(f.no))
        const ancora = grafo.nos.find((n) => n.id === b.ramo.ancora)
        return (
          <details
            key={`ramo-${b.ramo.id}`}
            data-ramo={b.ramo.id}
            open={fs.some((f) => !f.fim) || undefined}
            className="rounded-[var(--radius-card)] border border-dashed border-border bg-surface-2/40"
          >
            <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 px-3 py-1.5 text-sm">
              <span aria-hidden="true">▾</span>
              <span className="font-semibold">{b.ramo.rotulo}</span>
              <ResumoFichas fichas={fs} olhar={olhar} />
              <span className="basis-full pl-5 text-xs text-muted">
                {b.nos.length} etapas{ancora ? ` · nasce em «${ancora.rotulo}»` : ''}
              </span>
            </summary>
            <div className="space-y-2 px-2 pb-2">
              {b.nos.map(cartao)}
            </div>
          </details>
        )
      })}
      <DicaFicha dica={dica} onFechar={fechar} />
    </div>
  )
}

/** As contagens que o bloco recolhido mostra no cabeçalho: itens, parados, seus. */
function ResumoFichas({ fichas, olhar }: { fichas: ApFicha[]; olhar: Olhar }) {
  if (!fichas.length) return null
  const parados = fichas.filter((f) => f.parada).length
  const seus = fichas.filter((f) => f.dele && !f.parada).length
  return (
    <span className="ml-auto flex items-center gap-2 text-xs" data-resumo-ramo="">
      <span>{fichas.length} item(ns)</span>
      {parados > 0 && <span style={{ color: 'var(--parada)' }}>{parados} parado(s)</span>}
      {seus > 0 && <span style={{ color: 'var(--ator-humano)' }}>{rotuloSeus(seus, olhar)}</span>}
    </span>
  )
}

function NoColuna({
  no,
  voltas,
  desvio,
  pilha,
  apagado,
  selecionado,
  onNo,
  onDono,
  ficha,
}: NoEmColuna & {
  desvio: boolean
  pilha?: PilhaDoNo
  apagado: boolean
  selecionado: boolean
  onNo?: (id: string) => void
  onDono?: (id: string) => void
  ficha: (f: ApFicha) => React.ReactNode
}) {
  // 08.5: o DONO por extenso (Alex · Sam · terceiro: <quem> · automático); a cor segue o DONO (fim/sem ator: a da borda)
  const dono = donoDoNo(no)
  const ator = no.fim || !no.ator ? 'fim' : rotuloDono(dono, no.quem)
  const cor = no.fim || !no.ator ? 'var(--border)' : corDoDono(dono)
  const parada = !!pilha?.todas.some((f) => f.parada)
  const rodando = !!pilha?.todas.some((f) => f.rodando)
  const aoClicar = onDono ?? onNo
  return (
    <div
      data-no={no.id}
      data-trocado={no.trocado ? '' : undefined}
      data-ator={no.ator ?? 'fim'}
      data-apagado={apagado ? '' : undefined}
      className={`relative overflow-hidden rounded-[var(--radius-card)] border bg-surface ${desvio ? 'ml-6' : ''} ${
        apagado ? 'opacity-40' : ''
      }`}
      style={{
        borderColor: parada ? 'var(--parada)' : selecionado ? 'var(--accent)' : 'var(--border)',
        borderWidth: parada || selecionado ? 2 : 1,
        borderStyle: no.fim ? 'dashed' : 'solid',
      }}
    >
      {!no.fim && <span className="absolute inset-y-0 left-0 w-1" style={{ background: cor }} aria-hidden="true" />}
      <button
        type="button"
        onClick={aoClicar ? () => aoClicar(no.id) : undefined}
        className="flex min-h-11 w-full items-center gap-2 py-2 pr-3 pl-4 text-left"
        aria-label={`${no.rotulo} — ${no.fim || !no.ator ? quemFaz(no.ator, no.quem) : `de ${ator} (${quemFaz(no.ator, no.quem)})`}${no.troca ? `, ${no.troca}` : ''}${no.aviso_auto ? `, ${no.aviso_auto}` : ''}${pilha ? `, ${pilha.todas.length} item(ns)` : ''}${parada ? ', com parada' : ''}`}
      >
        {desvio && (
          <span className="text-xs text-muted" aria-hidden="true">
            ↳
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{no.rotulo}</span>
          <span className="flex items-center gap-1.5 text-xs text-muted">
            <span className="inline-block size-2 rounded-full" style={{ background: no.fim ? 'var(--text-muted)' : cor }} />
            {ator}
            {no.quem && dono !== 'terceiro' && <span className="truncate">— {no.quem}</span>}
            {no.agentes.length > 0 && <span className="truncate">· {no.agentes.join(', ')}</span>}
          </span>
          {no.troca && (
            <span className="block text-xs text-muted" data-testid="no-troca">
              {no.troca}
            </span>
          )}
          {no.aviso_auto && (
            <span className="block text-xs" style={{ color: 'var(--parada)' }} data-testid="no-aviso-auto">
              {no.aviso_auto}
            </span>
          )}
        </span>
        {rodando && <span className="ap-pulsa inline-block size-2.5 rounded-full" style={{ background: 'var(--accent)' }} data-pulsa="" />}
        {parada && (
          <span className="grid size-5 place-items-center rounded-full text-xs font-bold text-white" style={{ background: 'var(--parada)' }}>
            !
          </span>
        )}
      </button>
      {pilha && (
        <div className="flex flex-wrap gap-1.5 px-4 pb-2">
          {pilha.visiveis.map(ficha)}
          {pilha.grupo > 0 && (
            <button
              type="button"
              data-grupo={no.id}
              onClick={onNo ? () => onNo(no.id) : undefined}
              className="inline-flex min-h-10 items-center rounded-md border border-border bg-surface-2 px-2 text-xs font-semibold"
            >
              ×{pilha.grupo}
            </button>
          )}
        </div>
      )}
      {voltas.length > 0 && (
        <p className="px-4 pb-2 text-xs text-muted">↺ volta para {voltas.map((v) => `«${v}»`).join(', ')}</p>
      )}
    </div>
  )
}
