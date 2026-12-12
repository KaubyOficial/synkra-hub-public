import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { ap, atorAgora, type ApArquivo, type ApItem, type ApItemDetalhe, type ApJob } from '../lib/autopilot.ts'
import { AtorChip, Cartao, CopiarCaminho, Desde } from '../components/autopilot/Pecas.tsx'
import { Botoes } from '../components/autopilot/Botoes.tsx'
import { Markdown } from '../components/autopilot/Markdown.tsx'
import { linkDoItem } from '../components/autopilot/Inbox.tsx'
import { MODO_NUVEM } from '../lib/modo.ts'
import { AbrirLinkNuvem } from '../components/nuvem/AbrirLinkNuvem.tsx'
import { SoNoPc } from '../components/nuvem/SoNoPc.tsx'
import { ganchos } from '../lib/nuvem/ganchos.ts'
import { lerProvaDoOutline, useVistoStore, type ProvaOutline } from '../lib/nuvem/visto.ts'
import { donoDe, rotuloDono, PESSOA_A, PESSOA_B } from '../lib/pessoa.ts'

function LogDoJob({ projeto, item, job }: { projeto: string; item: string; job: ApJob }) {
  const [texto, setTexto] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const pos = useRef(0)
  const caixa = useRef<HTMLPreElement>(null)

  useEffect(() => {
    let parar = false
    pos.current = 0
    setTexto('')
    async function puxar() {
      try {
        const r = await ap.log(projeto, item, job.id, pos.current)
        if (parar) return
        if (r.texto) setTexto((t) => (pos.current === 0 ? r.texto : t + r.texto))
        pos.current = r.proximo || pos.current
        if (r.vivo && !parar) setTimeout(puxar, 2000)
      } catch (e) {
        if (!parar) setErro(e instanceof Error ? e.message : String(e))
      }
    }
    void puxar()
    return () => {
      parar = true
    }
  }, [projeto, item, job.id])

  useEffect(() => {
    if (caixa.current) caixa.current.scrollTop = caixa.current.scrollHeight
  }, [texto])

  if (erro) return <p className="text-xs" style={{ color: 'var(--parada)' }}>{erro}</p>
  return (
    <pre
      ref={caixa}
      className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2 font-mono text-[11px]"
      aria-label={`log do job ${job.id}`}
    >
      {texto || 'carregando o log…'}
    </pre>
  )
}

function LinhaJob({ projeto, item, job }: { projeto: string; item: string; job: ApJob }) {
  const [aberto, setAberto] = useState(job.vivo)
  const cor = job.vivo ? 'var(--ator-ia)' : job.rc && job.rc !== 0 ? 'var(--parada)' : 'var(--color-muted)'
  return (
    <li className="border-b border-border py-2 last:border-0">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-mono text-xs text-muted">#{job.id}</span>
        <span className="font-medium">{job.acao}</span>
        <span className="text-xs" style={{ color: cor }}>
          {job.vivo ? '▶ rodando' : job.tipo === 'botao' ? 'botão' : `rc ${job.rc ?? '?'}`}
        </span>
        {job.verificado && job.tipo !== 'botao' && <span className="text-xs text-muted">· {job.verificado}</span>}
        {job.custo_usd_equivalente != null && (
          <span className="text-xs text-muted" title="preço-equivalente da assinatura (não é cobrança)">
            · ≈ US$ {job.custo_usd_equivalente.toFixed(2)}
          </span>
        )}
        <span className="ml-auto">
          <Desde iso={job.inicio} prefixo="início" />
        </span>
        {(job.tem_log || job.motivo) &&
          (MODO_NUVEM ? (
            job.tem_log && <SoNoPc>o log ao vivo só abre no PC do Alex</SoNoPc>
          ) : (
            <button type="button" onClick={() => setAberto(!aberto)} className="text-xs text-accent hover:underline">
              {aberto ? 'fechar log' : 'ver log'}
            </button>
          ))}
      </div>
      {job.motivo && <p className="text-xs text-muted">{job.motivo}</p>}
      {!MODO_NUVEM && aberto && job.tem_log && <LogDoJob projeto={projeto} item={item} job={job} />}
    </li>
  )
}

function ArquivoLinha({ a, projeto, item, soPc = false, planilha = false }: { a: ApArquivo; projeto: string; item: string; soPc?: boolean; planilha?: boolean }) {
  const [texto, setTexto] = useState<string | null>(null)
  return (
    <li className="flex flex-col gap-1 border-b border-border py-2 last:border-0">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-0 flex-1">{a.rotulo}</span>
        {a.tipo === 'link' &&
          a.abrir &&
          (MODO_NUVEM ? (
            // 08.5 (d): o painel local e o caminho do PC a nuvem não guarda: «só no PC». O resto abre pela tabela `links`
            soPc ? <SoNoPc>este link só abre no PC</SoNoPc> : <AbrirLinkNuvem projeto={projeto} item={item} nome={a.nome} rotulo="abrir ↗" planilha={planilha} />
          ) : (
            <a href={a.abrir} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">
              abrir ↗
            </a>
          ))}
        {a.ver && (
          <button
            type="button"
            className="text-xs text-accent hover:underline"
            onClick={async () => setTexto(texto === null ? await ap.arquivo(a.ver as string) : null)}
          >
            {texto === null ? 'ver aqui' : 'fechar'}
          </button>
        )}
        {a.caminho && !MODO_NUVEM && <CopiarCaminho caminho={a.caminho} />}
      </div>
      {texto !== null && (
        <div className="max-h-[32rem] overflow-auto rounded-lg border border-border p-3">
          <Markdown texto={texto} />
        </div>
      )}
    </li>
  )
}

/** O outline (e a espinha PT do agent-reviewer) é o que ele lê antes de aprovar: inline, sem clique. */
export function OutlineInline({ arquivos, itemDoOutline }: { arquivos: ApArquivo[]; itemDoOutline: { projeto: string; item: string } }) {
  const outline = arquivos.find((a) => a.nome === 'outline' && a.ver)
  const revisao = arquivos.find((a) => a.nome === 'revisao' && a.ver)
  // O texto e a prova dele chegam JUNTOS (uma leitura) e ficam JUNTOS no estado: o que a tela registra como «visto» é sempre a
  // prova do texto que está desenhado, nunca a de uma leitura mais nova que ainda não apareceu.
  const [txt, setTxt] = useState<{ outline?: string; revisao?: string; prova?: ProvaOutline | null }>({})
  useEffect(() => {
    let vivo = true
    const ler = async () => {
      const o = outline?.ver ? await ap.arquivoComProva(outline.ver).catch(() => undefined) : undefined
      const r = revisao?.ver ? await ap.arquivo(revisao.ver).catch(() => undefined) : undefined
      if (!vivo) return
      const prova = o ? lerProvaDoOutline(o.prova) : null
      setTxt((antes) =>
        antes.outline === o?.texto && antes.revisao === r && antes.prova?.outline.sha256 === prova?.outline.sha256
          ? antes
          : { outline: o?.texto, revisao: r, prova },
      )
    }
    void ler()
    // online: se o PC publicar um outline novo enquanto a pessoa está aqui, o texto E a prova passam juntos para o novo
    const relogio = MODO_NUVEM ? setInterval(() => void ler(), 20_000) : null
    return () => {
      vivo = false
      if (relogio) clearInterval(relogio)
    }
  }, [outline?.ver, revisao?.ver])
  const { projeto: pItem, item: iItem } = itemDoOutline
  useEffect(() => {
    // registra DEPOIS de o texto estar desenhado (efeito roda após o commit) e desfaz ao trocar de texto ou sair da tela
    if (!MODO_NUVEM || txt.outline === undefined || !txt.prova) return
    useVistoStore.getState().mostrar(pItem, iItem, txt.prova)
    return () => useVistoStore.getState().esquecer(pItem, iItem)
  }, [txt.outline, txt.prova, pItem, iItem])
  if (!outline) return null
  return (
    <Cartao className="mb-4">
      <h2 className="mb-2 text-sm font-semibold">Outline</h2>
      {txt.revisao && (
        <details className="mb-3 rounded-lg border border-border p-2">
          <summary className="cursor-pointer text-sm font-medium">Revisão do outline (espinha em PT)</summary>
          <Markdown texto={txt.revisao} />
        </details>
      )}
      {txt.outline ? <Markdown texto={txt.outline} /> : <p className="text-sm text-muted">carregando…</p>}
    </Cartao>
  )
}

/** 05.6: a lapidação da Omega — ele lê aqui e marca «vi» (o relatório do cron, inline).
 *  06.1 (R3-4): o mesmo para a 2ª conferência de fatos (`faktencheck`), que é arquivo do PC, não link. */
function RelatorioInline({ arquivos, nome = 'relatorio', titulo = 'Relatório' }: {
  arquivos: ApArquivo[]
  nome?: string
  titulo?: string
}) {
  const rel = arquivos.find((a) => a.nome === nome && a.ver)
  const [txt, setTxt] = useState<string | undefined>()
  useEffect(() => {
    let vivo = true
    void (async () => {
      const t = rel?.ver ? await ap.arquivo(rel.ver).catch(() => undefined) : undefined
      if (vivo) setTxt(t)
    })()
    return () => {
      vivo = false
    }
  }, [rel?.ver])
  if (!rel) return null
  return (
    <Cartao className="mb-4">
      <h2 className="mb-2 text-sm font-semibold">{titulo}</h2>
      {txt ? <Markdown texto={txt} /> : <p className="text-sm text-muted">carregando…</p>}
    </Cartao>
  )
}

export default function ItemView() {
  const { projeto = '', item = '' } = useParams()
  const olhar = ganchos.useOlhar()
  const ultimoEvento = useAutopilotStore((s) => s.ultimoEvento)
  const ligarSSE = useAutopilotStore((s) => s.ligarSSE)
  const [d, setD] = useState<ApItemDetalhe | null>(null)
  const [subs, setSubs] = useState<ApItem[]>([])
  const [aba, setAba] = useState<'item' | 'subs'>('item')
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    try {
      const det = await ap.item(projeto, item)
      setD(det)
      setErro(null)
      if (det.item.tipo === 'video') {
        const todos = await ap.itensDoProjeto(projeto).catch(() => null)
        setSubs((todos?.itens ?? []).filter((i) => i.item.startsWith(`${det.item.item}-S`)))
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e))
    }
  }, [projeto, item])

  useEffect(() => {
    void carregar()
  }, [carregar])
  useEffect(() => ligarSSE(), [ligarSSE])
  useEffect(() => {
    if (ultimoEvento && ultimoEvento.projeto === projeto && (!ultimoEvento.item || ultimoEvento.item === item)) {
      void carregar()
    }
  }, [ultimoEvento, projeto, item, carregar])

  if (erro) {
    return (
      <div className="mx-auto max-w-4xl px-5 py-6">
        <Link to="/" className="text-sm text-accent">← início</Link>
        <p className="mt-4 text-sm" style={{ color: 'var(--parada)' }}>{erro}</p>
      </div>
    )
  }
  if (!d) return <div className="p-10 text-center text-sm text-muted">carregando…</div>

  const it = d.item
  const ator = atorAgora(it)
  const passadas = new Set(d.historico.map((h) => h.para))
  const rotulos = new Map(d.etapas.map((e) => [e.id, e.rotulo]))
  // R3-12: o histórico fala a língua dele (o rótulo da etapa), não o id interno
  const rotuloDe = (id: string) => (id === '(saiu)' ? 'saiu da lista' : rotulos.get(id) ?? id)
  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-5">
      <Link to={`/a/${encodeURIComponent(projeto)}`} className="text-sm text-accent">
        ← {projeto}
      </Link>

      <header className="mt-2 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-mono text-xl font-bold">{it.item}</h1>
          <AtorChip
            ator={ator}
            parada={!!it.parada}
            rotulo={olhar.nuvem ? rotuloDono(donoDe(it), it.quem) : undefined}
            dono={olhar.nuvem ? donoDe(it) : undefined}
          />
          <span className="text-sm font-medium">{it.rotulo || it.etapa}</span>
          <Desde iso={it.desde} />
        </div>
        {it.detalhe?.titulo && <p className="mt-1 text-sm text-muted">«{it.detalhe.titulo}»</p>}
        {it.agentes.length > 0 && <p className="mt-1 text-xs text-muted">agentes: {it.agentes.join(', ')}</p>}
        {it.detalhe?.job && (
          <p className="mt-1 text-xs" style={{ color: 'var(--ator-ia)' }}>
            ▶ autopilot rodando {it.detalhe.job.acao} (job {it.detalhe.job.id})
          </p>
        )}
      </header>

      {it.tipo === 'video' && subs.length > 0 && (
        <div role="tablist" className="mb-4 flex gap-1">
          {(['item', 'subs'] as const).map((a) => (
            <button
              key={a}
              role="tab"
              aria-selected={aba === a}
              onClick={() => setAba(a)}
              className={`min-h-[44px] rounded-lg px-3 text-sm sm:min-h-0 sm:py-1.5 ${
                aba === a ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2'
              }`}
            >
              {a === 'item' ? 'Vídeo' : `Shorts (${subs.length})`}
            </button>
          ))}
        </div>
      )}

      {aba === 'subs' ? (
        <Cartao>
          <ul>
            {subs.map((s) => (
              <li key={s.item} className="flex flex-wrap items-center gap-2 border-b border-border py-2 last:border-0">
                <Link to={linkDoItem(s)} className="font-mono text-sm hover:text-accent">{s.item}</Link>
                <AtorChip ator={atorAgora(s)} parada={!!s.parada} />
                <span className="text-sm">{s.rotulo}</span>
                <span className="ml-auto"><Desde iso={s.desde} /></span>
              </li>
            ))}
          </ul>
        </Cartao>
      ) : (
        <>
          {(it.parada || it.gate) && (
            <Cartao className="mb-4">
              {it.parada && (
                <>
                  <h2 className="text-sm font-semibold" style={{ color: 'var(--parada)' }}>Parada</h2>
                  <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 text-xs">
                    {String(it.parada.erro ?? '')}
                  </pre>
                  {it.o_que_fazer && <p className="mt-2 text-sm">→ o que fazer: {it.o_que_fazer}</p>}
                  {typeof it.parada.retomar_com === 'string' && it.parada.retomar_com && (
                    <details className="mt-1 text-xs text-muted">
                      <summary className="cursor-pointer">comando para o terminal (se preferir)</summary>
                      <code className="mt-1 block break-all font-mono">{it.parada.retomar_com}</code>
                    </details>
                  )}
                </>
              )}
              {it.gate?.instrucao && <p className={`mb-2 text-sm ${it.parada ? 'mt-2 text-muted' : ''}`}>→ {it.gate.instrucao}</p>}
              {/* online, os botões valem para quem é o dono do item (Alex OU Sam: os dois têm os mesmos poderes) */}
              {(olhar.nuvem ? donoDe(it) === PESSOA_A || donoDe(it) === PESSOA_B : it.dele) && <div className="mt-2"><Botoes item={it} /></div>}
              {!it.dele && it.detalhe?.job && (
                <p className="text-xs text-muted">A máquina ainda trabalha neste item — os botões voltam quando o job terminar.</p>
              )}
            </Cartao>
          )}

          {typeof it.detalhe?.comando_sync === 'string' && it.detalhe.comando_sync && (
            <details className="mb-4 text-xs text-muted">
              <summary className="cursor-pointer">comando para o terminal (sincronizar a aba SHORTS)</summary>
              <code className="mt-1 block break-all font-mono">{it.detalhe.comando_sync}</code>
            </details>
          )}
          {it.etapa === 'roteiro.aprovar' && <OutlineInline arquivos={d.arquivos} itemDoOutline={{ projeto: it.projeto, item: it.item }} />}
          {it.etapa.startsWith('alerta.') && <RelatorioInline arquivos={d.arquivos} />}
          {it.etapa === 'roteiro.verdade' && (
            <RelatorioInline arquivos={d.arquivos} nome="faktencheck" titulo="Relatório da conferência de fatos" />
          )}

          <Cartao className="mb-4">
            <h2 className="mb-2 text-sm font-semibold">Linha do tempo</h2>
            <ol className="flex flex-wrap gap-1 text-[11px]">
              {d.etapas
                .filter((e) =>
                  // R3-12: a linha do tempo é a do RAMO do item (o short vê as etapas do short)
                  e.ramo !== undefined ? e.ramo === (it.sub_loop || '') : !e.id.startsWith('short.') && !e.id.startsWith('comunidade.'),
                )
                .map((e) => {
                  const atual = e.id === it.etapa
                  return (
                    <li
                      key={e.id}
                      className="rounded-full px-2 py-0.5"
                      style={{
                        background: atual ? 'var(--color-accent)' : passadas.has(e.id) ? 'var(--color-accent-soft)' : 'var(--color-surface-2)',
                        color: atual ? 'white' : passadas.has(e.id) ? 'var(--color-accent)' : 'var(--color-muted)',
                      }}
                      title={e.id}
                    >
                      {e.rotulo}
                    </li>
                  )
                })}
            </ol>
            <ul className="mt-3 space-y-0.5 text-xs text-muted">
              {d.historico.map((h, n) => (
                <li key={n} className="flex gap-2">
                  <span className="tabular-nums">
                    {new Date(h.quando).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <span>
                    {h.item && h.item !== it.item ? `${h.item}: ` : ''}
                    {h.de ? rotuloDe(h.de) : '—'} → {rotuloDe(h.para)}
                  </span>
                </li>
              ))}
            </ul>
          </Cartao>

          {d.arquivos.length > 0 && (
            <Cartao className="mb-4">
              <h2 className="mb-1 text-sm font-semibold">Arquivos e links</h2>
              <ul>
                {d.arquivos.map((a) => (
                  <ArquivoLinha key={a.nome} a={a} projeto={it.projeto} item={it.item} soPc={(it.links_so_pc_online ?? []).includes(a.nome)} planilha={(it.links_planilha ?? []).includes(a.nome)} />
                ))}
              </ul>
            </Cartao>
          )}

          <Cartao>
            <h2 className="mb-1 text-sm font-semibold">Jobs ({d.jobs.length})</h2>
            {d.jobs.length === 0 ? (
              <p className="text-sm text-muted">Nenhum job do autopilot neste item ainda.</p>
            ) : (
              <ul>
                {d.jobs.map((j) => (
                  <LinhaJob key={j.id} projeto={projeto} item={it.item} job={j} />
                ))}
              </ul>
            )}
          </Cartao>
        </>
      )}
    </div>
  )
}
