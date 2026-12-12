import { useState } from 'react'
import { ganchos } from '../../lib/nuvem/ganchos.ts'
import {
  agruparPorArea,
  diaBrasilia,
  donoDoProcesso,
  formDoProcesso,
  formVazio,
  fmtDia,
  fraseDaCadencia,
  fraseDoPrazo,
  type FormProcesso,
  type LinhaProcesso,
  type ProcessosCalculados,
  type SituacaoProcesso,
} from '../../lib/processos.ts'
import { usePendenciasProcessos } from '../../lib/usePendenciasProcessos.ts'
import { BOTAO, BOTAO_PRINCIPAL, FeitoBotao } from './FeitoBotao.tsx'
import { FormularioProcesso } from './FormularioProcesso.tsx'

interface FormAberto {
  inicial: FormProcesso
  editando: LinhaProcesso | null
}

function Chip({ texto, parada = false, testid }: { texto: string; parada?: boolean; testid?: string }) {
  const cor = parada ? 'var(--parada)' : 'var(--color-muted)'
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ color: cor, background: `color-mix(in srgb, ${cor} 14%, transparent)` }}
      data-testid={testid}
    >
      {texto}
    </span>
  )
}

/** O estado do processo em uma palavra: a que o chip e o `data-estado` dizem. */
function estadoDoProcesso(p: LinhaProcesso, s: SituacaoProcesso): { texto: string; parada: boolean; chave: string } {
  if (!p.ativo) return { texto: 'pausado', parada: false, chave: 'pausado' }
  if (p.dono === 'auto') return p.parou_em ? { texto: 'parou', parada: true, chave: 'parou' } : { texto: 'roda sozinho', parada: false, chave: 'roda' }
  if (s.concluido) return { texto: 'concluído', parada: false, chave: 'concluido' }
  if (s.feito) return { texto: 'feito', parada: false, chave: 'feito' }
  return s.atrasado ? { texto: 'atrasado', parada: true, chave: 'atrasado' } : { texto: 'a fazer', parada: false, chave: 'a-fazer' }
}

/**
 * 09.5 — a tela «Empresa»: os processos fora da produção de vídeo, por área. Cada um com dono, cadência, próxima data e o
 * «feito» do período (com nota opcional); criar, editar e pausar pela tela. Tudo lido e gravado direto na nuvem: funciona com o
 * PC desligado. No hub local não há o que mostrar (o PC não escreve nestas tabelas): a tela diz onde estão.
 */
export function ProcessosEmpresa() {
  const uso = ganchos.useProcessos()
  const calc = usePendenciasProcessos()
  const [form, setForm] = useState<FormAberto | null>(null)
  const [falha, setFalha] = useState<string | null>(null)
  const [apagando, setApagando] = useState<string | null>(null)

  if (!uso.disponivel) {
    return (
      <section className="mb-6" aria-label="Processos da empresa" data-testid="processos-empresa">
        <h3 className="mb-1 text-lg font-semibold">Processos da empresa</h3>
        <p className="rounded-[var(--radius-card)] border border-dashed border-border bg-surface-2 p-3 text-sm text-muted" data-testid="processos-so-no-site">
          A lista dos processos da empresa, o «feito» e a criação ficam no site (online), porque o PC não escreve nelas. Abra o site, entre com a sua conta e escolha
          «Empresa».
        </p>
      </section>
    )
  }

  const processos = uso.processos
  const grupos = processos ? agruparPorArea(processos) : []
  const ativos = processos?.filter((p) => p.ativo).length ?? 0

  async function rodar(fazer: () => Promise<{ ok: true } | { ok: false; motivo: string }>) {
    setFalha(null)
    const r = await fazer()
    if (!r.ok) setFalha(r.motivo)
  }

  return (
    <section className="mb-6" aria-label="Processos da empresa" data-testid="processos-empresa">
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-lg font-semibold">
          Processos da empresa <span className="text-sm font-normal text-muted" data-testid="processos-total">{ativos}</span>
        </h3>
        <button
          type="button"
          onClick={() => setForm({ inicial: formVazio(uso.eu), editando: null })}
          disabled={processos === null}
          className={`${BOTAO_PRINCIPAL} ml-auto`}
          data-testid="processo-novo"
        >
          Novo processo
        </button>
      </div>
      <p className="mb-3 text-sm text-muted">
        O que a empresa faz fora do vídeo. Cada processo tem dono e cadência; o que está sem «feito» no período entra no «Esperando» de quem é.
      </p>
      {uso.erroLeitura && (
        <p role="alert" className="mb-2 text-sm" style={{ color: 'var(--parada)' }} data-testid="processos-erro-leitura">
          {uso.erroLeitura}
          {processos ? ' Mostrando a última leitura.' : ''}
        </p>
      )}
      {falha && (
        <p role="alert" className="mb-2 text-sm" style={{ color: 'var(--parada)' }} data-testid="processos-falha">
          {falha}
        </p>
      )}
      {processos === null ? (
        !uso.erroLeitura && (
          <p className="text-sm text-muted" role="status" data-testid="processos-carregando">
            lendo os processos…
          </p>
        )
      ) : processos.length === 0 ? (
        <p className="text-sm text-muted" data-testid="processos-vazio">
          Nenhum processo ainda. Use «Novo processo» para criar o primeiro.
        </p>
      ) : (
        grupos.map((g) => (
          <div key={g.area} className="mb-4" data-testid={`area-${g.area}`}>
            <h4 className="mb-1 text-base font-semibold">{g.area}</h4>
            <ul className="rounded-[var(--radius-card)] border border-border bg-surface px-3">
              {g.processos.map((p) => (
                <LinhaDoProcesso
                  key={p.id}
                  p={p}
                  calc={calc}
                  nomes={uso.nomes}
                  temHistorico={!!uso.feitos?.some((f) => f.processo_id === p.id)}
                  apagando={apagando === p.id}
                  onEditar={() => setForm({ inicial: formDoProcesso(p), editando: p })}
                  onPausar={() => void rodar(() => uso.mudar(p.id, { ativo: !p.ativo }))}
                  onApagar={() => {
                    if (apagando !== p.id) return setApagando(p.id)
                    setApagando(null)
                    void rodar(() => uso.apagar(p.id))
                  }}
                  onParou={(parou) => void rodar(() => uso.marcarParou(p.id, parou))}
                  onFeito={(periodo, nota) => uso.marcarFeito(p.id, periodo, nota)}
                  onDesfazer={(periodo) => void rodar(() => uso.desmarcarFeito(p.id, periodo))}
                />
              ))}
            </ul>
          </div>
        ))
      )}
      {form && processos && (
        <FormularioProcesso uso={uso} existentes={processos} inicial={form.inicial} editando={form.editando} onFechar={() => setForm(null)} />
      )}
    </section>
  )
}

function LinhaDoProcesso({
  p,
  calc,
  nomes,
  temHistorico,
  apagando,
  onEditar,
  onPausar,
  onApagar,
  onParou,
  onFeito,
  onDesfazer,
}: {
  p: LinhaProcesso
  calc: ProcessosCalculados | null
  nomes: Record<string, string>
  temHistorico: boolean
  apagando: boolean
  onEditar: () => void
  onPausar: () => void
  onApagar: () => void
  onParou: (parou: boolean) => void
  onFeito: (periodo: string, nota: string) => Promise<{ ok: true } | { ok: false; motivo: string }>
  onDesfazer: (periodo: string) => void
}) {
  const s = calc?.situacoes.get(p.id) ?? null
  const hoje = calc?.hoje ?? ''
  const estado = s ? estadoDoProcesso(p, s) : null
  const feito = s?.feito ?? null
  const quemFez = feito?.feito_por ? (nomes[feito.feito_por] ?? null) : null
  return (
    <li
      className="flex flex-col gap-1.5 border-b border-border py-3 last:border-0"
      data-testid={`processo-${p.id}`}
      data-estado={estado?.chave}
      style={p.ativo ? undefined : { opacity: 0.65 }}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-semibold" data-testid={`processo-nome-${p.id}`}>
          {p.nome}
        </span>
        <Chip texto={donoDoProcesso(p)} testid={`processo-dono-${p.id}`} />
        {estado && <Chip texto={estado.texto} parada={estado.parada} testid={`processo-estado-${p.id}`} />}
      </div>
      {s && (
        <p className="text-xs text-muted" data-testid={`processo-cadencia-${p.id}`}>
          {fraseDaCadencia(p, hoje)}
          {p.ativo && p.dono !== 'auto' && (
            <>
              {' · '}
              <span data-testid={`processo-proxima-${p.id}`}>
                {s.proxima
                  ? s.feito
                    ? `próxima: ${fmtDia(s.proxima, hoje)}`
                    : `próxima: ${fmtDia(s.proxima, hoje)} (${fraseDoPrazo(s.proxima, s.atrasado, hoje)})`
                  : 'sem próxima data'}
              </span>
            </>
          )}
          {p.dono === 'terceiro' && p.responsavel && <> · quem cobra: {nomes[p.responsavel] ?? p.responsavel}</>}
        </p>
      )}
      {p.instrucao && <p className="whitespace-pre-line text-xs text-muted">{p.instrucao}</p>}
      {p.link && (
        <a href={p.link} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">
          abrir o link
        </a>
      )}
      {p.ativo && s && p.dono !== 'auto' && !s.feito && (
        <FeitoBotao id={p.id} pre="tela-" onMarcar={(nota) => onFeito(s.periodo, nota)} />
      )}
      {p.ativo && s?.feito && (
        <p className="flex flex-wrap items-center gap-2 text-xs" data-testid={`processo-feito-por-${p.id}`}>
          <span>
            feito{quemFez ? ` por ${quemFez}` : ''}
            {diaBrasilia(s.feito.feito_em) ? ` em ${fmtDia(diaBrasilia(s.feito.feito_em), hoje)}` : ''}
            {s.feito.nota ? ` · «${s.feito.nota}»` : ''}
          </span>
          <button type="button" className={BOTAO} onClick={() => onDesfazer(s.periodo)} data-testid={`tela-processo-desfazer-${p.id}`}>
            desfazer
          </button>
        </p>
      )}
      {p.ativo && p.dono === 'auto' && (
        <p className="flex flex-wrap items-center gap-2 text-xs">
          {p.parou_em ? (
            <>
              <span data-testid={`processo-parou-em-${p.id}`}>parou em {fmtDia(diaBrasilia(p.parou_em), hoje)}: está na lista de {nomes[p.responsavel] ?? p.responsavel}</span>
              <button type="button" className={BOTAO} onClick={() => onParou(false)} data-testid={`tela-processo-voltou-${p.id}`}>
                voltou a rodar
              </button>
            </>
          ) : (
            <button type="button" className={BOTAO} onClick={() => onParou(true)} data-testid={`processo-parou-${p.id}`}>
              parou
            </button>
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BOTAO} onClick={onEditar} data-testid={`processo-editar-${p.id}`}>
          editar
        </button>
        <button type="button" className={BOTAO} onClick={onPausar} data-testid={`processo-pausar-${p.id}`}>
          {p.ativo ? 'pausar' : 'reativar'}
        </button>
        {!temHistorico && (
          <button type="button" className={BOTAO} onClick={onApagar} data-testid={`processo-apagar-${p.id}`}>
            {apagando ? 'apagar mesmo?' : 'apagar'}
          </button>
        )}
      </div>
    </li>
  )
}
