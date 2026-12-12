import { useState } from 'react'
import type { ResultadoProcesso } from '../../lib/processos.ts'

export const BOTAO = 'min-h-[44px] rounded-lg border border-border px-3 text-sm hover:text-accent disabled:opacity-50 sm:min-h-0 sm:py-1'
export const BOTAO_PRINCIPAL = 'min-h-[44px] rounded-lg bg-accent px-3 text-sm font-semibold text-white disabled:opacity-50 sm:min-h-0 sm:py-1'

/**
 * O «feito» de um processo (09.5): um toque marca; «com nota» abre um campo para escrever o que ficou (opcional). Quem e
 * quando o banco carimba. Se a gravação falhar, a frase aparece aqui e a linha continua na lista.
 */
export function FeitoBotao({
  id,
  pre = '',
  rotulo = 'feito',
  onMarcar,
}: {
  id: string
  /** prefixo dos `data-testid` quando a mesma tela mostra o mesmo processo em duas listas */
  pre?: string
  rotulo?: string
  onMarcar: (nota: string) => Promise<ResultadoProcesso>
}) {
  const [comNota, setComNota] = useState(false)
  const [nota, setNota] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [falha, setFalha] = useState<string | null>(null)

  async function marcar(texto: string) {
    if (ocupado) return
    setOcupado(true)
    setFalha(null)
    const r = await onMarcar(texto)
    // gravou: a linha sai da lista (este componente some); falhou: fica, com o motivo
    setOcupado(false)
    if (!r.ok) setFalha(r.motivo)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={ocupado} onClick={() => void marcar('')} className={BOTAO_PRINCIPAL} data-testid={`${pre}processo-feito-${id}`}>
          {rotulo}
        </button>
        {!comNota && (
          <button type="button" disabled={ocupado} onClick={() => setComNota(true)} className={BOTAO} data-testid={`${pre}processo-com-nota-${id}`}>
            com nota
          </button>
        )}
      </div>
      {comNota && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void marcar(nota)
          }}
        >
          <label className="sr-only" htmlFor={`${pre}nota-${id}`}>
            Nota (opcional)
          </label>
          <input
            id={`${pre}nota-${id}`}
            value={nota}
            maxLength={1000}
            onChange={(e) => setNota(e.target.value)}
            placeholder="Nota (opcional)"
            autoFocus
            className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-sm sm:min-h-0 sm:py-1"
            data-testid={`${pre}processo-nota-${id}`}
          />
          <button type="submit" disabled={ocupado} className={BOTAO_PRINCIPAL} data-testid={`${pre}processo-nota-ok-${id}`}>
            Marcar {rotulo}
          </button>
          <button type="button" disabled={ocupado} onClick={() => setComNota(false)} className={BOTAO}>
            Cancelar
          </button>
        </form>
      )}
      {falha && (
        <p role="alert" className="text-xs" style={{ color: 'var(--parada)' }} data-testid={`${pre}processo-falha-${id}`}>
          {falha}
        </p>
      )}
    </div>
  )
}
