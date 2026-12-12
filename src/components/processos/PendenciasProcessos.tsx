import { useState } from 'react'
import { ganchos } from '../../lib/nuvem/ganchos.ts'
import type { PendenciaProcesso } from '../../lib/processos.ts'
import { BOTAO, FeitoBotao } from './FeitoBotao.tsx'

interface Recente {
  id: string
  periodo: string
  nome: string
}

/**
 * 09.5 — os processos da empresa que ESPERAM uma pessoa, dentro do «Esperando você»: o que ela tem de fazer (com o prazo; o
 * vencido primeiro), «Cobrar <quem>: …» do terceiro que passou do prazo e «Parou: …» do que roda sozinho. O «feito» tira da
 * lista; logo depois aparece «desfazer» (o histórico de cada processo fica na tela «Empresa»).
 */
export function PendenciasProcessos({ pendencias, pre = '' }: { pendencias: readonly PendenciaProcesso[]; pre?: string }) {
  const uso = ganchos.useProcessos()
  const [recentes, setRecentes] = useState<Recente[]>([])
  const [falha, setFalha] = useState<string | null>(null)
  if (!uso.disponivel || (!pendencias.length && !recentes.length)) return null

  async function desfazer(r: Recente) {
    const res = await uso.desmarcarFeito(r.id, r.periodo)
    if (res.ok) setRecentes((l) => l.filter((x) => !(x.id === r.id && x.periodo === r.periodo)))
    else setFalha(res.motivo)
  }

  async function voltou(id: string) {
    const r = await uso.marcarParou(id, false)
    if (!r.ok) setFalha(r.motivo)
  }

  return (
    <section className="mb-4" aria-label="Processos da empresa" data-testid={`${pre}processos-pendentes`}>
      <h3 className="mb-1 text-base font-semibold">
        Processos da empresa <span className="text-sm font-normal text-muted">{pendencias.length}</span>
      </h3>
      {pendencias.length > 0 && (
        <ul className="rounded-[var(--radius-card)] border border-border bg-surface px-3">
          {pendencias.map((x) => {
            const p = x.processo
            return (
              <li
                key={`${p.id}-${x.tipo}`}
                className="flex flex-col gap-1 border-b border-border py-2.5 last:border-0"
                data-testid={`${pre}pendencia-processo-${p.id}`}
                data-tipo={x.tipo}
                data-atrasado={x.atrasado ? '' : undefined}
              >
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-sm font-semibold">{x.titulo}</span>
                  <span className="text-xs text-muted">{p.area}</span>
                  <span
                    className="text-xs font-medium"
                    style={{ color: x.atrasado ? 'var(--parada)' : 'var(--color-muted)' }}
                    data-testid={`${pre}pendencia-processo-${p.id}-prazo`}
                  >
                    {x.frase}
                  </span>
                </div>
                {p.instrucao && <p className="whitespace-pre-line text-xs text-muted">{p.instrucao}</p>}
                {p.link && (
                  <a href={p.link} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">
                    abrir o link
                  </a>
                )}
                {x.tipo === 'parou' ? (
                  <div>
                    <button type="button" className={BOTAO} data-testid={`${pre}processo-voltou-${p.id}`} onClick={() => void voltou(p.id)}>
                      voltou a rodar
                    </button>
                  </div>
                ) : (
                  <FeitoBotao
                    id={p.id}
                    pre={pre}
                    rotulo={x.tipo === 'cobrar' ? 'recebido' : 'feito'}
                    onMarcar={async (nota) => {
                      const r = await uso.marcarFeito(p.id, x.periodo, nota)
                      if (r.ok) setRecentes((l) => [...l, { id: p.id, periodo: x.periodo, nome: p.nome }])
                      return r
                    }}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {recentes.map((r) => (
        <p key={`${r.id}-${r.periodo}`} className="mt-1.5 flex flex-wrap items-center gap-2 text-sm" role="status" data-testid={`${pre}processo-recente-${r.id}`}>
          <span>«{r.nome}» marcado.</span>
          <button type="button" onClick={() => void desfazer(r)} className={BOTAO} data-testid={`${pre}processo-desfazer-${r.id}`}>
            desfazer
          </button>
        </p>
      ))}
      {falha && (
        <p role="alert" className="mt-1 text-xs" style={{ color: 'var(--parada)' }} data-testid={`${pre}processos-falha-lista`}>
          {falha}
        </p>
      )}
    </section>
  )
}
