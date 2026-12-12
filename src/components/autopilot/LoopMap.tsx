import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { desde, quemFaz, type ApFicha, type ApGrafo, type ApNo } from '../../lib/autopilot.ts'
import { ganchos } from '../../lib/nuvem/ganchos.ts'
import { NOME_PESSOA, donoDe, donoDoNo, esperaNaVisao, palavraDoDono, rotuloDono, type Dono, PESSOA_A, PESSOA_B } from '../../lib/pessoa.ts'
import {
  CARD_H,
  CHIP_H,
  GEO_PADRAO,
  cabe,
  caixa,
  caminho,
  cortar,
  pilhas,
  posFicha,
  quebrar,
  rotulosDeRamo,
  tamanho,
  type Caixa,
  type Geo,
} from '../../lib/loopLayout.ts'
import { passa, type FiltroMapa } from '../../lib/mapaFiltro.ts'
import { corDoDono } from './Pecas.tsx'
import { DicaFicha, linkDaFicha, useDicaFicha } from './DicaFicha.tsx'

const ICONE_TIPO: Record<string, string> = { video: '▸', short: '▮', post: '✎' }

/** A cor da etapa é a do DONO (o mapa mostra quem responde pela etapa, não quem a executa). Fim/sem ator: a cor da borda. */
function corDoNo(n: ApNo): string {
  return n.fim || !n.ator ? 'var(--border)' : corDoDono(donoDoNo(n))
}

/** O texto da ficha para leitor de tela (a dica visual é a `DicaFicha`). */
export function rotuloDaFicha(f: ApFicha, rotulo: string, palavra = 'você'): string {
  const d = desde(f.desde)
  return [
    `${f.item}${f.titulo ? `: ${f.titulo}` : ''}`,
    rotulo,
    d.texto ? `desde ${d.texto}` : '',
    f.parada ? 'parado' : '',
    f.rodando ? `rodando${f.agente ? ` (${f.agente})` : ''}` : '',
    f.dele && !f.parada ? `espera ${palavra}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** As 4 cores de DONO + parada + rodando: a legenda fica sempre visível (a cor nunca é a única pista). */
export function LegendaLoop() {
  const itens: [Dono, string][] = [
    [PESSOA_A, NOME_PESSOA[PESSOA_A]],
    [PESSOA_B, NOME_PESSOA[PESSOA_B]],
    ['terceiro', rotuloDono('terceiro')],
    ['maquina', rotuloDono('maquina')],
  ]
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legenda do mapa">
      {itens.map(([k, t]) => (
        <li key={k} className="flex items-center gap-1.5">
          <span className="inline-block h-1 w-4 rounded-full" style={{ background: corDoDono(k) }} />
          {t}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className="inline-block size-3 rounded-sm border-2" style={{ borderColor: 'var(--parada)' }} />
        parada
      </li>
      <li className="flex items-center gap-1.5">
        <span className="ap-pulsa inline-block size-2.5 rounded-full" style={{ background: 'var(--accent)' }} />
        rodando agora
      </li>
      <li className="flex items-center gap-1.5">
        <svg width="22" height="8" aria-hidden="true">
          <path d="M1,4 H21" stroke="var(--text-muted)" strokeDasharray="3 3" strokeWidth="1.5" />
        </svg>
        volta
      </li>
    </ul>
  )
}

interface Props {
  grafo: ApGrafo
  /** clique no nó (ou no "×N"): a tela mostra a lista daquele nó */
  onNo?: (id: string) => void
  selecionado?: string | null
  /** 04.3: a largura do cartão (o `MapaDoLoop` escolhe pela largura da tela); padrão = a do 04.2 */
  geo?: Geo
  /** 09.2: clique/Enter na ETAPA abre o menu de dono (o «×N» continua chamando `onNo`). Sem isto a etapa chama `onNo`, como antes. */
  onDono?: (id: string) => void
  /** 04.3: «só X» — as outras fichas somem e os nós sem nenhuma ficha que passe ficam apagados */
  filtro?: FiltroMapa | null
}

/**
 * O mapa do loop (Épico 04 · 04.2): etapas como cartões coloridos pelo ator, ordem como setas, sub-loops como
 * linhas abaixo e cada item como ficha pousada no nó onde está. Desenhado em escala 1 (1 unidade = 1 px): a
 * fonte nunca encolhe abaixo de 12 px; se não couber, o quadro rola (04.3 troca para coluna no celular).
 */
export function LoopMap({ grafo, onNo, onDono, selecionado, geo = GEO_PADRAO, filtro = null }: Props) {
  const navigate = useNavigate()
  const olhar = ganchos.useOlhar()
  const reduzir = useReducedMotion()
  const { dica, fechar, eventos } = useDicaFicha()
  const { w, h } = tamanho(grafo.grade, geo)
  const CARD_W = geo.cardW
  const cap = cabe(CARD_W)
  const caixas = useMemo(() => {
    const m = new Map<string, Caixa>()
    for (const n of grafo.nos) m.set(n.id, caixa(n, grafo.grade, geo))
    return m
  }, [grafo, geo])
  // 08.5: «espera quem?» depende de quem olha (online: a pessoa/lista escolhida); no hub local é o `dele` de sempre
  const fichas = useMemo(
    () =>
      (olhar.nuvem ? grafo.fichas.map((f) => ({ ...f, dele: esperaNaVisao(f, olhar) })) : grafo.fichas).filter((f) =>
        passa(f, filtro),
      ),
    [grafo.fichas, filtro, olhar],
  )
  const porNo = useMemo(() => pilhas(fichas), [fichas])
  const rotulo = useMemo(() => new Map(grafo.nos.map((n) => [n.id, n.rotulo])), [grafo.nos])

  return (
    <>
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width={w}
      height={h}
      role="img"
      aria-label={`Mapa do loop de ${grafo.projeto}`}
      className="block max-w-none select-none"
      style={{ WebkitTouchCallout: 'none' }}
      data-testid="loop-map"
      data-card-w={CARD_W}
    >
      <defs>
        {(['principal', 'ramo', 'retorno'] as const).map((t) => (
          <marker
            key={t}
            id={`seta-${t}`}
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L8,4 L0,8 z" fill="var(--text-muted)" />
          </marker>
        ))}
      </defs>

      {/* arestas por baixo de tudo */}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {grafo.arestas.map((a) => {
          const s = caixas.get(a.de)
          const t = caixas.get(a.para)
          if (!s || !t) return null
          return (
            <path
              key={`${a.de}>${a.para}`}
              d={caminho(a, s, t)}
              stroke="var(--text-muted)"
              strokeOpacity={a.tipo === 'principal' ? 0.75 : 0.6}
              strokeWidth={a.tipo === 'ramo' ? 1.5 : 1.25}
              strokeDasharray={a.tipo === 'retorno' ? '4 4' : a.tipo === 'ramo' ? '1 3' : undefined}
              markerEnd={`url(#seta-${a.tipo})`}
              data-aresta={a.tipo}
            />
          )
        })}
      </g>

      {rotulosDeRamo(grafo, geo).map((r) => (
        <text
          key={r.id}
          x={r.x}
          y={r.y}
          textAnchor="end"
          dominantBaseline="middle"
          fontSize={12}
          fontWeight={600}
          fill="var(--text-muted)"
        >
          {r.texto} →
        </text>
      ))}

      {/* nós */}
      {grafo.nos.map((n) => {
        const c = caixas.get(n.id)!
        const p = porNo.get(n.id)
        const temParada = !!p?.todas.some((f) => f.parada)
        const rodando = !!p?.todas.some((f) => f.rodando)
        const cor = corDoNo(n)
        const linhas = quebrar(n.rotulo, cap.rotulo, 2)
        // 08.5: cada etapa diz o DONO por extenso (Alex · Sam · terceiro: <quem> · automático); a cor segue o ator
        const dono = donoDoNo(n)
        const ator = n.fim || !n.ator ? 'fim' : rotuloDono(dono, n.quem)
        // a linha de baixo cabe ~12 caracteres a 12 px (cartão de 96): «ator · agente» corta o agente no que sobra
        const mais = n.agentes.length > 1 ? ` +${n.agentes.length - 1}` : ''
        const sobra = cap.ator - ator.length - 3 - mais.length
        const apagado = !!filtro && !p
        const aoClicar = onDono ?? onNo
        const ag = n.agentes.length && sobra >= 3 ? cortar(n.agentes[0], sobra) + mais : ''
        return (
          <g
            key={n.id}
            data-no={n.id}
            data-ator={n.ator ?? 'fim'}
            data-apagado={apagado ? '' : undefined}
            opacity={apagado ? 0.35 : undefined}
            data-trocado={n.trocado ? '' : undefined}
            className={aoClicar ? 'cursor-pointer' : undefined}
            onClick={aoClicar ? () => aoClicar(n.id) : undefined}
            role={aoClicar ? 'button' : undefined}
            tabIndex={aoClicar ? 0 : undefined}
            onKeyDown={aoClicar ? (e) => (e.key === 'Enter' || e.key === ' ') && aoClicar(n.id) : undefined}
            aria-label={`${n.rotulo} — ${n.fim || !n.ator ? quemFaz(n.ator, n.quem) : `de ${ator} (${quemFaz(n.ator, n.quem)})`}${n.troca ? `, ${n.troca}` : ''}${n.aviso_auto ? `, ${n.aviso_auto}` : ''}${p ? `, ${p.todas.length} item(ns)` : ''}${temParada ? ', com parada' : ''}`}
          >
            <title>
              {[n.rotulo, `dono: ${ator}`, n.troca ?? '', n.aviso_auto ?? '', `quem faz: ${quemFaz(n.ator, n.quem)}`, n.agentes.length ? `agentes: ${n.agentes.join(', ')}` : '', n.id]
                .filter(Boolean)
                .join('\n')}
            </title>
            {rodando && (
              <rect
                x={c.x - 3}
                y={c.y - 3}
                width={CARD_W + 6}
                height={CARD_H + 6}
                rx={12}
                fill="none"
                stroke="var(--accent)"
                strokeWidth={2}
                className="ap-pulsa"
                data-pulsa=""
              />
            )}
            <rect
              x={c.x}
              y={c.y}
              width={CARD_W}
              height={CARD_H}
              rx={9}
              fill={n.fim ? 'var(--surface-2)' : 'var(--surface)'}
              stroke={temParada ? 'var(--parada)' : selecionado === n.id ? 'var(--accent)' : 'var(--border)'}
              strokeWidth={temParada || selecionado === n.id ? 2 : 1}
              strokeDasharray={n.fim ? '3 3' : undefined}
            />
            {!n.fim && <rect x={c.x + 1} y={c.y + 1} width={CARD_W - 2} height={4} rx={2} fill={cor} />}
            {linhas.map((l, i) => (
              <text key={i} x={c.x + 8} y={c.y + 20 + i * 15} fontSize={13} fontWeight={600} fill="var(--text)">
                {l}
              </text>
            ))}
            <circle cx={c.x + 11} cy={c.y + CARD_H - 10} r={3.5} fill={n.fim ? 'var(--text-muted)' : cor} />
            <text x={c.x + 19} y={c.y + CARD_H - 6} fontSize={12} fill="var(--text-muted)">
              {ator}
              {ag ? ` · ${ag}` : ''}
            </text>
            {n.trocado && (
              <path d={`M${c.x + CARD_W - 14},${c.y + CARD_H} h14 v-14 z`} fill="var(--accent)" aria-hidden="true" data-marca-troca="" />
            )}
            {temParada && (
              <g aria-hidden="true">
                <circle cx={c.x + CARD_W - 2} cy={c.y + 2} r={8} fill="var(--parada)" />
                <text x={c.x + CARD_W - 2} y={c.y + 6.5} fontSize={12} fontWeight={700} textAnchor="middle" fill="#fff">
                  !
                </text>
              </g>
            )}
          </g>
        )
      })}

      {/* grupos "×N" */}
      {[...porNo.entries()].map(([no, p]) => {
        const c = caixas.get(no)
        if (!c || !p.grupo) return null
        const pos = posFicha(c, p.visiveis.length)
        return (
          <g
            key={`grupo-${no}`}
            data-grupo={no}
            className={onNo ? 'cursor-pointer' : undefined}
            onClick={onNo ? () => onNo(no) : undefined}
          >
            <title>{`${p.grupo} itens em «${rotulo.get(no) ?? no}» — clique para ver a lista`}</title>
            <rect x={pos.x} y={pos.y} width={CARD_W} height={CHIP_H} rx={5} fill="var(--surface-2)" stroke="var(--border)" />
            <text x={pos.x + CARD_W / 2} y={pos.y + 13} fontSize={12} fontWeight={600} textAnchor="middle" fill="var(--text)">
              ×{p.grupo}
            </text>
          </g>
        )
      })}

      {/* fichas por cima (mudam de nó com transição quando o SSE traz o item_mudou) */}
      {[...porNo.entries()].flatMap(([no, p]) => {
        const c = caixas.get(no)
        if (!c) return []
        return p.visiveis.map((f, i) => {
          const pos = posFicha(c, i)
          const borda = f.parada ? 'var(--parada)' : f.dele ? 'var(--ator-humano)' : 'var(--border)'
          const rot = rotulo.get(no) ?? no
          return (
            <motion.g
              key={`${f.projeto}/${f.item}`}
              initial={false}
              animate={{ x: pos.x, y: pos.y }}
              transition={reduzir ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 30 }}
              className="cursor-pointer"
              data-ficha={f.item}
              role="link"
              tabIndex={0}
              aria-label={rotuloDaFicha(f, rot, palavraDoDono(donoDe(f), olhar))}
              {...eventos(f, rot, () => navigate(linkDaFicha(f)))}
              onKeyDown={(e) => e.key === 'Enter' && navigate(linkDaFicha(f))}
            >
              <rect
                width={CARD_W}
                height={CHIP_H}
                rx={5}
                fill="var(--surface)"
                stroke={borda}
                strokeWidth={f.parada || f.dele ? 1.5 : 1}
              />
              {f.rodando && <circle cx={9} cy={CHIP_H / 2} r={3.5} fill="var(--accent)" className="ap-pulsa" />}
              <text
                x={f.rodando ? 17 : 7}
                y={13}
                fontSize={12}
                fill="var(--text)"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {ICONE_TIPO[f.tipo] ?? ''} {cortar(f.item, f.rodando ? cap.ficha - 1 : cap.ficha)}
              </text>
              {f.parada && (
                <text x={CARD_W - 8} y={13} fontSize={12} fontWeight={700} textAnchor="end" fill="var(--parada)">
                  !
                </text>
              )}
            </motion.g>
          )
        })
      })}
    </svg>
    <DicaFicha dica={dica} onFechar={fechar} />
    </>
  )
}
