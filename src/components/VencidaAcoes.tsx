import { useState } from 'react'
import type { HubTask } from '../lib/types.ts'
import { rotuloVencida } from '../lib/format.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { api } from '../lib/api.ts'
import { somenteNoPc } from '../lib/tarefa.ts'

/**
 * EPIC 07 · 07.3 — «venceu há N dias — ainda vale?» + 2 botões, para tarefa ABERTA vencida há mais de 14 dias.
 *  · «feito»          → `status: done` no bloco `hub:` (PATCH /api/task, edição cirúrgica)
 *  · «não precisa mais» → a linha da task SAI do bloco (POST /api/task/remove). Sem ✅, sem riscado.
 * Nada é apagado por inferência: só por clique. Sem o servidor de escrita (5274) os botões ficam desligados.
 * Não renderiza nada se a task não está vencida há > 14 dias (ou já está feita).
 */
export function VencidaAcoes({ task, className = '' }: { task: HubTask; className?: string }) {
  const apiAvailable = useHubStore((s) => s.apiAvailable)
  const setLocal = useHubStore((s) => s.setTaskStatusLocal)
  const refresh = useHubStore((s) => s.refresh)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const rotulo = task.status === 'done' ? null : rotuloVencida(task.due)
  if (!rotulo) return null
  // 08.5: online, tarefa cujo título sobe alterado (link, dado protegido) não se edita pelo site: «só no PC»
  const soPc = somenteNoPc(task)

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation() // não inicia arrastar no board
  const hint = soPc
    ? 'Só dá para mudar no PC (o título desta tarefa tem um link ou um dado protegido)'
    : apiAvailable
      ? undefined
      : 'Servidor de escrita desligado — rode «npm run server» (modo somente leitura)'

  const run = async (kind: 'feito' | 'remover') => {
    if (!apiAvailable || busy || soPc) return
    setBusy(true)
    setErro(null)
    try {
      if (kind === 'feito') {
        setLocal(task.projectId, task.id, 'done')
        try {
          await api.patchTask({ projectId: task.projectId, taskId: task.id, tituloEsperado: task.title, status: 'done' })
        } catch (e) {
          setLocal(task.projectId, task.id, task.status) // desfaz o otimista
          throw e
        }
      } else {
        // sem otimista: os ids são o índice no bloco, então remover desloca os seguintes até o refresh
        await api.removeTask({ projectId: task.projectId, taskId: task.id, tituloEsperado: task.title })
      }
      await refresh()
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const btn =
    'rounded-md border border-border px-2 py-0.5 text-xs transition-colors enabled:hover:border-accent enabled:hover:text-accent disabled:cursor-not-allowed disabled:opacity-50'

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 text-xs ${className}`}
      data-testid={`vencida-${task.id}`}
      onPointerDown={stop}
      onKeyDown={stop}
    >
      <span className="text-[color:var(--color-st-blocked)]" data-testid="vencida-rotulo">
        {rotulo}
      </span>
      <button type="button" className={btn} disabled={!apiAvailable || busy || soPc} title={hint} onClick={() => run('feito')}>
        feito
      </button>
      <button type="button" className={btn} disabled={!apiAvailable || busy || soPc} title={hint} onClick={() => run('remover')}>
        não precisa mais
      </button>
      {soPc ? <span className="text-muted" data-testid="so-no-pc-tarefa">só no PC</span> : !apiAvailable && <span className="text-muted">somente leitura</span>}
      {erro && (
        <span role="alert" className="text-[color:var(--color-st-blocked)]">
          {erro}
        </span>
      )}
    </div>
  )
}
