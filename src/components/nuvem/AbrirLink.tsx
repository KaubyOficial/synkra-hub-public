import { useState } from 'react'
import { pedirLink } from '../../lib/nuvem/fonte.ts'
import { chaveDe, estaAberto, ultimoDaChave, useComandosStore } from '../../lib/nuvem/comandos.ts'
import { enderecoSeguro, useLinkPermanente } from '../../lib/nuvem/links.ts'
import { useAgora } from './FaixaNuvem.tsx'

/** O link que o PC devolve vale 10 min (depois ele apaga e escreve «link expirado»). */
export const VALIDADE_LINK_MS = 10 * 60_000

/** Só endereço https:// de verdade vira link clicável; qualquer outra coisa é texto (a regra mora em `links.ts`). */
export { enderecoSeguro }

const classe = 'inline-flex min-h-[44px] items-center text-xs text-accent hover:underline sm:min-h-0'

/**
 * `abrir ↗` no modo nuvem (08.2). O endereço PERMANENTE mora na tabela `links`: com a linha, o botão é um link comum
 * (nova aba, https conferido aqui também) e abre com o PC desligado. Só quando o link é permitido online mas ainda
 * não tem linha, o clique pede o endereço ao PC (pedido `abrir_link`; vale 10 min): o navegador só deixa abrir aba
 * nova a partir de um clique da própria pessoa, por isso esse endereço nunca é aberto sozinho. A planilha não tem esse
 * caminho (o `abrir_link` a recusa): sem linha, diz que o link ainda não foi enviado.
 */
export function AbrirLink({
  projeto,
  item,
  nome,
  rotulo,
  planilha = false,
}: {
  projeto: string
  item: string
  nome: string
  rotulo: string
  planilha?: boolean
}) {
  const perm = useLinkPermanente(projeto, item, nome)
  const chave = chaveDe({ tipo: 'abrir_link', nome, projeto, item })
  const c = useComandosStore((s) => ultimoDaChave(s.lista, chave))
  const incerto = useComandosStore((s) => !!s.incertos[chave])
  const agora = useAgora(10_000)
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const pedir = async () => {
    if (enviando) return
    setEnviando(true)
    setErro(null)
    try {
      await pedirLink(projeto, item, nome)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu certo agora.')
    } finally {
      setEnviando(false)
    }
  }

  const aberto = !!c && estaAberto(c)
  const base = `🔗 ${rotulo}`

  const emPedido = aberto || enviando || incerto
  let corpo: React.ReactNode
  if (perm.url) {
    corpo = (
      <a href={perm.url} target="_blank" rel="noopener noreferrer" className={classe} data-testid={`link-${nome}`}>
        {rotulo.includes('↗') ? `🔗 ${rotulo}` : `${base} ↗`}
      </a>
    )
  } else if (!emPedido && perm.situacao === 'carregando') {
    corpo = (
      <span className="text-xs text-muted" data-testid={`link-${nome}`}>
        {base}
      </span>
    )
  } else if (!emPedido && planilha) {
    corpo = (
      <span className="text-xs text-muted" data-testid={`link-${nome}`}>
        {base} — o link ainda não foi enviado para o site (o PC do Alex envia na próxima leitura)
      </span>
    )
  } else if (emPedido) {
    corpo = (
      <span className="text-xs text-muted" data-testid={`link-${nome}`}>
        {base} — {c?.status === 'executando' ? 'buscando o endereço no PC…' : 'na fila (o PC do Alex busca o endereço)'}
      </span>
    )
  } else if (c && c.status === 'feito') {
    const url = enderecoSeguro(c.mensagem)
    const venceu = Date.parse(c.executado_em ?? c.criado_em) + VALIDADE_LINK_MS < agora
    if (url && !venceu) {
      corpo = (
        <span className="inline-flex flex-wrap items-center gap-2">
          <a href={url} target="_blank" rel="noopener noreferrer" className={classe} data-testid={`link-${nome}`}>
            {base} — abrir agora ↗
          </a>
          <span className="text-[11px] text-muted">vale por 10 min</span>
        </span>
      )
    } else {
      corpo = (
        <span className="inline-flex flex-wrap items-center gap-2 text-xs text-muted" data-testid={`link-${nome}`}>
          {base} — {url || !c.mensagem ? 'link expirado' : c.mensagem}
          <button type="button" className={classe} onClick={() => void pedir()}>
            pedir de novo
          </button>
        </span>
      )
    }
  } else {
    const msg = erro ?? (c && c.status === 'erro' ? (c.mensagem ?? 'o PC não conseguiu abrir') : null)
    corpo = (
      <span className="inline-flex flex-wrap items-center gap-2">
        <button type="button" className={classe} onClick={() => void pedir()} data-testid={`link-${nome}`}>
          {base}
        </button>
        {msg && (
          <span role="alert" className="text-xs" style={{ color: 'var(--parada)' }}>
            {msg}
          </span>
        )}
      </span>
    )
  }
  return <span aria-live="polite">{corpo}</span>
}
