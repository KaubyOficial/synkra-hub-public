import { useState } from 'react'
import { rotuloStatus, terminouRecente, useComandosStore } from '../../lib/nuvem/comandos.ts'
import type { Comando } from '../../lib/nuvem/tipos.ts'
import { useNuvemStore } from '../../store/useNuvemStore.ts'
import { useAgora } from './FaixaNuvem.tsx'

const TEXTO_STATUS: Record<string, string> = { todo: 'a fazer', doing: 'em andamento', done: 'feito', blocked: 'travada' }

/** Frase simples do que o pedido faz (o que a pessoa clicou). */
export function descreverPedido(c: Pick<Comando, 'nome' | 'args' | 'projeto'>): string {
  const a = c.args as Record<string, unknown>
  const t = typeof a.titulo_esperado === 'string' ? `«${a.titulo_esperado}»` : ''
  switch (c.nome) {
    case 'task_patch':
      return `Tarefa ${t}${typeof a.status === 'string' ? ` → ${TEXTO_STATUS[a.status] ?? a.status}` : ''}${a.due !== undefined ? ' (prazo)' : ''}`
    case 'task_remove':
      return `Tirar a tarefa ${t}`
    case 'task_add':
      return `Nova tarefa «${String(a.title ?? '')}»`
    case 'link_add':
      return `Novo link «${String(a.label ?? '')}»`
    case 'progress_set':
      return `Progresso do projeto${c.projeto ? ` ${c.projeto}` : ''}`
    default:
      return c.nome
  }
}

/**
 * As edições que não têm botão próprio (marcar tarefa, arrastar no quadro, novo link) mostram aqui o
 * andamento do pedido: «na fila» → «executando» → «feito» ou o erro. Região viva (aria-live).
 * Os botões do gate e o «abrir link» mostram o estado no próprio lugar.
 */
export function FilaDePedidos() {
  const lista = useComandosStore((s) => s.lista)
  const falhas = useComandosStore((s) => s.falhas)
  const dispensarFalha = useComandosStore((s) => s.dispensarFalha)
  const pessoas = useNuvemStore((s) => s.pessoas)
  const eu = useNuvemStore((s) => s.pessoa)
  const [fechados, setFechados] = useState<Set<number>>(new Set())
  const agora = useAgora(5_000)

  const pedidos = Object.values(lista)
    .filter((c) => c.tipo === 'hub' && c.nome !== 'config' && !fechados.has(c.id) && terminouRecente(c, agora))
    .sort((a, b) => b.id - a.id)
    .slice(0, 4)

  return (
    <div
      aria-live="polite"
      aria-label="Pedidos enviados"
      data-testid="fila-de-pedidos"
      className="pointer-events-none fixed bottom-3 left-3 right-3 z-40 flex flex-col items-start gap-2 sm:right-auto sm:max-w-sm"
    >
      {falhas.map((f) => (
        <div
          key={`f${f.id}`}
          role="alert"
          className="pointer-events-auto flex w-full items-start gap-2 rounded-lg border border-border bg-surface p-3 text-sm shadow-lg"
        >
          <span className="min-w-0 flex-1" style={{ color: 'var(--parada)' }}>
            Não enviei o pedido: {f.texto}
          </span>
          <button type="button" aria-label="Fechar aviso" className="min-h-[32px] px-1 text-muted" onClick={() => dispensarFalha(f.id)}>
            ✕
          </button>
        </div>
      ))}
      {pedidos.map((c) => {
        const quem = c.criado_por !== eu?.id ? pessoas.find((p) => p.id === c.criado_por)?.nome : undefined
        const erro = c.status === 'erro'
        return (
          <div
            key={c.id}
            data-testid={`pedido-${c.id}`}
            className="pointer-events-auto flex w-full items-start gap-2 rounded-lg border border-border bg-surface p-3 text-sm shadow-lg"
          >
            <span className="min-w-0 flex-1">
              {descreverPedido(c)}
              {quem ? <span className="text-muted"> (pedido de {quem})</span> : null}
              {' — '}
              <strong style={{ color: erro ? 'var(--parada)' : c.status === 'feito' ? 'var(--color-st-active)' : undefined }}>
                {rotuloStatus(c)}
              </strong>
            </span>
            {(c.status === 'feito' || erro) && (
              <button
                type="button"
                aria-label="Fechar aviso"
                className="min-h-[32px] px-1 text-muted"
                onClick={() => setFechados((s) => new Set(s).add(c.id))}
              >
                ✕
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
