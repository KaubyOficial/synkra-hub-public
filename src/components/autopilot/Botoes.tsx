import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import {
  ap,
  ApErro,
  FRASE_OK,
  ROTULO_BOTAO,
  ROTULO_CAMPO,
  type ApItem,
  type ApResposta,
  type CamposAcao,
} from '../../lib/autopilot.ts'
import { MODO_NUVEM } from '../../lib/modo.ts'
import { ganchos } from '../../lib/nuvem/ganchos.ts'
import { avisoDeTraco, chaveDe, ehDuravel, estaAberto, rotuloStatus, terminouRecente } from '../../lib/nuvem/pedidos.ts'
import { chaveDoItem, ehAprovacaoDuravel, provaDaAprovacao, useVistoStore } from '../../lib/nuvem/visto.ts'
import { souPersonA } from '../../lib/pessoa.ts'

/** Botões que pedem LER algo antes (o outline): no inbox viram «Ler … e aprovar →» (06.1, R3-5). */
const LER_ANTES = new Set(['aprovar_outline', 'aprovar_outline_com_problemas'])

function linhaDoItem(it: ApItem) {
  return `/a/${encodeURIComponent(it.projeto)}/${encodeURIComponent(it.item)}`
}

/** Os botões que destravam o item: os do gate da etapa ATUAL (o mesmo filtro do `acoes.executar`), mais
 *  "Relançar" quando a parada é do autopilot. Campo pedido pelo registro abre um formulário curto; botão
 *  pesado (gasta: montagem, narração paga) ou que não se desfaz (descartar) pede confirmação. Com um pedido
 *  dele na fila, os botões somem e a tela diz por que ainda não rodou (06.1, R3-6). */
export function Botoes({ item, compacto = false }: { item: ApItem; compacto?: boolean }) {
  const defs = useAutopilotStore((s) => s.botoes)
  const tick = useAutopilotStore((s) => s.health?.daemon.tick_segundos)
  const pausado = useAutopilotStore((s) => s.health?.daemon.pausado)
  const modo = useAutopilotStore((s) => s.estado?.projetos.find((p) => p.id === item.projeto)?.modo)
  const recarregar = useAutopilotStore((s) => s.recarregar)
  // Modo nuvem: o estado de cada botão vem dos pedidos gravados no banco (também depois de recarregar a
  // página e para o que a outra pessoa clicou). No hub local estes ganchos devolvem listas vazias.
  const todosPedidos = ganchos.usePedidos()
  const incertos = ganchos.useIncertos()
  const { euId, pessoas } = ganchos.usePessoas()
  const olhar = ganchos.useOlhar()
  // 08.3: o outline que está DESENHADO na tela agora, com a prova que veio junto do texto (só online; no hub local fica vazio)
  const visto = useVistoStore((s) => s.outline[chaveDoItem(item.projeto, item.item)])
  const [aberto, setAberto] = useState<string | null>(null)
  const [confirmar, setConfirmar] = useState<string | null>(null)
  const [valores, setValores] = useState<Record<string, string>>({})
  const [escopo, setEscopo] = useState<'video' | 'canal'>('video')
  const [enviando, setEnviando] = useState(false)
  const [resposta, setResposta] = useState<{ ok: boolean; texto: string; detalhe?: string } | null>(null)

  if (item.pedido_aberto) {
    const p = item.pedido_aberto
    const rot = ROTULO_BOTAO[p.acao] ?? (p.acao === 'roteiro_responder' ? 'sua resposta' : p.acao)
    return (
      <p className="text-xs" style={{ color: 'var(--ator-ia)' }} data-testid={`pedido-${item.item}`}>
        ⏳ {souPersonA(olhar) ? 'seu pedido' : 'o pedido'} ({rot}) está na fila: {p.motivo}
      </p>
    )
  }

  const semSessao = new Set(item.botoes_sem_sessao ?? [])
  let nomes = (item.gate?.botoes ?? []).filter((n) => !semSessao.has(n))
  if (item.parada?.origem === 'autopilot' && !nomes.includes('relancar')) nomes.unshift('relancar')
  const lerAntes = compacto && (item.gate?.links ?? []).includes('outline') && nomes.some((n) => LER_ANTES.has(n))
  if (lerAntes) nomes = nomes.filter((n) => !LER_ANTES.has(n))
  const avisoSessao = semSessao.size > 0 && (item.gate?.botoes ?? []).some((n) => semSessao.has(n))
  if (!nomes.length && !lerAntes && !avisoSessao) return null

  const pedidosDoItem = MODO_NUVEM
    ? todosPedidos.filter((c) => c.tipo === 'acao' && c.projeto === item.projeto && c.item === item.item)
    : []
  const andamentoDe = (nome: string) => {
    const meus = pedidosDoItem.filter((c) => c.nome === nome)
    const ultimo = meus[meus.length - 1]
    const aberto = !!ultimo && estaAberto(ultimo)
    const duvida = incertos.includes(chaveDe({ tipo: 'acao', nome, projeto: item.projeto, item: item.item }))
    return { ocupado: aberto || duvida, ultimo, duvida }
  }
  /** Online, o botão de aprovação só liga com a PROVA do que foi visto; sem ela, a razão aparece escrita. */
  const semProva = (nome: string): string | null =>
    MODO_NUVEM && ehAprovacaoDuravel(nome) ? provaDaAprovacao(nome, item, visto).motivo : null
  const aprovacaoGuardada = pedidosDoItem.some((c) => ehDuravel(c) && estaAberto(c))
  const linhasDePedido = [...pedidosDoItem]
    .filter((c) => terminouRecente(c))
    .sort((a, b) => b.id - a.id)
    .slice(0, 3)

  /** Online: texto que começa com «-» o PC recusa; a tela avisa ANTES de enviar (hub local: o comando já vai com espaço na frente). */
  const avisosDeTraco = (nome: string) =>
    MODO_NUVEM
      ? (defs[nome]?.campos ?? []).flatMap((c) => {
          const a = avisoDeTraco(c, valores[c] ?? '')
          return a ? [{ campo: c, aviso: a }] : []
        })
      : []

  async function enviar(nome: string) {
    if (avisosDeTraco(nome).length) return
    const def = defs[nome]
    const campos: CamposAcao = { projeto: item.projeto, item: item.item }
    for (const c of def?.campos ?? []) {
      const v = (valores[c] ?? '').trim()
      if (v) (campos as unknown as Record<string, string>)[c] = v
    }
    if (def?.escopo) campos.escopo = escopo
    if (MODO_NUVEM && ehAprovacaoDuravel(nome)) {
      const { prova, motivo } = provaDaAprovacao(nome, item, useVistoStore.getState().outline[chaveDoItem(item.projeto, item.item)])
      if (!prova) {
        setResposta({ ok: false, texto: motivo ?? 'Sem a prova do que você viu, não dá para aprovar online.' })
        return
      }
      campos.prova = prova // vai em args.prova, separada dos campos do botão
    }
    setEnviando(true)
    setResposta(null)
    try {
      const r: ApResposta = await ap.acao(nome, campos)
      if (r.na_fila) {
        // Online o pedido só ENTROU na fila: a frase de sucesso só aparece quando ele ficar «feito».
        setAberto(null)
        setValores({})
        return
      }
      let texto = FRASE_OK[nome] ?? r.mensagem ?? 'feito'
      if (r.duplicado) texto = 'Esse pedido já tinha sido enviado há instantes — é o mesmo (nada foi feito duas vezes).'
      else if (r.depois_pedido) {
        if (modo && modo !== 'autonomo')
          texto += ' Atenção: o projeto está em «só observar» — o pedido fica guardado e nada roda até você ligar o modo autônomo em Ajustes.'
        else if (pausado) texto += ' O autopilot está pausado: o pedido roda quando você retomar.'
        else texto += ` O autopilot pega em até ${tick ?? 60} s, se houver vaga.`
      }
      const extras = (r.linhas ?? []).filter((l) => !l.startsWith('→ pedido') && !l.startsWith('lembrete:'))
      setResposta({ ok: true, texto, detalhe: extras.join('\n') || undefined })
      setAberto(null)
      setValores({})
      recarregar()
    } catch (e) {
      const corpo = e instanceof ApErro ? (e.corpo as ApResposta | null) : null
      const saida = (corpo?.saida ?? '').split('\n').filter(Boolean).slice(-6).join('\n')
      setResposta({
        ok: false,
        texto: e instanceof Error ? e.message : String(e),
        detalhe: saida || corpo?.tecnico || undefined,
      })
    } finally {
      setEnviando(false)
      setConfirmar(null)
    }
  }

  const btn =
    'min-h-[44px] rounded-lg px-3 text-sm font-medium transition-colors disabled:opacity-50 sm:min-h-0 sm:py-1.5'
  const principalNome = nomes.find((n) => !defs[n]?.perigoso)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {lerAntes && !aprovacaoGuardada && (
          <Link
            to={linhaDoItem(item)}
            className={`${btn} inline-flex items-center bg-accent text-white hover:opacity-90`}
            data-testid={`ler-${item.item}`}
          >
            Ler o outline e aprovar →
          </Link>
        )}
        {nomes.map((nome) => {
          const def = defs[nome]
          const precisaForm = !!def && (def.campos.length > 0 || def.escopo)
          const perigoso = !!def?.perigoso
          const principal = !lerAntes && nome === principalNome
          const emConfirmacao = confirmar === nome
          const pedeConfirmar = !!def && (def.pesado || perigoso)
          return (
            <button
              key={nome}
              type="button"
              title={nome}
              disabled={enviando || andamentoDe(nome).ocupado || semProva(nome) !== null}
              aria-busy={andamentoDe(nome).ocupado || undefined}
              aria-describedby={semProva(nome) ? `sem-prova-${nome}-${item.item}` : undefined}
              onClick={() => {
                setResposta(null)
                if (precisaForm) setAberto(aberto === nome ? null : nome)
                else if (pedeConfirmar && !emConfirmacao) setConfirmar(nome)
                else void enviar(nome)
              }}
              className={`${btn} ${
                principal
                  ? 'bg-accent text-white hover:opacity-90'
                  : perigoso
                    ? 'border bg-surface hover:bg-surface-2'
                    : 'border border-border bg-surface text-text hover:bg-surface-2'
              }`}
              style={
                emConfirmacao
                  ? { background: perigoso ? 'var(--parada)' : 'var(--ator-humano)', color: 'white' }
                  : perigoso
                    ? { borderColor: 'var(--parada)', color: 'var(--parada)' }
                    : undefined
              }
            >
              {emConfirmacao ? `Confirmar: ${ROTULO_BOTAO[nome] ?? nome}?` : ROTULO_BOTAO[nome] ?? nome}
              {andamentoDe(nome).ocupado &&
                ` · ${andamentoDe(nome).ultimo && estaAberto(andamentoDe(nome).ultimo!) ? rotuloStatus(andamentoDe(nome).ultimo!) : 'conferindo'}`}
            </button>
          )
        })}
        {confirmar && (
          <button type="button" onClick={() => setConfirmar(null)} className={`${btn} border border-border text-muted`}>
            Cancelar
          </button>
        )}
      </div>

      {MODO_NUVEM &&
        nomes
          .filter((n) => semProva(n) && !andamentoDe(n).ocupado)
          .map((n) => (
            <p key={n} id={`sem-prova-${n}-${item.item}`} className="text-xs text-muted" data-testid={`sem-prova-${n}-${item.item}`}>
              {ROTULO_BOTAO[n] ?? n}: {semProva(n)}
            </p>
          ))}

      {avisoSessao && (
        <p className="text-xs text-muted" data-testid={`sem-sessao-${item.item}`}>
          {souPersonA(olhar) ? 'O roteiro deste vídeo rodou na sua sessão do Claude Code' : 'O roteiro deste vídeo rodou na sessão do Alex no Claude Code'}{' '}
          (não pelo autopilot): responda lá, na mesma conversa (ex.: «opção 1»).
        </p>
      )}

      {aberto && defs[aberto] && (
        <form
          className="flex flex-col gap-2 rounded-lg border border-border bg-surface-2 p-3"
          onSubmit={(e) => {
            e.preventDefault()
            void enviar(aberto)
          }}
        >
          {defs[aberto].campos.map((c) => (
            <label key={c} className="flex flex-col gap-1 text-xs text-muted">
              {ROTULO_CAMPO[c] ?? c}
              {c === 'fala' ? (
                <textarea
                  rows={compacto ? 2 : 4}
                  value={valores[c] ?? ''}
                  onChange={(e) => setValores({ ...valores, [c]: e.target.value })}
                  className="rounded-lg border border-border bg-surface p-2 text-sm text-text"
                />
              ) : (
                <input
                  value={valores[c] ?? ''}
                  onChange={(e) => setValores({ ...valores, [c]: e.target.value })}
                  className="min-h-[44px] rounded-lg border border-border bg-surface px-2 text-sm text-text sm:min-h-0 sm:py-1"
                />
              )}
              {MODO_NUVEM && avisoDeTraco(c, valores[c] ?? '') && (
                <span role="alert" className="text-xs" style={{ color: 'var(--parada)' }} data-testid={`aviso-traco-${c}`}>
                  {avisoDeTraco(c, valores[c] ?? '')}
                </span>
              )}
            </label>
          ))}
          {defs[aberto].escopo && (
            <fieldset className="flex flex-wrap gap-3 text-xs">
              <legend className="mb-1 text-muted">Vale para</legend>
              <label className="flex min-h-[44px] items-center gap-1 sm:min-h-0">
                <input type="radio" checked={escopo === 'video'} onChange={() => setEscopo('video')} /> só este vídeo
              </label>
              <label className="flex min-h-[44px] items-center gap-1 sm:min-h-0">
                <input type="radio" checked={escopo === 'canal'} onChange={() => setEscopo('canal')} /> o canal inteiro
              </label>
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={enviando || andamentoDe(aberto).ocupado || avisosDeTraco(aberto).length > 0}
              className={`${btn} bg-accent text-white`}
            >
              {enviando ? 'enviando…' : `Enviar: ${ROTULO_BOTAO[aberto] ?? aberto}`}
            </button>
            <button type="button" onClick={() => setAberto(null)} className={`${btn} border border-border`}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {MODO_NUVEM && (
        <div role="status" aria-live="polite" data-testid={`pedidos-${item.item}`} className="flex flex-col gap-1 text-xs">
          {linhasDePedido.map((c) => {
            const quem = c.criado_por !== euId ? pessoas.find((p) => p.id === c.criado_por)?.nome : undefined
            const cor = c.status === 'erro' ? 'var(--parada)' : c.status === 'feito' ? 'var(--color-st-active)' : 'var(--ator-ia)'
            return (
              <p key={c.id} style={{ color: cor }} data-testid={`pedido-${c.id}`}>
                {ROTULO_BOTAO[c.nome] ?? c.nome}
                {quem ? ` (pedido de ${quem})` : ''}: <strong>{rotuloStatus(c)}</strong>
                {c.status === 'pendente' &&
                  (ehDuravel(c)
                    ? ' — fica guardado aqui, mesmo com o PC desligado, até o PC do Alex ligar. Só vale se o item ainda estiver na mesma etapa e na mesma versão que você viu; se mudou, o PC não aprova e pede para você revisar de novo.'
                    : ' — o PC do Alex executa em até 1 minuto. Se o PC estiver desligado, o pedido vence em 24 horas.')}
                {c.status === 'pendente' && ehDuravel(c) && c.mensagem ? ` ${c.mensagem}` : ''}
                {c.status === 'feito' && ` ${c.mensagem && !c.mensagem.startsWith('✅') ? c.mensagem : (FRASE_OK[c.nome] ?? '')}`}
                {c.status === 'erro' && ehDuravel(c) && c.mensagem?.startsWith('Mudou depois') && ' Você pode aprovar de novo.'}
              </p>
            )
          })}
        </div>
      )}

      {resposta && (
        <div role="status" className="text-xs" style={{ color: resposta.ok ? 'var(--color-st-active)' : 'var(--parada)' }}>
          <p>{resposta.texto}</p>
          {resposta.detalhe && (
            <details className="mt-1">
              <summary className="cursor-pointer text-muted">{resposta.ok ? 'mais' : 'o que o sistema disse'}</summary>
              <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 text-[11px] text-text">
                {resposta.detalhe}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
