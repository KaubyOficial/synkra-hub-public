import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { ApComTerceiro } from '../../lib/autopilot.ts'
import { NOME_PESSOA } from '../../lib/pessoa.ts'

/** «há 3 dias» / «há 1 dia» / «entrou hoje» (os dias inteiros na etapa, no relógio de Brasília — contados pelo PC). */
export function frasePrazoDias(dias: number | null): string {
  if (dias === null) return 'sem data de entrada'
  if (dias === 0) return 'entrou hoje'
  return `há ${dias} ${dias === 1 ? 'dia' : 'dias'}`
}

/** «prazo de 5 dias» ou «sem prazo (sem cobrança)». */
export function fraseDoPrazo(prazo: number | null): string {
  return prazo === null ? 'sem prazo (sem cobrança)' : `prazo de ${prazo} ${prazo === 1 ? 'dia' : 'dias'}`
}

/**
 * 09.3 — «Com terceiros»: o que está na mão de alguém de fora, FORA da conta do Alex e da Sam. Cada linha diz o item, com quem
 * está, há quantos dias, e o prazo. Passou do prazo, a linha avisa que virou «Cobrar <quem>» na lista de quem cobra (o
 * `responsavel`). A lista vem pronta do PC (`inbox.com_terceiros`); o mesmo componente serve ao Início e à visão «Empresa»
 * (a 09.5 soma os processos terceirizados na mesma lista).
 *
 * `mostrarVazia`: na «Empresa» a seção sempre aparece (diz que não há nada); no Início só aparece havendo itens.
 * `detalhe`: na «Empresa» esta é a ÚNICA lista dos terceiros — cada linha traz também o item inteiro (a instrução do que se
 * espera, os links e os botões do gate). O vencido não leva o detalhe: ele já está na lista de quem cobra.
 */
export function ComTerceiros({
  lista,
  mostrarVazia = false,
  detalhe,
}: {
  lista?: readonly ApComTerceiro[]
  mostrarVazia?: boolean
  detalhe?: (t: ApComTerceiro) => ReactNode
}) {
  const itens = lista ?? []
  if (!itens.length && !mostrarVazia) return null
  return (
    <section className="mb-6" aria-label="Com terceiros" data-testid="com-terceiros">
      <h3 className="mb-1 text-lg font-semibold">
        Com terceiros <span className="text-sm font-normal text-muted">{itens.length}</span>
      </h3>
      <p className="mb-2 text-sm text-muted">Fora da conta de vocês dois: só vira pendência (cobrar) se passar do prazo.</p>
      {!itens.length ? (
        <p className="text-sm text-muted" data-testid="com-terceiros-vazio">
          Nada com terceiros agora.
        </p>
      ) : (
        <ul className="rounded-[var(--radius-card)] border border-border bg-surface px-3">
          {itens.map((t) => (
            <li
              key={`${t.projeto}/${t.item}`}
              className="flex flex-col gap-1 border-b border-border py-2.5 last:border-0"
              data-testid={`com-terceiro-${t.item}`}
              data-vencido={t.vencido ? '' : undefined}
            >
              {!(detalhe && !t.vencido && detalhe(t)) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {t.processo ? (
                    // 09.5: um processo da empresa não tem página de item: o nome e a área, sem link
                    <span className="text-sm font-semibold">{t.processo.nome}</span>
                  ) : (
                    <Link
                      to={`/a/${encodeURIComponent(t.projeto)}/${encodeURIComponent(t.item)}`}
                      className="font-mono text-sm font-semibold hover:text-accent"
                    >
                      {t.item}
                    </Link>
                  )}
                  <span className="text-xs text-muted">{t.projeto}</span>
                  {!t.processo && (
                    <span className="min-w-0 flex-1 truncate text-sm text-muted" title={t.titulo}>
                      {t.titulo || t.rotulo}
                    </span>
                  )}
                </div>
              )}
              {detalhe && !t.vencido && <ul>{detalhe(t)}</ul>}
              <p className="text-sm" data-testid={`com-terceiro-${t.item}-linha`}>
                {t.processo ? (
                  t.processo.frase
                ) : (
                  <>
                    com <strong>{t.quem ?? 'terceiro'}</strong> · {frasePrazoDias(t.dias)} em «{t.rotulo}» · {fraseDoPrazo(t.prazo_dias)}
                  </>
                )}
              </p>
              {t.vencido && (
                <p className="text-xs font-semibold" style={{ color: 'var(--parada)' }} data-testid={`com-terceiro-${t.item}-vencido`}>
                  Passou do prazo: «Cobrar {t.quem ?? 'terceiro'}{t.processo ? `: ${t.processo.nome}` : ''}» está na lista de {NOME_PESSOA[t.responsavel]}.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
