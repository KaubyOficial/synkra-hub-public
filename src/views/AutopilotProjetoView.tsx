import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { ap, atorAgora, type ApGrafo, type ApItem } from '../lib/autopilot.ts'
import { AtorChip, AvisoDeRitmo, Cartao, Desde } from '../components/autopilot/Pecas.tsx'
import { linkDoItem } from '../components/autopilot/Inbox.tsx'
import { LegendaLoop } from '../components/autopilot/LoopMap.tsx'
import { MenuDono } from '../components/autopilot/MenuDono.tsx'
import { MapaDoLoop } from '../components/autopilot/MapaDoLoop.tsx'
import { FILTROS, contar, lerFiltro, passa, type FiltroMapa } from '../lib/mapaFiltro.ts'
import { ganchos } from '../lib/nuvem/ganchos.ts'
import {
  canaisDaEtapa,
  chaveDaLinha,
  donoPorExtenso,
  efetivoDoNo,
  fraseTrocado,
  indexarDonos,
  sobreporDonos,
} from '../lib/donos.ts'
import { donoDe, donoDoNo, esperaNaVisao, rotuloDono, rotuloSoMeus, type Olhar } from '../lib/pessoa.ts'

/** O que o filtro olha num item da lista (a ficha do mapa já vem com `rodando`). */
function filtravel(i: ApItem, olhar: Olhar) {
  return { dele: esperaNaVisao(i, olhar), parada: !!i.parada, rodando: !!i.detalhe?.job && !i.parada }
}

/** «só os meus · só rodando · só parados» (04.3): um por vez, na URL (`?ver=`), como os filtros do Board. */
function FiltroDoMapa({
  ativo,
  contagem,
  onMudar,
  olhar,
}: {
  ativo: FiltroMapa | null
  contagem: Record<FiltroMapa, number>
  onMudar: (f: FiltroMapa | null) => void
  olhar: Olhar
}) {
  const chip = (on: boolean) =>
    `inline-flex min-h-9 items-center gap-1 rounded-lg border px-2.5 text-xs transition-colors ${
      on ? 'border-accent bg-accent-soft text-accent' : 'border-border text-muted hover:text-text'
    }`
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtro do mapa">
      <button type="button" className={chip(!ativo)} aria-pressed={!ativo} onClick={() => onMudar(null)}>
        tudo
      </button>
      {FILTROS.map((f) => (
        <button
          key={f.id}
          type="button"
          title={f.id === 'meus' ? rotuloSoMeus(olhar).dica : f.dica}
          data-testid={`filtro-${f.id}`}
          className={chip(ativo === f.id)}
          aria-pressed={ativo === f.id}
          onClick={() => onMudar(ativo === f.id ? null : f.id)}
        >
          {f.id === 'meus' ? rotuloSoMeus(olhar).rotulo : f.rotulo}
          <span className="opacity-70">{contagem[f.id]}</span>
        </button>
      ))}
    </div>
  )
}

/** Um projeto do autopilot: o mapa do loop (Épico 04) e, abaixo, todos os itens (a tabela do Início leva para cá). */
export default function AutopilotProjetoView() {
  const { projeto = '' } = useParams()
  const ultimoEvento = useAutopilotStore((s) => s.ultimoEvento)
  const ligarSSE = useAutopilotStore((s) => s.ligarSSE)
  const olhar = ganchos.useOlhar()
  // Épico 10 · 10.3: o aviso de ritmo do canal (fora da contagem de pendências)
  const ritmo = useAutopilotStore((s) => s.estado?.projetos.find((p) => p.id === projeto)?.ritmo)
  const [d, setD] = useState<{ modo: string; itens: ApItem[] } | null>(null)
  const [grafo, setGrafo] = useState<ApGrafo | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [todos, setTodos] = useState(false)
  const [no, setNo] = useState<string | null>(null)
  // 09.2: o menu de dono da etapa clicada, e os canais que dividem o modelo `_fila` (lidos do registro só quando o menu abre)
  const donos = ganchos.useDonos()
  const [menu, setMenu] = useState<string | null>(null)
  const [projetosMapa, setProjetosMapa] = useState<{ projeto: string; tipo: string; nos: ApGrafo['nos'] }[]>([])
  const [params, setParams] = useSearchParams()
  const filtro = lerFiltro(params.get('ver'))
  const mudarFiltro = (f: FiltroMapa | null) => {
    const next = new URLSearchParams(params)
    if (f) next.set('ver', f)
    else next.delete('ver')
    setParams(next, { replace: true })
  }
  const listaRef = useRef<HTMLDivElement>(null)
  /** os projetos que este mapa desenha (o canal + a comunidade dele): evento de outro projeto não recarrega */
  const doMapa = useRef<Set<string>>(new Set())

  useEffect(() => ligarSSE(), [ligarSSE])
  useEffect(() => {
    const p = ultimoEvento?.projeto
    if (p && p !== projeto && !doMapa.current.has(p)) return
    const falhou = (e: unknown) => setErro(e instanceof Error ? e.message : String(e))
    ap.itensDoProjeto(projeto).then((r) => {
      setD(r)
      setErro(null)
    }, falhou)
    ap.loop(projeto).then((g) => {
      doMapa.current = new Set([g.projeto, ...g.ramos.map((r) => r.projeto)])
      setGrafo(g)
    }, falhou)
  }, [projeto, ultimoEvento])

  // 09.2: a tabela `donos` por cima do mapa do PC — o dono novo aparece já, mesmo com o PC desligado
  const sobreposto = useMemo(
    () => (grafo ? sobreporDonos(grafo, donos.linhas, { nomes: donos.nomes, daemonPausado: donos.daemonPausado }) : null),
    [grafo, donos.linhas, donos.nomes, donos.daemonPausado],
  )
  const grafoV = sobreposto?.grafo ?? null
  const divergentes = sobreposto?.divergentes ?? 0
  const avisarDivergentes = donos.avisarDivergentes
  useEffect(() => {
    avisarDivergentes(projeto, divergentes)
    return () => avisarDivergentes(projeto, 0)
  }, [projeto, divergentes, avisarDivergentes])
  useEffect(() => {
    if (menu === null || !grafoV || grafoV.tipo !== 'fila') return
    let vivo = true
    ap.mapa().then(
      (m) => vivo && setProjetosMapa(m.projetos.map((p) => ({ projeto: p.projeto, tipo: p.tipo, nos: p.nos }))),
      () => vivo && setProjetosMapa([]),
    )
    return () => {
      vivo = false
    }
  }, [menu, grafoV])

  // 08.5: «espera quem?» depende de quem olha (online); hub local: o `dele` de sempre
  const fichasDaVisao = useMemo(
    () => (olhar.nuvem ? (grafoV?.fichas ?? []).map((f) => ({ ...f, dele: esperaNaVisao(f, olhar) })) : (grafoV?.fichas ?? [])),
    [grafoV, olhar],
  )
  const itens = (d?.itens ?? []).filter((i) => (todos || !i.fim) && passa(filtravel(i, olhar), filtro))
  const noSel = grafoV?.nos.find((n) => n.id === no) ?? null
  const noDoMenu = grafoV?.nos.find((n) => n.id === menu) ?? null
  const efSel = noSel ? efetivoDoNo(noSel, indexarDonos(donos.linhas ?? []).get(chaveDaLinha(noSel.projeto, noSel.id))) : null
  const fichasDoNo = no ? fichasDaVisao.filter((f) => f.no === no && passa(f, filtro)) : []
  const contagem = useMemo(() => contar(fichasDaVisao), [fichasDaVisao])

  // no celular a lista do nó fica abaixo do mapa inteiro: rola até ela
  useEffect(() => {
    if (no) listaRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [no])
  return (
    <div className="px-4 py-6 sm:px-5">
      <div className="mx-auto max-w-4xl">
        <Link to="/" className="text-sm text-accent">← início</Link>
        <div className="mt-2 mb-4 flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold">{projeto}</h1>
          {d && <span className="text-sm text-muted">modo {d.modo} · {itens.length} item(ns)</span>}
        </div>
        <AvisoDeRitmo projeto={projeto} ritmo={ritmo} />
        {erro && <p className="text-sm" style={{ color: 'var(--parada)' }}>{erro}</p>}
      </div>

      {grafoV && (
        <section className="mb-6" aria-label="Mapa do loop">
          <div className="mx-auto mb-2 flex max-w-4xl flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Mapa do loop</h2>
            <FiltroDoMapa ativo={filtro} contagem={contagem} onMudar={mudarFiltro} olhar={olhar} />
          </div>
          <div className="mx-auto mb-2 max-w-4xl">
            <LegendaLoop />
          </div>
          <MapaDoLoop
            grafo={grafoV}
            filtro={filtro}
            onNo={(id) => setNo((x) => (x === id ? null : id))}
            onDono={(id) => {
              setNo(id)
              setMenu(id)
            }}
            selecionado={no}
          />
          {donos.erroLeitura && (
            <p className="mx-auto mt-2 max-w-4xl text-xs text-muted" data-testid="donos-erro-leitura">
              Não consegui ler a troca de dono agora ({donos.erroLeitura}). O mapa mostra o dono como o PC o enviou.
            </p>
          )}
          {grafoV.avisos.length > 0 && (
            <ul className="mx-auto mt-2 max-w-4xl text-xs text-muted">
              {grafoV.avisos.map((a) => (
                <li key={a}>⚠ {a}</li>
              ))}
            </ul>
          )}
          {noSel && (
            <div ref={listaRef} className="mx-auto mt-3 max-w-4xl">
              <Cartao>
                <div className="mb-2 flex items-center gap-2">
                  <h3 className="text-sm font-semibold">{noSel.rotulo}</h3>
                  <AtorChip
                    ator={noSel.ator}
                    rotulo={olhar.nuvem && !noSel.fim && noSel.ator ? rotuloDono(donoDoNo(noSel), noSel.quem) : undefined}
                    dono={olhar.nuvem && !noSel.fim && noSel.ator ? donoDoNo(noSel) : undefined}
                  />
                  {noSel.agentes.length > 0 && <span className="text-xs text-muted">{noSel.agentes.join(', ')}</span>}
                  <button type="button" className="ml-auto text-xs text-muted hover:text-text" onClick={() => setNo(null)}>
                    fechar
                  </button>
                </div>
                {efSel && (
                  <p className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" data-testid="no-dono">
                    <span>
                      Dono: <strong>{donoPorExtenso(efSel, noSel)}</strong>
                    </span>
                    {efSel.trocado && <span className="text-muted">{fraseTrocado(efSel, donos.nomes)}</span>}
                    {noSel.aviso_auto && <span style={{ color: 'var(--parada)' }}>{noSel.aviso_auto}</span>}
                    <button
                      type="button"
                      className="min-h-9 rounded-lg border border-border px-2.5 text-xs hover:text-accent"
                      data-testid="trocar-dono"
                      onClick={() => setMenu(noSel.id)}
                    >
                      Trocar dono
                    </button>
                  </p>
                )}
                {fichasDoNo.length === 0 ? (
                  <p className="text-sm text-muted">
                    {filtro ? 'Nenhum item desta etapa passa no filtro.' : 'Nenhum item nesta etapa agora.'}
                  </p>
                ) : (
                  <ul data-testid="lista-do-no">
                    {fichasDoNo.map((f) => (
                      <li key={`${f.projeto}/${f.item}`} className="flex flex-wrap items-center gap-2 border-b border-border py-2 last:border-0">
                        <Link to={`/a/${encodeURIComponent(f.projeto)}/${encodeURIComponent(f.item)}`} className="font-mono text-sm font-semibold hover:text-accent">
                          {f.item}
                        </Link>
                        {f.parada && <AtorChip ator={null} parada />}
                        {f.rodando && <span className="text-xs text-muted">▶ {f.agente ?? f.acao ?? 'rodando'}</span>}
                        <span className="min-w-0 flex-1 truncate text-xs text-muted">{f.titulo}</span>
                        <Desde iso={f.desde} />
                      </li>
                    ))}
                  </ul>
                )}
              </Cartao>
            </div>
          )}
        </section>
      )}

      {grafoV && noDoMenu && (
        <MenuDono
          key={`${noDoMenu.projeto}/${noDoMenu.id}`}
          no={noDoMenu}
          grafo={grafoV}
          canais={canaisDaEtapa(projetosMapa, noDoMenu.id)}
          donos={donos}
          onFechar={() => setMenu(null)}
        />
      )}

      <div className="mx-auto max-w-4xl">
        <div className="mb-2 flex items-center">
          <h2 className="text-sm font-semibold">Itens</h2>
          <label className="ml-auto flex items-center gap-1 text-xs text-muted">
            <input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> mostrar concluídos
          </label>
        </div>
        <Cartao>
          {itens.length === 0 ? (
            <p className="text-sm text-muted">{d ? 'Nenhum item.' : 'carregando…'}</p>
          ) : (
            <ul>
              {itens.map((i) => (
                <li key={i.item} className="flex flex-wrap items-center gap-2 border-b border-border py-2 last:border-0">
                  <Link to={linkDoItem(i)} className="font-mono text-sm font-semibold hover:text-accent">{i.item}</Link>
                  <AtorChip
                    ator={atorAgora(i)}
                    parada={!!i.parada}
                    rotulo={olhar.nuvem ? rotuloDono(donoDe(i), i.quem) : undefined}
                    dono={olhar.nuvem ? donoDe(i) : undefined}
                  />
                  <span className="text-sm">{i.rotulo}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted">{i.detalhe?.titulo ?? ''}</span>
                  <Desde iso={i.desde} />
                </li>
              ))}
            </ul>
          )}
        </Cartao>
      </div>
    </div>
  )
}
